import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { ExpertDashboardQuery } from './expert-dashboard.schema';

// Same active statuses as expert-joblist.schema.ts (normalised form)
const ACTIVE_STATUSES = ['assigned', 'ongoing', 'reschedule', 'rescheduled', 'ontheway', 'arrived'];

const UPCOMING_LIMIT = 10;

// Response key -> accepted `reason` values (lowercase, without spaces, "_" or "-").
// UNVERIFIED: confirm the stored values in the database.
const BONUS_REASONS = {
    attendance_bonus: ['attendancebonus'],
    location_swap_bonus: ['locationswap', 'locationswapbonus'],
    booking_swap_bonus: ['bookingswap', 'bookingswapbonus'],
    referral_bonus: ['referral', 'referralbonus'],
};

type BonusKey = keyof typeof BONUS_REASONS;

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
    attendance_id: string;
    attendance_date: string;
    check_in_time: Date | null;
    check_out_time: Date | null;
}

interface ProfileRow {
    is_nest_expert: boolean;
    primary_location: string[] | null;
    rating: number;
    total_jobs: number;
    shift_hours: number | null;
}

@Injectable()
export class ExpertDashboardService {
    constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

    async get({ expert_id: expertId, from_date: from, to_date: to }: ExpertDashboardQuery) {
        const [walletBalance, bonuses, todayAttendance, upcomingBookings, profile] = await Promise.all([
            this.getWalletBalance(expertId),
            this.getBonusTotals(expertId, from, to),
            this.getTodayAttendance(expertId),
            this.getUpcomingBookings(expertId),
            this.getExpertProfile(expertId),
        ]);

        return {
            success: true,
            message: 'Expert dashboard retrieved successfully',
            data: {
                expert_id: expertId,
                is_nest_expert: profile.is_nest_expert,
                primary_location: profile.primary_location,
                rating: profile.rating,
                total_jobs: profile.total_jobs,
                wallet_balance: walletBalance,
                ...bonuses,
                today_attendance: {
                    ...todayAttendance,
                    // From user_masters; omitted when not configured
                    ...(profile.shift_hours !== null && { shift_hours: profile.shift_hours }),
                },
                upcoming_bookings: upcomingBookings,
            },
        };
    }

    private async getExpertProfile(expertId: string) {
        const rows = await this.prisma.$queryRaw<ProfileRow[]>`
            SELECT "isNestExpert" AS is_nest_expert,
                   nest_primary_location AS primary_location,
                   average_rating::float8 AS rating,
                   total_jobs,
                   shift_hours
            FROM user_masters
            WHERE expert_id = ${expertId}
            LIMIT 1`;

        return {
            is_nest_expert: rows[0]?.is_nest_expert ?? false,
            primary_location: rows[0]?.primary_location ?? [],
            rating: rows[0]?.rating ?? 0,
            total_jobs: rows[0]?.total_jobs ?? 0,
            shift_hours: rows[0]?.shift_hours ?? null,
        };
    }

    // One wallet row per expert (expert_id is unique)
    private async getWalletBalance(expertId: string) {
        const rows = await this.prisma.$queryRaw<{ balance: number }[]>`
            SELECT COALESCE(balance, 0)::float8 AS balance
            FROM expert_wallet
            WHERE expert_id = ${expertId}
            LIMIT 1`;

        return rows[0]?.balance ?? 0;
    }

    private async getBonusTotals(expertId: string, from: string, to: string) {
        const reasons = Object.values(BONUS_REASONS).flat();

        // Newest first, so the first match below is the latest row
        const rows = await this.prisma.$queryRaw<EarningRow[]>`
            SELECT regexp_replace(lower(reason), '[ _-]', '', 'g') AS reason,
                   total_earnings::float8 AS total,
                   status
            FROM expert_earnings
            WHERE expert_id = ${expertId}
              AND attendance_date BETWEEN ${from}::date AND ${to}::date
              AND regexp_replace(lower(reason), '[ _-]', '', 'g') = ANY(${reasons}::text[])
            ORDER BY attendance_date DESC, created_at DESC`;

        const totalFor = (key: BonusKey) => {
            const matches = rows.filter((r) => BONUS_REASONS[key].includes(r.reason));

            return {
                total_earnings: matches.reduce((sum, r) => sum + r.total, 0),
                status: matches[0]?.status ?? '',
            };
        };

        return {
            attendance_bonus: totalFor('attendance_bonus'),
            location_swap_bonus: totalFor('location_swap_bonus'),
            booking_swap_bonus: totalFor('booking_swap_bonus'),
            referral_bonus: totalFor('referral_bonus'),
        };
    }

    private async getTodayAttendance(expertId: string) {
        const rows = await this.prisma.$queryRaw<AttendanceRow[]>`
            SELECT attendance_id, attendance_date::text AS attendance_date, check_in_time, check_out_time
            FROM expert_attendance
            WHERE expert_id = ${expertId}
              AND attendance_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
            ORDER BY check_in_time DESC NULLS LAST
            LIMIT 1`;

        const row = rows[0];

        let status = 'not checked in';
        if (row?.check_out_time) status = 'checked out';
        else if (row?.check_in_time) status = 'checked in';

        return {
            attendance_id: row?.attendance_id ?? '',
            status,
            check_in_time: row?.check_in_time?.toISOString() ?? '',
            check_out_time: row?.check_out_time?.toISOString() ?? '',
        };
    }

    // Next bookings from today (IST) onwards, independent of from_date / to_date
    private async getUpcomingBookings(expertId: string) {
        const bookings = await this.prisma.$queryRaw<BookingRow[]>`
            SELECT booking_date::text AS booking_date,
                   booking_time::text AS booking_time,
                   booking_type,
                   duration::text AS duration,
                   status_label,
                   table_id::text AS table_id
            FROM nest_bookings
            WHERE expert_id = ${expertId}
              AND regexp_replace(lower(status_label), '[ _-]', '', 'g') = ANY(${ACTIVE_STATUSES}::text[])
              AND COALESCE(booking_date, (requested_at AT TIME ZONE 'Asia/Kolkata')::date)
                  >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date
            ORDER BY COALESCE(booking_date, (requested_at AT TIME ZONE 'Asia/Kolkata')::date),
                     booking_time NULLS LAST,
                     table_id
            LIMIT ${UPCOMING_LIMIT}`;

        return bookings.map((b) => ({
            booking_date: b.booking_date ?? '',
            booking_time: b.booking_time ?? '',
            booking_type: b.booking_type ?? '',
            duration: b.duration ?? '',
            status_label: b.status_label ?? '',
            table_id: b.table_id,
        }));
    }
}