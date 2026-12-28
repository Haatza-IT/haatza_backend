import {
  Injectable,
  ConflictException,
  NotFoundException,
  Inject,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type {
  CreateNestAreaInput,
  QueryNestAreasInput,
} from './nest-areas.schema';

@Injectable()
export class NestAreasService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
  ) { }

  private num(val: unknown, fallback = 0): number {
    return val === null || val === undefined ? fallback : Number(val);
  }

  /** Active experts per area (key is the lowercase area name). */
  private async getExpertCounts(): Promise<Map<string, number>> {
    const experts = await this.prisma.userMaster.findMany({
      where: { isNestExpert: true, status: true },
      select: { nestPrimaryLocation: true },
    });
    const counts = new Map<string, number>();
    for (const expert of experts) {
      for (const name of new Set(expert.nestPrimaryLocation.map((n) => n.toLowerCase()))) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
    return counts;
  }

  /** Case-insensitive exact match. Returns the stored name, or null. */
  private async findStoredName(areaName: string): Promise<string | null> {
    const rows = await this.prisma.$queryRaw<{ area_name: string }[]>`
      SELECT area_name FROM area_master
      WHERE lower(area_name) = lower(${areaName.trim()})
      LIMIT 1`;
    return rows[0]?.area_name ?? null;
  }

  private serializeArea(a: any, counts: Map<string, number>) {
    const experts = counts.get(a.areaName.toLowerCase()) ?? 0;
    return {
      tableId: a.tableId,
      areaName: a.areaName,
      city: a.city ?? '',
      state: a.state ?? '',
      country: a.country ?? '',
      pincode: Number(a.pinCode) || 0,
      latitude: this.num(a.latitude),
      longitude: this.num(a.longitude),
      serviceStatus: a.acceptBooking,
      acceptBooking: a.acceptBooking,
      coverageRadius: this.num(a.coverageRadius),
      surgePricing: this.num(a.surgeField, 1),
      priorityArea: a.priorityArea,
      isActive: a.status,
      workingHours: a.workingHours ?? '',
      Experts: experts,
      expertCount: experts,
      // No columns for these three
      workersAvailable: experts > 0,
      estimatedTimeInMinutes: 0,
      nearestWorkerDistanceMeters: 0,
      searchKey: a.searchKey ?? null,
      createdBy: a.createdBy ?? null,
      updatedBy: a.updatedBy ?? null,
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
    };
  }

  private serializeDuration(d: any) {
    const secondTime = this.num(d.secondTimeUserPrice);
    return {
      tableId: d.tableId,
      duration: String(d.duration),
      areaName: d.areaName,
      displayTime: d.displayTime ?? '',
      sequence: d.sequence ?? 0,
      price: this.num(d.price),
      originalPrice: this.num(d.price),
      isActive: d.status,
      badge: d.badge ?? '',
      startTime: '00:00.0',
      endTime: '00:00.0',
      firstTimeUser: this.num(d.firstTimeUserPrice),
      secoundtimeuser: secondTime,
      secondTimeUser: secondTime,
      regularUser: this.num(d.regularUserPrice),
      govtTax: this.num(d.govtTax),
      expertMobilityFee: this.num(d.expertMobilityFee),
      platformFee: this.num(d.platformFee),
      acceptInstance: d.acceptInstance ?? false,
      acceptSchedule: d.acceptSchedule ?? false,
      extendDetails: d.extendDetails ?? [],
    };
  }

  private findDurations(areaName: string) {
    return this.prisma.nestDuration.findMany({
      where: { areaName },
      orderBy: [{ sequence: 'asc' }, { duration: 'asc' }],
    });
  }

  async listAreas({ page, limit, search, status, isActive }: QueryNestAreasInput) {
    const active = isActive ?? status;
    const where: any = {};
    if (active !== undefined) where.status = active;
    if (search) {
      where.OR = [
        { areaName: { contains: search, mode: 'insensitive' } },
        { city: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [total, rows, counts] = await Promise.all([
      this.prisma.areaMaster.count({ where }),
      this.prisma.areaMaster.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { areaName: 'asc' },
      }),
      this.getExpertCounts(),
    ]);
    const totalPages = Math.ceil(total / limit) || 1;

    return {
      success: true,
      data: rows.map((r) => this.serializeArea(r, counts)),
      pagination: { page, limit, total, totalPages },
    };
  }

  async checkArea(areaName: string) {
    const exists = (await this.findStoredName(areaName)) !== null;
    return {
      success: true,
      available: exists, // Wix contract: true means it already exists
      message: exists ? 'Area already available' : 'Area not available',
    };
  }

  async getAreaByName(requested: string) {
    const areaName = await this.findStoredName(requested);
    const area = areaName
      ? await this.prisma.areaMaster.findUnique({ where: { areaName } })
      : null;
    if (!areaName || !area) {
      throw new NotFoundException({
        success: false,
        message: `Area '${requested}' not found`,
        errors: [],
      });
    }

    const [durations, counts] = await Promise.all([
      this.findDurations(areaName),
      this.getExpertCounts(),
    ]);
    const data = {
      area: this.serializeArea(area, counts),
      durations: durations.map((d) => this.serializeDuration(d)),
    };

    return {
      success: true,
      message: 'Nest area details fetched successfully',
      data,
      ...data,
    };
  }

  async getAreaById(tableId: string) {
    const area = await this.prisma.areaMaster.findUnique({ where: { tableId } });
    if (!area) {
      throw new NotFoundException({ success: false, message: 'Area not found', errors: [] });
    }
    return this.getAreaByName(area.areaName);
  }

  async createAreaWithDurations(input: CreateNestAreaInput) {
    const { areaName } = input;
    const conflict = () =>
      new ConflictException({
        success: false,
        message: `Area '${areaName}' already exists`,
        errors: [{ field: 'areaName', message: 'Already exists' }],
      });

    if (await this.findStoredName(areaName)) throw conflict();

    const isActive = input.isActive ?? input.status ?? true;

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.areaMaster.create({
          data: {
            areaName,
            city: input.city,
            state: input.state,
            country: input.country,
            pinCode: input.pincode != null ? String(input.pincode).trim() : null,
            latitude: input.latitude,
            longitude: input.longitude,
            coverageRadius: input.coverageRadius,
            surgeField: input.surgePricing ?? 1,
            priorityArea: input.priorityArea,
            status: isActive,
            // UI label for Active Status: "Accept bookings in this market"
            acceptBooking: input.acceptBooking ?? input.serviceStatus ?? isActive,
            workingHours: input.workingHours,
            searchKey: input.searchKey,
            createdBy: 'admin',
            updatedBy: 'admin',
          },
        });

        await tx.nestDuration.createMany({
          data: input.durations.map((d) => ({
            areaName,
            duration: d.duration,
            displayTime: d.displayTime,
            sequence: d.sequence,
            price: d.price,
            status: d.isActive ?? d.status ?? true,
            badge: d.badge || null,
            firstTimeUserPrice: d.firstTimeUser,
            secondTimeUserPrice: d.secondTimeUser ?? d.secoundtimeuser,
            regularUserPrice: d.regularUser,
            govtTax: d.govtTax,
            expertMobilityFee: d.expertMobilityFee,
            platformFee: d.platformFee,
            acceptInstance: d.acceptInstance,
            acceptSchedule: d.acceptSchedule,
            extendDetails: d.extendDetails,
            createdBy: 'admin',
            updatedBy: 'admin',
          })),
        });
      });
    } catch (err: any) {
      if (err?.code === 'P2002') throw conflict();
      throw err;
    }

    const { area, durations } = await this.getAreaByName(areaName);

    return {
      success: true,
      message: 'Nest area and duration records created successfully',
      area,
      durationCount: durations.length,
      durations,
    };
  }
}