import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

interface PassRow {
    booking_id: string;
    status: boolean;
    remaining_visits: number | null;
    completed_visits: number | null;
    total_visits: number | null;
    expired_on: Date | null;
    paid_amount: number | null;
    duration: string | null;
}

interface VisitRow {
    booking_id: string;
    table_id: string;
    requested_at: Date | null;
    status_label: string | null;
    booking_type: string | null;
    duration: number | null; // minutes
    expert_photo: string | null;
    expert_name: string | null;
}

@Injectable()
export class UserPassBookingDetailsService {
    constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

    async get(tableId: string) {
        // Step 1: the pass booking, found by its table id
        const passRows = await this.prisma.$queryRaw<PassRow[]>`
      SELECT booking_id, status, remaining_visits, completed_visits, total_visits,
             expired_on, paid_amount::float8 AS paid_amount, duration
      FROM nestpass_booking
      WHERE table_id = ${tableId}::uuid
      LIMIT 1`;

        const pass = passRows[0];
        if (!pass) throw new NotFoundException('Pass booking not found');

        // Step 2: all nest bookings made with this pass booking
        const visits = await this.prisma.$queryRaw<VisitRow[]>`
      SELECT booking_id::text AS booking_id, table_id::text AS table_id,
             requested_at, status_label, booking_type,
             (EXTRACT(EPOCH FROM duration) / 60)::int AS duration,
             expert_photo, expert_name
      FROM nest_bookings
      WHERE nest_pass_booking_id = ${pass.booking_id}
      ORDER BY requested_at DESC`;

        return {
            success: true,
            message: 'Pass booking details fetched successfully',
            passBooking: {
                passBookingId: pass.booking_id,
                status: pass.status,
                remainingVisits: pass.remaining_visits ?? 0,
                completedVisits: pass.completed_visits ?? 0,
                totalVisits: pass.total_visits ?? 0,
                expiredOn: pass.expired_on?.toISOString() ?? '',
                paidAmount: pass.paid_amount ?? 0,
                duration: pass.duration ?? '',
            },
            bookings: visits.map((v) => ({
                bookingId: v.booking_id,
                tableId: v.table_id,
                requestedAt: v.requested_at?.toISOString() ?? '',
                statusLabel: v.status_label ?? '',
                bookingType: v.booking_type ?? '',
                duration: v.duration ?? 0,
                expertPhoto: v.expert_photo ?? '',
                expertName: v.expert_name ?? '',
            })),
        };
    }
}