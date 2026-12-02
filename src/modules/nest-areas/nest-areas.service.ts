import {
  Injectable,
  ConflictException,
  NotFoundException,
  Inject,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type {
  CreateNestAreaInput,
  QueryNestAreasInput,
} from './nest-areas.schema';
import type {
  CreateAreaResponse,
  AreaDetailResponse,
  AreaListResponse,
  SerializedArea,
  SerializedDuration,
} from './nest-areas.types';

interface CacheItem<T> {
  data: T;
  expiresAt: number;
}

@Injectable()
export class NestAreasService {
  private readonly logger = new Logger(NestAreasService.name);

  // Maximum 500 total entries across the entire nest-areas cache
  private readonly MAX_CACHE_ENTRIES = 500;
  private readonly cache = new Map<string, CacheItem<unknown>>();
  private readonly LIST_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
  private readonly DETAIL_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Helper to convert Prisma Decimal instances or raw numeric values into normal JavaScript numbers.
   */
  private toNumber(val: unknown): number | null {
    if (val === null || val === undefined) return null;
    const n =
      typeof val === 'object' && val !== null && 'toNumber' in (val as Record<string, unknown>)
        ? (val as { toNumber: () => number }).toNumber()
        : Number(val);
    return Number.isNaN(n) ? null : n;
  }

  private toRequiredNumber(val: unknown, fallback = 0): number {
    const num = this.toNumber(val);
    return num !== null ? num : fallback;
  }

  /**
   * Serializes a database area record into camelCase response with numbers and isActive.
   */
  private serializeArea(area: any): SerializedArea {
    return {
      areaName: String(area.areaName),
      city: area.city ?? null,
      state: area.state ?? null,
      country: area.country ?? null,
      pincode: area.pinCode ?? null,
      isActive: Boolean(area.status),
      latitude: this.toNumber(area.latitude),
      longitude: this.toNumber(area.longitude),
      coverageRadius: this.toNumber(area.coverageRadius),
      expertCount: Number(area.expertCount ?? 0),
      searchKey: area.searchKey ?? null,
      surgePricing: this.toRequiredNumber(area.surgeField, 1.0),
      workingHours: area.workingHours ?? null,
      acceptBooking: Boolean(area.acceptBooking),
      priorityArea: Boolean(area.priorityArea),
      createdBy: area.createdBy ?? null,
      updatedBy: area.updatedBy ?? null,
      createdAt: area.createdAt ? new Date(area.createdAt).toISOString() : new Date().toISOString(),
      updatedAt: area.updatedAt ? new Date(area.updatedAt).toISOString() : new Date().toISOString(),
    };
  }

  /**
   * Serializes a database duration record into camelCase response with numbers and isActive.
   */
  private serializeDuration(d: any): SerializedDuration {
    return {
      duration: Number(d.duration),
      areaName: String(d.areaName),
      displayTime: d.displayTime ?? null,
      sequence: d.sequence !== null && d.sequence !== undefined ? Number(d.sequence) : null,
      price: this.toRequiredNumber(d.price, 0),
      isActive: Boolean(d.status),
      badge: d.badge ?? null,
      firstTimeUser: this.toNumber(d.firstTimeUserPrice),
      secondTimeUser: this.toNumber(d.secondTimeUserPrice),
      regularUser: this.toNumber(d.regularUserPrice),
      createdBy: d.createdBy ?? null,
      updatedBy: d.updatedBy ?? null,
      createdAt: d.createdAt ? new Date(d.createdAt).toISOString() : new Date().toISOString(),
      updatedAt: d.updatedAt ? new Date(d.updatedAt).toISOString() : new Date().toISOString(),
    };
  }

  /**
   * Actively scans and removes all expired entries across the cache map.
   */
  private pruneExpired(): void {
    const now = Date.now();
    for (const [key, entry] of this.cache.entries()) {
      if (now >= entry.expiresAt) {
        this.cache.delete(key);
      }
    }
  }

  /**
   * Retrieves an item from cache.
   * If expired, actively removes it from memory and returns null (cache miss).
   */
  private getFromCache<T>(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) return null;

    if (Date.now() >= entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }

    return entry.data as T;
  }

  /**
   * Sets an item in cache with strict 500-entry max capacity and active cleanup.
   * Only called on successful data retrieval; never called for 404s or errors.
   */
  private setToCache<T>(key: string, data: T, ttlMs: number): void {
    // 1. Actively remove all expired entries
    this.pruneExpired();

    // 2. If at or above capacity limit of 500, evict oldest entry (FIFO/insertion order)
    while (this.cache.size >= this.MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) {
        this.cache.delete(oldestKey);
      } else {
        break;
      }
    }

    // 3. Store the new item with its expiration timestamp
    this.cache.set(key, {
      data,
      expiresAt: Date.now() + ttlMs,
    });
  }

  /**
   * Clears the in-memory cache so subsequent reads see newly created areas.
   */
  public clearCache(): void {
    this.cache.clear();
    this.logger.log('NestAreas in-memory cache cleared');
  }

  /**
   * API 1: POST /nest-areas (Admin Only)
   * Saves 1 area_master row and up to 20 nest_duration rows in ONE atomic transaction.
   * Reads saved data back from database separately (no FK relation in schema) and returns camelCase response.
   */
  async createAreaWithDurations(input: CreateNestAreaInput): Promise<CreateAreaResponse> {
    const { areaName, durations, _arrivedIgnoredFields, _usedMisspelledSecoundTime } = input;

    // Report if any ignored fields or misspelled keys arrived
    if (_arrivedIgnoredFields && _arrivedIgnoredFields.length > 0) {
      const uniqueIgnored = Array.from(new Set(_arrivedIgnoredFields));
      this.logger.log(
        `[POST /nest-areas] Ignored non-persistent fields received in request for '${areaName}': ${uniqueIgnored.join(', ')}`,
      );
    }
    if (_usedMisspelledSecoundTime) {
      this.logger.warn(
        `[POST /nest-areas] Deprecated field 'secoundtimeuser' was provided and mapped to 'secondTimeUser' for area '${areaName}'`,
      );
    }

    // 1. Check if area_name already exists before transaction
    const existing = await this.prisma.areaMaster.findUnique({
      where: { areaName },
      select: { areaName: true },
    });

    if (existing) {
      throw new ConflictException({
        success: false,
        message: `Area '${areaName}' already exists`,
        errors: [{ field: 'areaName', message: `Area '${areaName}' already exists` }],
      });
    }

    // 2. Execute atomic transaction
    try {
      await this.prisma.$transaction(async (tx) => {
        // A. Insert single area_master row
        await tx.areaMaster.create({
          data: {
            areaName: input.areaName,
            city: input.city,
            state: input.state,
            country: input.country,
            pinCode: input.pinCode,
            status: input.status,
            latitude: input.latitude,
            longitude: input.longitude,
            coverageRadius: input.coverageRadius,
            expertCount: input.expertCount,
            searchKey: input.searchKey,
            surgeField: input.surgeField,
            workingHours: input.workingHours,
            acceptBooking: input.acceptBooking,
            priorityArea: input.priorityArea,
            createdBy: 'admin',
            updatedBy: 'admin',
          },
        });

        // B. Bulk insert nest_duration rows
        const durationRows = durations.map((d) => ({
          duration: d.duration,
          areaName: input.areaName,
          displayTime: d.displayTime,
          sequence: d.sequence,
          price: d.price,
          status: d.status,
          badge: d.badge,
          firstTimeUserPrice: d.firstTimeUserPrice,
          secondTimeUserPrice: d.secondTimeUserPrice,
          regularUserPrice: d.regularUserPrice,
          createdBy: 'admin',
          updatedBy: 'admin',
        }));

        await tx.nestDuration.createMany({
          data: durationRows,
        });
      });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        throw new ConflictException({
          success: false,
          message: `Area '${areaName}' or duration record already exists`,
          errors: [{ field: 'areaName', message: `Unique constraint violation` }],
        });
      }
      this.logger.error(`Failed to create area and durations: ${err.message}`);
      throw err;
    }

    // 3. Invalidate in-memory cache immediately
    this.clearCache();

    // 4. Read back saved rows from database separately (no FK relation in schema)
    const [savedArea, savedDurations] = await Promise.all([
      this.prisma.areaMaster.findUnique({
        where: { areaName },
      }),
      this.prisma.nestDuration.findMany({
        where: { areaName },
        orderBy: [{ sequence: 'asc' }, { duration: 'asc' }],
      }),
    ]);

    if (!savedArea) {
      throw new NotFoundException({
        success: false,
        message: 'Failed to retrieve saved area record',
        errors: [],
      });
    }

    return {
      success: true,
      message: `Area '${areaName}' and ${savedDurations.length} duration(s) created successfully`,
      area: this.serializeArea(savedArea),
      durationCount: savedDurations.length,
      durations: savedDurations.map((d) => this.serializeDuration(d)),
    };
  }

  /**
   * API 2: GET /nest-areas (List, Paginated)
   * Protected by AdminAuthGuard.
   * Cached in-memory for 5 minutes.
   */
  async listAreas(query: QueryNestAreasInput): Promise<AreaListResponse> {
    const { page, limit, search } = query;
    const effectiveStatus = query.isActive !== undefined ? query.isActive : query.status;

    // Check cache
    const cacheKey = `list:${page}:${limit}:${search || ''}:${effectiveStatus !== undefined ? effectiveStatus : ''}`;
    const cached = this.getFromCache<AreaListResponse>(cacheKey);
    if (cached) {
      return cached;
    }

    const where: any = {};
    if (effectiveStatus !== undefined) {
      where.status = effectiveStatus;
    }
    if (search && search.trim().length > 0) {
      const term = search.trim();
      where.OR = [
        { areaName: { contains: term, mode: 'insensitive' } },
        { city: { contains: term, mode: 'insensitive' } },
      ];
    }

    const skip = (page - 1) * limit;

    // Concurrently fetch total count and paginated rows without loading durations
    const [total, rows] = await Promise.all([
      this.prisma.areaMaster.count({ where }),
      this.prisma.areaMaster.findMany({
        where,
        skip,
        take: limit,
        orderBy: { areaName: 'asc' },
      }),
    ]);

    const totalPages = Math.ceil(total / limit) || 1;

    const response: AreaListResponse = {
      success: true,
      data: rows.map((r) => this.serializeArea(r)),
      page,
      limit,
      total,
      totalPages,
    };

    // Store in cache (only on success, never for errors)
    this.setToCache(cacheKey, response, this.LIST_CACHE_TTL_MS);

    return response;
  }

  /**
   * API 3: GET /nest-areas/:areaName
   * Protected by AdminAuthGuard.
   * Returns area with its durations fetched separately and ordered by sequence.
   * Cached in-memory for 10 minutes. 404s and errors are never cached.
   */
  async getAreaByName(areaName: string): Promise<AreaDetailResponse> {
    const normalizedName = areaName.trim();
    const cacheKey = `detail:${normalizedName.toLowerCase()}`;

    const cached = this.getFromCache<AreaDetailResponse>(cacheKey);
    if (cached) {
      return cached;
    }

    // Fetch area and its durations separately
    const [area, durations] = await Promise.all([
      this.prisma.areaMaster.findUnique({
        where: { areaName: normalizedName },
      }),
      this.prisma.nestDuration.findMany({
        where: { areaName: normalizedName },
        orderBy: [{ sequence: 'asc' }, { duration: 'asc' }],
      }),
    ]);

    // 404 Check: if area is missing, throw NotFoundException immediately.
    // Notice that setToCache is NEVER called here.
    if (!area) {
      throw new NotFoundException({
        success: false,
        message: `Area '${normalizedName}' not found`,
        errors: [],
      });
    }

    const response: AreaDetailResponse = {
      success: true,
      area: this.serializeArea(area),
      durations: durations.map((d) => this.serializeDuration(d)),
    };

    // Store in cache only on successful lookup
    this.setToCache(cacheKey, response, this.DETAIL_CACHE_TTL_MS);

    return response;
  }
}
