import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  Inject,
  Logger,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { DashboardCacheService } from './dashboard-cache.service';
import { formatDashboardResponse } from './dashboard-formatter.util';
import { DEFAULT_PLACEMENT, normalizePlacement, isIndianStateCode } from './dashboard.config';
import { validatePaginationParams } from './dashboard.schema';
import { validateAndSanitizeWidgetItems } from './dashboard.items-validator';
import { sanitizeNulls } from '../../common/utils/null-sanitizer.util';
import type {
  CreateDashboardDto,
  UpdateDashboardDto,
  DashboardQueryDto,
  DashboardResponse,
  DashboardListResponse,
  DashboardWidget,
  CustomerDashboardResponse,
  DynamicCreateDashboardDto,
  DynamicUpdateDashboardDto,
  DashboardAdminWidget,
  DashboardAdminWidgetResponse,
  DashboardAdminListResponse,
  DashboardAdminQueryDto,
} from './dashboard.types';

export const PERPETUAL_EXPIRY_ISO = '2099-12-31T23:59:59.000Z';
export const PERPETUAL_EXPIRY_DATE = new Date(PERPETUAL_EXPIRY_ISO);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);

  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
    @Inject(DashboardCacheService)
    private readonly cacheService: DashboardCacheService,
  ) {}

  /**
   * Formats a dashboard row into the consistent admin widget structure.
   */
  private formatAdminWidget(record: any): DashboardAdminWidget {
    return {
      widget_id: String(record.widgetId ?? ''),
      widget_master_id: record.widget_master_id ?? null,
      widget_code: record.widget_master?.widget_code ?? null,
      widget_name: String(record.widgetName ?? ''),
      module: String(record.module ?? ''),
      category_id: String(record.categoryId ?? ''),
      darkhouse_id: String(record.darkhouseId ?? ''),
      placement: String(record.placement ?? ''),
      territory: String(record.territory ?? 'ALL'),
      sequence: Number(record.sequence ?? 0),
      effective_from: record.effectiveFrom ? new Date(record.effectiveFrom).toISOString() : '',
      effective_to: record.effectiveTo ? new Date(record.effectiveTo).toISOString() : '',
      status: Boolean(record.status),
      items: Array.isArray(record.items) ? sanitizeNulls(record.items) : [],
    };
  }

  /**
   * Shared validation for dynamic widget creation and update:
   * - Loads widget_master and checks status = true
   * - Validates darkhouse against darkhouse_master for LITE (forces '' for HAATZA)
   * - Validates category_id against app_bar_categories for same module (+ darkhouse_id for LITE)
   * - Validates and whitelists items against widget_master.required_data
   */
  private async validateDynamicWidgetPayload(dto: DynamicCreateDashboardDto) {
    const master = await this.prisma.widget_master.findUnique({
      where: { widget_id: dto.widgetMasterId },
    });

    if (!master || !master.status) {
      throw new BadRequestException({
        success: false,
        message: 'Validation failed',
        errors: [{ path: 'widgetMasterId', message: 'Invalid or inactive widgetMasterId' }],
      });
    }

    let darkhouseId = '';
    if (dto.module === 'LITE') {
      const requestedDh = (dto.darkhouseId || '').trim();
      if (!requestedDh) {
        throw new BadRequestException({
          success: false,
          message: 'Validation failed',
          errors: [{ path: 'darkhouseId', message: 'darkhouseId is required for LITE module' }],
        });
      }
      const dh = await this.prisma.darkhouse_master.findUnique({
        where: { darkhouse_id: requestedDh },
        select: { darkhouse_id: true, status: true },
      });
      if (!dh || !dh.status) {
        throw new BadRequestException({
          success: false,
          message: 'Validation failed',
          errors: [{ path: 'darkhouseId', message: 'Invalid darkhouseId' }],
        });
      }
      darkhouseId = dh.darkhouse_id;
    }

    if (!UUID_REGEX.test(dto.categoryId)) {
      throw new BadRequestException({
        success: false,
        message: 'Validation failed',
        errors: [{ path: 'categoryId', message: 'Invalid category' }],
      });
    }

    const catWhere: any = {
      category_id: dto.categoryId,
      module: { equals: dto.module, mode: 'insensitive' },
    };
    if (dto.module === 'LITE') {
      catWhere.darkhouse_id = darkhouseId;
    }

    const category = await this.prisma.app_bar_categories.findFirst({
      where: catWhere,
      select: { category_id: true },
    });

    if (!category) {
      throw new BadRequestException({
        success: false,
        message: 'Validation failed',
        errors: [{ path: 'categoryId', message: 'Invalid category' }],
      });
    }

    const itemResult = validateAndSanitizeWidgetItems(dto.items, master.required_data);
    if (!itemResult.valid) {
      throw new BadRequestException({
        success: false,
        message: 'Validation failed',
        errors: itemResult.errors,
      });
    }

    return {
      master,
      darkhouseId,
      territory: dto.territory || 'ALL',
      sanitizedItems: itemResult.sanitizedItems,
    };
  }

  /**
   * Helper to format a database Dashboard record for Admin/CMS API responses.
   */
  private formatWidget(record: any): DashboardWidget {
    const rawItems = Array.isArray(record.items) ? record.items : [];
    const sanitizedItems = sanitizeNulls(rawItems);
    const effectiveFromIso = record.effectiveFrom ? new Date(record.effectiveFrom).toISOString() : '';
    const effectiveToIso = record.effectiveTo ? new Date(record.effectiveTo).toISOString() : '';
    const effective_to = effectiveToIso === PERPETUAL_EXPIRY_ISO ? '' : effectiveToIso;

    return {
      widget_id: String(record.widgetId ?? record.widget_id ?? ''),
      widget_name: String(record.widgetName ?? record.widget_name ?? ''),
      widget_redirect_to: String(record.widgetRedirectTo ?? record.widget_redirect_to ?? ''),
      placement: String(record.placement ?? DEFAULT_PLACEMENT),
      sequence: record.sequence !== null && record.sequence !== undefined ? Number(record.sequence) : 0,
      territory: String(record.territory ?? '56'),
      items: sanitizedItems,
      product_id: String(record.productId ?? record.product_id ?? ''),
      category_id: String(record.categoryId ?? record.category_id ?? ''),
      warehouse_id: String(
        record.darkhouseId ??
          record.darkhouse_id ??
          record.warehouseId ??
          record.warehouse_id ??
          '',
      ),
      redirect_category_id: String(record.redirectCategoryId ?? record.redirect_category_id ?? ''),
      redirect_product_id: String(record.redirectProductId ?? record.redirect_product_id ?? ''),
      effective_from: effectiveFromIso,
      effective_to,
      status: record.status !== undefined ? Boolean(record.status) : true,
      module: String(record.module ?? 'HAATZA'),
      created_by: String(record.createdBy ?? record.created_by ?? ''),
      updated_by: String(record.updatedBy ?? record.updated_by ?? ''),
      created_at: record.createdAt ? new Date(record.createdAt).toISOString() : '',
      updated_at: record.updatedAt ? new Date(record.updatedAt).toISOString() : '',
    };
  }

  /**
   * Clears the entire dashboard in-memory cache
   */
  public clearCache(): void {
    this.cacheService.clearAll();
  }

  /**
   * Customer Dashboard: Fetches active widgets for the requested module (HAATZA or LITE),
   * sorted by sequence, and populates widgets purely from items JSONB in the dashboard table.
   * Zero external queries to Product, Category, or other tables.
   */
  async getCustomerDashboard(query: DashboardQueryDto): Promise<CustomerDashboardResponse> {
    // 1. Validate request parameters before cache and before database
    const rawModule = (query.module || '').trim().toUpperCase();
    if (rawModule !== 'HAATZA' && rawModule !== 'LITE') {
      throw new BadRequestException(`module must be either 'HAATZA' or 'LITE'. Received: '${query.module}'`);
    }

    const categoryId = (query.categoryId || (query as any).category_id || '').trim();
    if (!categoryId) {
      throw new BadRequestException('categoryId is required and must not be empty');
    }

    const territory = (query.territory || '').trim();
    if (rawModule === 'HAATZA') {
      if (!territory || !isIndianStateCode(territory)) {
        throw new BadRequestException(
          `territory is required and must be a valid 2-letter uppercase Indian state code. Received: '${query.territory}'`,
        );
      }
    }

    const placement = normalizePlacement(query.placement);
    if (!placement) {
      throw new BadRequestException('placement is required and must not be empty');
    }

    const darkhouseId = (
      query.darkhouseId ||
      (query as any).darkhouse_id ||
      query.warehouseId ||
      (query as any).warehouse_id ||
      ''
    ).trim();
    if (rawModule === 'LITE' && !darkhouseId) {
      throw new BadRequestException('warehouseId is required for LITE module');
    }

    // Validate pagination params
    const pagination = validatePaginationParams(query.page, query.limit);

    // 2. Build cache key
    const cacheKey = this.cacheService.buildKey(
      rawModule,
      placement,
      categoryId,
      rawModule === 'HAATZA' ? territory : undefined,
      darkhouseId,
      pagination.page,
      pagination.limit,
    );

    // 3. Query via cache loader with in-flight deduplication
    return this.cacheService.getOrSet(cacheKey, async () => {
      // Calculate today's full range in India Standard Time (IST, UTC+05:30)
      const now = new Date();
      const utcMillis = now.getTime() + now.getTimezoneOffset() * 60000;
      const istMillis = utcMillis + 5.5 * 3600000;
      const istDate = new Date(istMillis);

      const startOfTodayIst = new Date(
        Date.UTC(istDate.getUTCFullYear(), istDate.getUTCMonth(), istDate.getUTCDate(), 0, 0, 0, 0) -
          5.5 * 3600000,
      );
      const endOfTodayIst = new Date(
        Date.UTC(istDate.getUTCFullYear(), istDate.getUTCMonth(), istDate.getUTCDate(), 23, 59, 59, 999) -
          5.5 * 3600000,
      );

      // Build database query filter:
      // 1. category_id equals requested categoryId
      // 2. module equals requested module
      // 3. placement matches requested placement case-insensitively
      // 4. HAATZA only: territory in [territory, 'ALL']
      // 5. LITE only: darkhouse_id equals requested darkhouseId
      // 6. status = true
      // 7. Today (IST) is between effective_from and effective_to. The last day counts fully.
      const where: any = {
        module: { equals: rawModule, mode: 'insensitive' },
        categoryId: { equals: categoryId },
        placement: { equals: placement, mode: 'insensitive' },
        status: true,
        effectiveFrom: { lte: endOfTodayIst },
        effectiveTo: { gte: startOfTodayIst },
      };

      if (rawModule === 'HAATZA') {
        where.territory = { in: [territory, 'ALL'] };
      } else if (rawModule === 'LITE') {
        where.darkhouseId = { equals: darkhouseId };
      }

      const records = await this.prisma.dashboard.findMany({
        where,
        include: {
          widget_master: {
            select: {
              widget_code: true,
              required_data: true,
            },
          },
        },
        orderBy: [{ sequence: 'asc' }, { widgetId: 'asc' }],
      });

      // Exact-state territory priority for HAATZA; deduplication by sequence for LITE
      const selectedMap = new Map<number, any>();
      for (const record of records) {
        const existing = selectedMap.get(record.sequence);
        if (!existing) {
          selectedMap.set(record.sequence, record);
        } else if (rawModule === 'HAATZA') {
          // Exact-state territory priority: exact requested state wins over ALL for the same sequence
          if (record.territory === territory && existing.territory !== territory) {
            selectedMap.set(record.sequence, record);
          }
        } else if (rawModule === 'LITE') {
          // Two rows with the same logical widget (sequence) must never both be returned:
          // if duplicate sequences occur, keep the lowest widget_id and report/log it
          this.logger.warn(
            `Duplicate sequence ${record.sequence} detected in LITE module for category ${categoryId}, darkhouse ${darkhouseId}. Keeping lowest widget_id '${existing.widgetId < record.widgetId ? existing.widgetId : record.widgetId}'`,
          );
          if (record.widgetId.localeCompare(existing.widgetId) < 0) {
            selectedMap.set(record.sequence, record);
          }
        }
      }

      const deduplicatedRecords = Array.from(selectedMap.values()).sort(
        (a, b) => a.sequence - b.sequence || a.widgetId.localeCompare(b.widgetId),
      );

      // Format response with default values, clean envelope, and optional pagination
      return formatDashboardResponse(
        rawModule,
        categoryId,
        rawModule === 'HAATZA' ? territory : undefined,
        deduplicatedRecords,
        darkhouseId,
        pagination.page,
        pagination.limit,
      );
    });
  }

  /**
   * Acquires a PostgreSQL transaction-scoped advisory lock on (category_id, module, darkhouse_id)
   * and returns the next sequence number (MAX(sequence) + 1, or 1 if none exist).
   */
  private async getNextSequenceWithLock(
    tx: Prisma.TransactionClient,
    categoryId: string,
    module: string,
    darkhouseId: string,
  ): Promise<number> {
    const lockKey = `${categoryId}|${module}|${darkhouseId}`;
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);

    const agg = await tx.dashboard.aggregate({
      _max: { sequence: true },
      where: {
        categoryId,
        module,
        darkhouseId,
      },
    });
    return (agg._max.sequence ?? 0) + 1;
  }

  /**
   * Creates a new Dashboard widget using widget_master rules, transaction advisory lock for sequence,
   * and random 16-char widget_id.
   */
  async createDynamicWidget(
    dto: DynamicCreateDashboardDto,
    adminEmail: string,
  ): Promise<DashboardAdminWidgetResponse> {
    const validated = await this.validateDynamicWidgetPayload(dto);
    const actor = (adminEmail || 'ADMIN').trim() || 'ADMIN';

    const created = await this.prisma.$transaction(async (tx) => {
      const nextSequence = await this.getNextSequenceWithLock(
        tx,
        dto.categoryId,
        dto.module,
        validated.darkhouseId,
      );

      let generatedId = '';
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = crypto.randomBytes(8).toString('hex');
        if (/^w0/i.test(candidate)) continue;
        const existing = await tx.dashboard.findUnique({
          where: { widgetId: candidate },
          select: { widgetId: true },
        });
        if (!existing) {
          generatedId = candidate;
          break;
        }
      }

      if (!generatedId) {
        throw new ConflictException('Could not generate a unique widget_id. Please retry.');
      }

      return tx.dashboard.create({
        data: {
          widgetId: generatedId,
          widgetName: dto.widgetName,
          widget_master_id: validated.master.widget_id,
          module: dto.module,
          categoryId: dto.categoryId,
          darkhouseId: validated.darkhouseId,
          placement: dto.placement,
          territory: validated.territory,
          sequence: nextSequence,
          items: validated.sanitizedItems as Prisma.InputJsonValue,
          effectiveFrom: dto.effectiveFrom,
          effectiveTo: dto.effectiveTo,
          status: dto.status,
          createdBy: actor,
          updatedBy: actor,
        },
        include: {
          widget_master: { select: { widget_code: true } },
        },
      });
    });

    this.cacheService.clearAll();

    return {
      success: true,
      data: this.formatAdminWidget(created),
    };
  }

  /**
   * Creates a new Dashboard widget (legacy flow).
   */
  async createWidget(dto: CreateDashboardDto): Promise<DashboardResponse> {
    const widgetId = (dto.widget_id || (dto as any).Widget_id || '').trim();

    const existing = await this.prisma.dashboard.findUnique({
      where: { widgetId },
    });

    if (existing) {
      throw new ConflictException(
        `Dashboard widget with widget_id '${widgetId}' already exists.`,
      );
    }

    const rawCategoryId = (dto.category_id ?? (dto as any).Category_Id)?.trim() || '';
    const processedItems = Array.isArray(dto.items) ? dto.items : [];

    const created = await this.prisma.dashboard.create({
      data: {
        widgetId,
        widgetName: (dto.widget_name || (dto as any).Widget_name || '').trim(),
        widgetRedirectTo: (dto.widget_redirect_to ?? (dto as any).Redirected_to)?.trim() || '',
        placement: normalizePlacement(dto.placement ?? (dto as any).Placement) || DEFAULT_PLACEMENT,
        sequence: dto.sequence !== undefined && dto.sequence !== null ? Number(dto.sequence) : 0,
        territory: (dto.territory ?? (dto as any).Territory)?.trim() || '56',
        items: processedItems,
        productId: (dto.product_id ?? (dto as any).Product_Id)?.trim() || '',
        categoryId: rawCategoryId,
        darkhouseId: (dto.darkhouse_id ?? dto.warehouse_id)?.trim() || '',
        redirectCategoryId: dto.redirect_category_id?.trim() || '',
        redirectProductId: dto.redirect_product_id?.trim() || '',
        effectiveFrom: dto.effective_from ? new Date(dto.effective_from) : new Date(),
        effectiveTo: dto.effective_to ? new Date(dto.effective_to) : PERPETUAL_EXPIRY_DATE,
        status: dto.status !== undefined ? Boolean(dto.status) : true,
        module: (dto.module?.trim() || 'HAATZA').toUpperCase(),
        createdBy: dto.created_by?.trim() || 'admin1',
        updatedBy: dto.updated_by?.trim() || 'admin1',
      },
    });

    this.cacheService.clearAll();

    return {
      success: true,
      data: this.formatWidget(created),
    };
  }

  /**
   * Lists dashboard widgets for Admin/CMS (raw query).
   */
  async findAllWidgets(query: any): Promise<DashboardListResponse> {
    const page = query.page && query.page > 0 ? Number(query.page) : 1;
    const limit = query.limit && query.limit > 0 ? Math.min(Number(query.limit), 100) : 50;
    const skip = (page - 1) * limit;

    const where: any = {};

    if (query.module) {
      where.module = { equals: query.module, mode: 'insensitive' };
    }
    if (query.territory) {
      where.territory = { equals: query.territory, mode: 'insensitive' };
    }
    const darkhouseFilter =
      query.darkhouseId || query.darkhouse_id || query.warehouseId || query.warehouse_id;
    if (darkhouseFilter) {
      where.darkhouseId = { equals: darkhouseFilter, mode: 'insensitive' };
    }
    const categoryFilter = query.categoryId || query.category_id;
    if (categoryFilter) {
      where.categoryId = { equals: categoryFilter, mode: 'insensitive' };
    }
    if (query.sequence !== undefined && query.sequence !== null) {
      where.sequence = { equals: Number(query.sequence) };
    }
    const rawPlc = normalizePlacement(query.placement);
    if (rawPlc) {
      where.placement = { equals: rawPlc, mode: 'insensitive' };
    }
    if (query.status !== undefined) {
      where.status = { equals: Boolean(query.status) };
    }

    const [total, records] = await Promise.all([
      this.prisma.dashboard.count({ where }),
      this.prisma.dashboard.findMany({
        where,
        skip,
        take: limit,
        orderBy: [
          { module: 'asc' },
          { categoryId: 'asc' },
          { placement: 'asc' },
          { sequence: 'asc' },
          { widgetId: 'asc' },
        ],
      }),
    ]);

    return {
      success: true,
      data: records.map((record: any) => this.formatWidget(record)),
      count: total,
    };
  }

  /**
   * Retrieves a single dashboard widget by widget_id.
   */
  async findWidgetById(widgetId: string): Promise<DashboardResponse> {
    const trimmedId = widgetId.trim();
    const record = await this.prisma.dashboard.findUnique({
      where: { widgetId: trimmedId },
    });

    if (!record) {
      throw new NotFoundException(
        `Dashboard widget with widget_id '${trimmedId}' was not found.`,
      );
    }

    return {
      success: true,
      data: this.formatWidget(record),
    };
  }

  /**
   * Admin list: returns ALL dashboard widgets (any status, any date range, old and new rows),
   * sorted by sequence ASC, with optional category_id, module, darkhouse_id, placement filters.
   */
  async listAdminWidgets(query: DashboardAdminQueryDto): Promise<DashboardAdminListResponse> {
    const where: any = {};

    if (query.category_id) {
      where.categoryId = { equals: query.category_id };
    }
    if (query.module) {
      where.module = { equals: query.module, mode: 'insensitive' };
    }
    if (query.darkhouse_id) {
      where.darkhouseId = { equals: query.darkhouse_id };
    }
    if (query.placement) {
      where.placement = { equals: query.placement, mode: 'insensitive' };
    }

    const records = await this.prisma.dashboard.findMany({
      where,
      include: {
        widget_master: { select: { widget_code: true } },
      },
      orderBy: [{ sequence: 'asc' }, { widgetId: 'asc' }],
    });

    return {
      success: true,
      count: records.length,
      data: records.map((record) => this.formatAdminWidget(record)),
    };
  }

  /**
   * Updates an existing dashboard widget using dynamic widget_master validation.
   * Never changes created_by or created_at. Recalculates sequence only if category, module, or darkhouse changed.
   */
  async updateDynamicWidget(
    widgetId: string,
    dto: DynamicUpdateDashboardDto,
    adminEmail: string,
  ): Promise<DashboardAdminWidgetResponse> {
    const trimmedId = widgetId.trim();
    const existing = await this.prisma.dashboard.findUnique({
      where: { widgetId: trimmedId },
    });

    if (!existing) {
      throw new NotFoundException(
        `Dashboard widget with widget_id '${trimmedId}' was not found.`,
      );
    }

    const validated = await this.validateDynamicWidgetPayload(dto);
    const actor = (adminEmail || 'ADMIN').trim() || 'ADMIN';
    const scopeChanged =
      existing.categoryId !== dto.categoryId ||
      existing.module.toUpperCase() !== dto.module ||
      existing.darkhouseId !== validated.darkhouseId;

    const updated = await this.prisma.$transaction(async (tx) => {
      const nextSequence = scopeChanged
        ? await this.getNextSequenceWithLock(tx, dto.categoryId, dto.module, validated.darkhouseId)
        : existing.sequence;

      return tx.dashboard.update({
        where: { widgetId: trimmedId },
        data: {
          widgetName: dto.widgetName,
          widget_master_id: validated.master.widget_id,
          module: dto.module,
          categoryId: dto.categoryId,
          darkhouseId: validated.darkhouseId,
          placement: dto.placement,
          territory: validated.territory,
          sequence: nextSequence,
          items: validated.sanitizedItems as Prisma.InputJsonValue,
          effectiveFrom: dto.effectiveFrom,
          effectiveTo: dto.effectiveTo,
          status: dto.status,
          updatedBy: actor,
        },
        include: {
          widget_master: { select: { widget_code: true } },
        },
      });
    });

    this.cacheService.clearAll();

    return {
      success: true,
      data: this.formatAdminWidget(updated),
    };
  }

  /**
   * Enables or disables a dashboard widget by widget_id.
   */
  async updateWidgetStatus(
    widgetId: string,
    status: boolean,
    adminEmail: string,
  ): Promise<DashboardAdminWidgetResponse> {
    const trimmedId = widgetId.trim();
    const existing = await this.prisma.dashboard.findUnique({
      where: { widgetId: trimmedId },
    });

    if (!existing) {
      throw new NotFoundException(
        `Dashboard widget with widget_id '${trimmedId}' was not found.`,
      );
    }

    const actor = (adminEmail || 'ADMIN').trim() || 'ADMIN';
    const updated = await this.prisma.dashboard.update({
      where: { widgetId: trimmedId },
      data: {
        status,
        updatedBy: actor,
      },
      include: {
        widget_master: { select: { widget_code: true } },
      },
    });

    this.cacheService.clearAll();

    return {
      success: true,
      data: this.formatAdminWidget(updated),
    };
  }

  /**
   * Updates an existing dashboard widget by widget_id (legacy flow).
   */
  async updateWidget(
    widgetId: string,
    dto: UpdateDashboardDto,
  ): Promise<DashboardResponse> {
    const trimmedId = widgetId.trim();
    const existing = await this.prisma.dashboard.findUnique({
      where: { widgetId: trimmedId },
    });

    if (!existing) {
      throw new NotFoundException(
        `Dashboard widget with widget_id '${trimmedId}' was not found.`,
      );
    }

    const updateData: any = {};

    if (dto.widget_name !== undefined || (dto as any).Widget_name !== undefined) {
      updateData.widgetName = (dto.widget_name ?? (dto as any).Widget_name)?.trim() || existing.widgetName;
    }
    if (dto.widget_redirect_to !== undefined || (dto as any).Redirected_to !== undefined) {
      updateData.widgetRedirectTo = (dto.widget_redirect_to ?? (dto as any).Redirected_to)?.trim() || '';
    }
    if (dto.placement !== undefined || (dto as any).Placement !== undefined) {
      updateData.placement = normalizePlacement(dto.placement ?? (dto as any).Placement) || existing.placement;
    }
    if (dto.sequence !== undefined || (dto as any).Sequence !== undefined) {
      const seqVal = dto.sequence ?? (dto as any).Sequence;
      updateData.sequence = seqVal !== null && seqVal !== undefined ? Number(seqVal) : 0;
    }
    if (dto.territory !== undefined || (dto as any).Territory !== undefined) {
      updateData.territory = (dto.territory ?? (dto as any).Territory)?.trim() || existing.territory;
    }
    if (dto.items !== undefined || (dto as any).Items !== undefined) {
      updateData.items = Array.isArray(dto.items) ? dto.items : [];
    }
    if (dto.product_id !== undefined || (dto as any).Product_Id !== undefined) {
      updateData.productId = (dto.product_id ?? (dto as any).Product_Id)?.trim() || '';
    }
    if (dto.category_id !== undefined || (dto as any).Category_Id !== undefined) {
      updateData.categoryId = (dto.category_id ?? (dto as any).Category_Id)?.trim() || '';
    }
    const rawDarkhouse = dto.darkhouse_id !== undefined ? dto.darkhouse_id : dto.warehouse_id;
    if (rawDarkhouse !== undefined) {
      updateData.darkhouseId = rawDarkhouse?.trim() || '';
    }
    if (dto.redirect_category_id !== undefined) {
      updateData.redirectCategoryId = dto.redirect_category_id?.trim() || '';
    }
    if (dto.redirect_product_id !== undefined) {
      updateData.redirectProductId = dto.redirect_product_id?.trim() || '';
    }
    if (dto.effective_from !== undefined) {
      updateData.effectiveFrom = dto.effective_from ? new Date(dto.effective_from) : existing.effectiveFrom;
    }
    if (dto.effective_to !== undefined) {
      updateData.effectiveTo = dto.effective_to ? new Date(dto.effective_to) : existing.effectiveTo;
    }
    if (dto.status !== undefined) {
      updateData.status = Boolean(dto.status);
    }
    if (dto.module !== undefined) {
      updateData.module = dto.module?.trim() ? dto.module.trim().toUpperCase() : existing.module;
    }
    if (dto.updated_by !== undefined) {
      updateData.updatedBy = dto.updated_by?.trim() || 'admin1';
    }

    const updated = await this.prisma.dashboard.update({
      where: { widgetId: trimmedId },
      data: updateData,
    });

    this.cacheService.clearAll();

    return {
      success: true,
      data: this.formatWidget(updated),
    };
  }

  /**
   * Deletes a dashboard widget by widget_id.
   */
  async deleteWidget(widgetId: string): Promise<{ success: boolean; message: string }> {
    const trimmedId = widgetId.trim();
    const existing = await this.prisma.dashboard.findUnique({
      where: { widgetId: trimmedId },
    });

    if (!existing) {
      throw new NotFoundException(
        `Dashboard widget with widget_id '${trimmedId}' was not found.`,
      );
    }

    await this.prisma.dashboard.delete({
      where: { widgetId: trimmedId },
    });

    this.cacheService.clearAll();

    return {
      success: true,
      message: `Dashboard widget with widget_id '${trimmedId}' was deleted successfully.`,
    };
  }

  /**
   * Admin Seed: Inserts the 628 HAATZA + LITE dashboard rows using ON CONFLICT (widget_id) DO NOTHING.
   * Safe to rerun, never overwrites existing items or legacy rows.
   */
  async seedDashboard(): Promise<{ totalAttempted: number; totalInserted: number }> {
    const { generate628DashboardRows } = await import('./dashboard-seed.util');
    const rows = generate628DashboardRows();
    let totalInserted = 0;

    for (const r of rows) {
      try {
        await this.prisma.$executeRaw`
          INSERT INTO dashboard (
            widget_id, widget_name, widget_redirect_to, placement, sequence,
            territory, items, product_id, category_id, darkhouse_id,
            redirect_category_id, redirect_product_id, effective_from, effective_to,
            status, module, created_by, updated_by
          ) VALUES (
            ${r.widget_id}, ${r.widget_name}, ${r.widget_redirect_to}, ${r.placement}, ${r.sequence},
            ${r.territory}, ${JSON.stringify(r.items)}::jsonb, ${r.product_id}, ${r.category_id}, ${r.darkhouse_id},
            ${r.redirect_category_id}, ${r.redirect_product_id}, ${new Date(r.effective_from)}, ${new Date(r.effective_to)},
            ${r.status}, ${r.module}, ${r.created_by}, ${r.updated_by}
          )
          ON CONFLICT (widget_id) DO NOTHING;
        `;
        totalInserted++;
      } catch (err: any) {
        this.logger.warn(`Seed row ${r.widget_id} skipped or error: ${err.message}`);
      }
    }

    this.clearCache();
    return {
      totalAttempted: rows.length,
      totalInserted,
    };
  }
}
