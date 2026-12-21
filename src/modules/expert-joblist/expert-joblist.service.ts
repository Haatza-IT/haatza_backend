import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { ExpertJobListQuery } from './expert-joblist.schema';

interface JobRow {
    table_id: string;
    flat_no_floor_no: string | null;
    building_tower_name: string | null;
    address: string | null;
    requested_at: Date | null;
    duration: number | null; // minutes
    booking_type: string | null;
}

@Injectable()
export class ExpertJobListService {
    constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

    async get({ expertId, status, page, limit }: ExpertJobListQuery) {
        const offset = (page - 1) * limit;

        const [countRows, rows] = await Promise.all([
            this.prisma.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total
        FROM nest_bookings
        WHERE expert_id = ${expertId}
          AND lower(trim(status_label)) = ANY(${status}::text[])`,
            this.prisma.$queryRaw<JobRow[]>`
        SELECT table_id::text AS table_id,
               "flat_no/floor_no" AS flat_no_floor_no,
               "building/tower_name" AS building_tower_name,
               user_address AS address,
               requested_at,
               (EXTRACT(EPOCH FROM duration) / 60)::int AS duration,
               booking_type
        FROM nest_bookings
        WHERE expert_id = ${expertId}
          AND lower(trim(status_label)) = ANY(${status}::text[])
        ORDER BY requested_at DESC, table_id
        LIMIT ${limit} OFFSET ${offset}`,
        ]);

        const total = countRows[0]?.total ?? 0;

        return {
            success: true,
            message: rows.length ? 'Jobs fetched successfully' : 'No jobs found',
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit),
            },
            data: rows.map((r) => ({
                tableId: r.table_id,
                flatNoFloorNo: r.flat_no_floor_no ?? '',
                buildingTowerName: r.building_tower_name ?? '',
                address: r.address ?? '',
                requestedAt: r.requested_at?.toISOString() ?? '',
                duration: r.duration ?? 0,
                bookingType: r.booking_type ?? '',
            })),
        };
    }
}