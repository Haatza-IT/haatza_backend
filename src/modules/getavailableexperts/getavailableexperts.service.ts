import {
    ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { isExpertFree } from '../nest-expert-reschedule/reschedule.availability';

const IST_OFFSET_MS = 330 * 60 * 1000;
const CAN_ASSIGN = ['booked', 'confirmed', 'assigned', 'rescheduled', 'on the way', 'arrived'];

@Injectable()
export class GetAvailableExpertsService {
    constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

    async getAvailableExperts(bookingId: string) {
        const booking = await this.loadBooking(this.prisma, bookingId);

        const experts = await this.prisma.$queryRaw<
            { expert_id: string; name: string | null; photo: string | null }[]
        >(Prisma.sql`
      SELECT DISTINCT esm.expert_id, um.name, um.expert_photo AS photo
      FROM expert_society_master esm
      JOIN user_masters um ON um.expert_id = esm.expert_id AND um.status = true
      WHERE esm.society_id = ${booking.societyId}
        AND esm.is_active = true
      ORDER BY esm.expert_id
    `);

        const free: typeof experts = [];
        for (const expert of experts) {
            if (expert.expert_id === booking.expertId) continue; // already on this booking
            if (await this.isFree(this.prisma, expert.expert_id, booking)) free.push(expert);
        }

        return { booking_id: bookingId, current_expert_id: booking.expertId, experts: free };
    }

    // Also used by assignexpert, so both APIs follow the same rules
    async loadBooking(db: Prisma.TransactionClient, bookingId: string) {
        const [row] = await db.$queryRaw<{
            status: string; expert_id: string | null; society_id: bigint | null;
            requested_at: Date; seconds: number | null;
        }[]>(Prisma.sql`
      SELECT LOWER(TRIM(COALESCE(status_label, ''))) AS status,
             expert_id, society_id, requested_at,
             (EXTRACT(EPOCH FROM duration)
               + COALESCE(EXTRACT(EPOCH FROM extended_duration), 0))::int AS seconds
      FROM nest_bookings
      WHERE booking_id = ${bookingId}::uuid
    `);

        if (!row) {
            throw new NotFoundException({ success: false, message: 'Booking not found', errors: [] });
        }
        if (!CAN_ASSIGN.includes(row.status)) {
            throw new ConflictException({
                success: false, message: `Cannot assign an expert when status is "${row.status}"`, errors: [],
            });
        }
        if (row.society_id === null || !row.seconds) {
            throw new UnprocessableEntityException({
                success: false, message: 'Booking has no society or duration', errors: [],
            });
        }

        // If the booking time has passed, the expert must be free from now
        const start = new Date(Math.max(row.requested_at.getTime(), Date.now()));
        const ist = new Date(start.getTime() + IST_OFFSET_MS);
        const day = ist.toISOString().slice(0, 10);
        const from = ist.getUTCHours() * 60 + ist.getUTCMinutes();

        return {
            bookingId,
            status: row.status,
            expertId: (row.expert_id ?? '').trim() || null,
            societyId: row.society_id,
            day,
            slot: {
                start,
                end: new Date(start.getTime() + row.seconds * 1000),
                date: new Date(day),
                from,
                to: from + Math.ceil(row.seconds / 60),
            },
        };
    }

    // Shift, leave, other bookings (+5 min) and lunch break
    async isFree(
        db: Prisma.TransactionClient,
        expertId: string,
        booking: Awaited<ReturnType<GetAvailableExpertsService['loadBooking']>>,
    ): Promise<boolean> {
        const { societyId, bookingId, slot, day } = booking;
        if (!(await isExpertFree(db, expertId, societyId, bookingId, slot))) return false;

        const lunch = await db.$queryRaw<unknown[]>(Prisma.sql`
      SELECT 1 FROM expert_attendance
      WHERE expert_id = ${expertId}
        AND attendance_date = ${day}::date
        AND break_start_time < ${slot.end}::timestamptz
        AND COALESCE(break_end_time, break_start_time + interval '40 minutes')
            > ${slot.start}::timestamptz
      LIMIT 1
    `);
        return lunch.length === 0;
    }
}