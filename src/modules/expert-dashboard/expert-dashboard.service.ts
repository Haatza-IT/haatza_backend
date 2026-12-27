import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { ExpertDashboardQuery } from './expert-dashboard.schema';

// Same active statuses as expert-joblist.schema.ts (normalised form)
const ACTIVE_STATUSES = ['assigned', 'ongoing', 'reschedule', 'rescheduled', 'ontheway', 'arrived'];

// UNVERIFIED: nothing in this backend writes these reasons. Matching ignores
// case, spaces, "_" and "-". Confirm the stored values in the database.
const BONUS_REASONS = {
    attendance: 'attendancebonus',
    locationSwap: 'locationswapbonus',
    bookingSwap: 'bookingswapbonus',
};

interface BookingRow {
    booking_date: string | null;
    booking_time: string | null;
    booking_type: string | null;
    duration: string | null;
    status_label: string | null;
    table_id: string;
}

interface EarningRow {
    reason: string;
    total: number;
    status: string | null;
}

interface AttendanceRow {
    attendance_date: string;
    check_in_time: Date | null;
    check_out_time: Date | null;
}

@Injectable()
export class ExpertDashboardService {
    constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

    async get(query: ExpertDashboardQuery) {
        const { expert_id: expertId, from_date: from, to_date: to } = query;

        const [upcomingBookings, earnings, services, bookingStatistics, todayAttendance] =
            await Promise.all([
                this.getUpcomingBookings(query),
                this.getEarnings(expertId, from, to),
                this.getServices(),
                this.getTodayStatistics(expertId),
                this.getTodayAttendance(expertId),
            ]);

        const bonus = (reason: string) => earnings.find((e) => e.reason === reason);
        const swapBonus = (reason: string) => ({
            total_earnings: bonus(reason)?.total ?? 0,
            status: bonus(reason)?.status ?? '',
        });

        return {
            success: true,
            message: 'Expert dashboard retrieved successfully',
            data: {
                upcoming_bookings: upcomingBookings,
                attendance_bonus: { total_earnings: bonus(BONUS_REASONS.attendance)?.total ?? 0 },
                location_swap_bonus: swapBonus(BONUS_REASONS.locationSwap),
                booking_swap_bonus: swapBonus(BONUS_REASONS.bookingSwap),
                services,
                booking_statistics: bookingStatistics,
                today_attendance: todayAttendance,
            },
        };
    }

    private async getUpcomingBookings({ expert_id, from_date, to_date, page, limit }: ExpertDashboardQuery) {
        const offset = (page - 1) * limit;

        const [countRows, bookings] = await Promise.all([
            this.prisma.$queryRaw<{ total: number }[]>`
                SELECT count(*)::int AS total
                FROM nest_bookings
                WHERE expert_id = ${expert_id}
                  AND regexp_replace(lower(status_label), '[ _-]', '', 'g') = ANY(${ACTIVE_STATUSES}::text[])
                  AND COALESCE(booking_date, (requested_at AT TIME ZONE 'Asia/Kolkata')::date)
                      BETWEEN GREATEST(${from_date}::date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date)
                          AND ${to_date}::date`,
            this.prisma.$queryRaw<BookingRow[]>`
                SELECT booking_date::text AS booking_date,
                       booking_time::text AS booking_time,
                       booking_type,
                       duration::text AS duration,
                       status_label,
                       table_id::text AS table_id
                FROM nest_bookings
                WHERE expert_id = ${expert_id}
                  AND regexp_replace(lower(status_label), '[ _-]', '', 'g') = ANY(${ACTIVE_STATUSES}::text[])
                  AND COALESCE(booking_date, (requested_at AT TIME ZONE 'Asia/Kolkata')::date)
                      BETWEEN GREATEST(${from_date}::date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date)
                          AND ${to_date}::date
                ORDER BY COALESCE(booking_date, (requested_at AT TIME ZONE 'Asia/Kolkata')::date),
                         booking_time NULLS LAST,
                         table_id
                LIMIT ${limit} OFFSET ${offset}`,
        ]);

        const totalRecords = countRows[0]?.total ?? 0;

        return {
            bookings: bookings.map((b) => ({
                booking_date: b.booking_date ?? '',
                booking_time: b.booking_time ?? '',
                booking_type: b.booking_type ?? '',
                duration: b.duration ?? '',
                status_label: b.status_label ?? '',
                table_id: b.table_id,
            })),
            pagination: {
                currentPage: page,
                limit,
                totalRecords,
                totalPages: Math.ceil(totalRecords / limit),
            },
        };
    }

    private getEarnings(expertId: string, from: string, to: string) {
        const reasons = Object.values(BONUS_REASONS);

        return this.prisma.$queryRaw<EarningRow[]>`
            SELECT regexp_replace(lower(reason), '[ _-]', '', 'g') AS reason,
                   COALESCE(SUM(total_earnings), 0)::float8 AS total,
                   CASE WHEN count(DISTINCT status) > 1 THEN 'mixed' ELSE max(status) END AS status
            FROM expert_earnings
            WHERE expert_id = ${expertId}
              AND attendance_date BETWEEN ${from}::date AND ${to}::date
              AND regexp_replace(lower(reason), '[ _-]', '', 'g') = ANY(${reasons}::text[])
            GROUP BY 1`;
    }

    private async getServices() {
        // Same filter and ordering as nest-dashboard.service.ts
        const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>`
            SELECT service_id, name, price::float8 AS price, image,
                   service_included, service_excluded, sequence
            FROM nest_service_master
            WHERE lower(status) = 'true'
            ORDER BY sequence NULLS LAST, name`;

        return rows.map((r) => ({
            serviceId: String(r.service_id ?? ''),
            name: String(r.name ?? ''),
            price: Number(r.price ?? 0),
            image: String(r.image ?? ''),
            sequence: Number(r.sequence ?? 0),
            serviceIncluded: r.service_included ?? [],
            serviceExcluded: r.service_excluded ?? [],
        }));
    }

    private async getTodayStatistics(expertId: string) {
        const rows = await this.prisma.$queryRaw<{ status: string; total: number }[]>`
            SELECT regexp_replace(lower(status_label), '[ _-]', '', 'g') AS status,
                   count(*)::int AS total
            FROM nest_bookings
            WHERE expert_id = ${expertId}
              AND COALESCE(booking_date, (requested_at AT TIME ZONE 'Asia/Kolkata')::date)
                  = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
              AND status_label IS NOT NULL
            GROUP BY 1`;

        const count = (status: string) => rows.find((r) => r.status === status)?.total ?? 0;

        return {
            cancelled: count('cancelled'),
            assigned: count('assigned'),
            reassigned: count('reassigned'),
            completed: count('completed'),
        };
    }

    private async getTodayAttendance(expertId: string) {
        const rows = await this.prisma.$queryRaw<AttendanceRow[]>`
            SELECT attendance_date::text AS attendance_date, check_in_time, check_out_time
            FROM expert_attendance
            WHERE expert_id = ${expertId}
              AND attendance_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
            ORDER BY check_in_time DESC NULLS LAST
            LIMIT 1`;

        const row = rows[0];

        return {
            attendance_date: row?.attendance_date ?? '',
            check_in_time: row?.check_in_time?.toISOString() ?? '',
            check_out_time: row?.check_out_time?.toISOString() ?? '',
        };
    }
}