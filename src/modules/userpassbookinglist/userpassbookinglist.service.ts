import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { UserPassBookingListQuery } from './userpassbookinglist.schema';

interface PassBookingRow {
    table_id: string | null;
    booking_id: string;
    duration: string | null;
    expired_on: Date | null;
    remaining_visits: number | null;
    total_visits: number | null;
    completed_visits: number | null;
    status: boolean;
}

@Injectable()
export class UserPassBookingListService {
    constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

    async get({ userId, fromDate, toDate, duration, page, limit }: UserPassBookingListQuery) {
        const from = fromDate ?? null;
        const to = toDate ?? null;
        const minutes = duration ?? null;
        const offset = (page - 1) * limit;

        // Dates are compared with created_at in Indian time. Both dates are included.
        // The count and the list must use the same WHERE conditions.
        const [countRows, rows] = await Promise.all([
            this.prisma.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total
        FROM nestpass_booking
        WHERE user_id = ${userId}
          AND (${from}::text IS NULL OR (created_at AT TIME ZONE 'Asia/Kolkata')::date >= ${from}::date)
          AND (${to}::text IS NULL OR (created_at AT TIME ZONE 'Asia/Kolkata')::date <= ${to}::date)
          AND (${minutes}::int IS NULL OR CASE
                WHEN duration ~ '^[0-9]+:[0-5][0-9](:[0-5][0-9])?$'
                THEN EXTRACT(EPOCH FROM duration::interval) / 60
              END = ${minutes}::int)`,
            this.prisma.$queryRaw<PassBookingRow[]>`
        SELECT table_id::text AS table_id, booking_id, duration, expired_on,
               remaining_visits, total_visits, completed_visits, status
        FROM nestpass_booking
        WHERE user_id = ${userId}
          AND (${from}::text IS NULL OR (created_at AT TIME ZONE 'Asia/Kolkata')::date >= ${from}::date)
          AND (${to}::text IS NULL OR (created_at AT TIME ZONE 'Asia/Kolkata')::date <= ${to}::date)
          AND (${minutes}::int IS NULL OR CASE
                WHEN duration ~ '^[0-9]+:[0-5][0-9](:[0-5][0-9])?$'
                THEN EXTRACT(EPOCH FROM duration::interval) / 60
              END = ${minutes}::int)
        ORDER BY created_at DESC, booking_id
        LIMIT ${limit} OFFSET ${offset}`,
        ]);

        const total = countRows[0]?.total ?? 0;

        return {
            success: true,
            message: rows.length ? 'Pass bookings fetched successfully' : 'No pass bookings found',
            pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
            data: rows.map((r) => ({
                tableId: r.table_id ?? '',
                passBookingId: r.booking_id,
                duration: r.duration ?? '',
                expiredOn: r.expired_on?.toISOString() ?? '',
                remainingVisits: r.remaining_visits ?? 0,
                totalVisits: r.total_visits ?? 0,
                completedVisits: r.completed_visits ?? 0,
                status: r.status,
            })),
        };
    }
}