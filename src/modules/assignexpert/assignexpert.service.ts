import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { GetAvailableExpertsService } from '../getavailableexperts/getavailableexperts.service';
import { blockExtensionsSql } from '../nest-booking/extension-eligibility';
import type { AssignExpertDto } from './assignexpert.dto';

@Injectable()
export class AssignExpertService {
    private readonly logger = new Logger(AssignExpertService.name);

    constructor(
        @Inject(PrismaService) private readonly prisma: PrismaService,
        @Inject(NotificationsService) private readonly notifications: NotificationsService,
        @Inject(GetAvailableExpertsService) private readonly experts: GetAvailableExpertsService,
    ) { }

    async assign(dto: AssignExpertDto) {
        const { bookingId, expertId } = dto;

        const result = await this.prisma.$transaction(
            async (tx) => {
                await tx.$queryRaw`SELECT 1 FROM nest_bookings WHERE booking_id = ${bookingId}::uuid FOR UPDATE`;
                const booking = await this.experts.loadBooking(tx, bookingId);

                if (booking.expertId === expertId) this.fail('This expert is already assigned');

                // Same locks as booking and reschedule, to stop double booking
                const lockKey = `society_slot|${booking.societyId}|${booking.day}`;
                await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
                await tx.$queryRaw`
          SELECT id FROM expert_society_master
          WHERE expert_id = ${expertId} ORDER BY id FOR UPDATE`;

                const [expert] = await tx.$queryRaw<{ name: string | null; photo: string | null }[]>`
          SELECT name, expert_photo AS photo FROM user_masters
          WHERE expert_id = ${expertId} AND status = true LIMIT 1`;

                if (!expert || !(await this.experts.isFree(tx, expertId, booking))) {
                    this.fail('This expert is not available for this booking');
                }

                // A rescheduled booking stays "rescheduled"
                const newStatus = booking.status === 'rescheduled' ? 'rescheduled' : 'assigned';

                await tx.$executeRaw(Prisma.sql`
          UPDATE nest_bookings
          SET expert_id = ${expertId},
              expert_name = ${expert!.name},
              expert_photo = ${expert!.photo},
              status = true,
              status_label = ${newStatus},
              assigned_time = NOW(),
              travel_started_at = NULL,
              arrived_at = NULL,
              updated_by = 'admin',
              updated_at = NOW()
          WHERE booking_id = ${bookingId}::uuid
        `);

                return {
                    booking_id: bookingId,
                    previous_expert_id: booking.expertId,
                    expert_id: expertId,
                    expert_name: expert!.name,
                    expert_photo: expert!.photo,
                    status: newStatus,
                };
            },
            { timeout: 15000 },
        );

        this.logger.log(
            `Booking ${bookingId}: expert ${result.previous_expert_id} -> ${expertId}. Reason: ${dto.reason ?? '-'}`,
        );

        // Recalculate accept_extended strictly after commit (skip empty IDs and duplicates)
        const affectedExperts = new Set(
            [result.previous_expert_id, expertId]
                .map((id) => (id ?? '').trim())
                .filter(Boolean),
        );
        for (const id of affectedExperts) {
            try {
                await this.prisma.$executeRaw(blockExtensionsSql(id));
            } catch (err) {
                const reason = err instanceof Error ? err.message : String(err);
                this.logger.error(`accept_extended update failed for expert=${id}: ${reason}`);
            }
        }

        // Send after saving, so a notification error cannot undo the assignment
        await this.notify(result.previous_expert_id, bookingId, 'BOOKING_REASSIGNED',
            'Booking Reassigned', 'Your booking has been given to another expert.');
        await this.notify(expertId, bookingId, 'NEW_BOOKING_ASSIGNED',
            'New Booking Assigned', 'You have a new booking. Please check your schedule.');

        // Customer "Booking Confirmed" push when an unassigned booking moves from booked to assigned
        if (!result.previous_expert_id && result.status === 'assigned') {
            void this.notifyCustomerConfirmed(bookingId, expertId);
        }

        return result;
    }

    private async notifyCustomerConfirmed(bookingId: string, expertId: string) {
        try {
            const booking = await this.prisma.nest_bookings.findUnique({
                where: { booking_id: bookingId },
                select: { user_id: true },
            });
            if (!booking?.user_id) return;
            await this.notifications.sendToCustomer(
                booking.user_id,
                {
                    title: 'Booking Confirmed',
                    body: 'Your booking has been confirmed and an expert has been assigned.',
                    data: {
                        type: 'BOOKING_CONFIRMED',
                        bookingId,
                        booking_id: bookingId,
                        expert_id: expertId,
                        screen: 'booking_details',
                    },
                },
                { key: `booking_confirmed:customer:${bookingId}`, ttlSeconds: 7 * 24 * 60 * 60 },
            );
        } catch (err) {
            this.logger.warn(`BOOKING_CONFIRMED push failed for ${bookingId}: ${err instanceof Error ? err.message : err}`);
        }
    }

    private fail(message: string): never {
        throw new ConflictException({ success: false, message, errors: [] });
    }

    private async notify(expertId: string | null, bookingId: string, type: string, title: string, body: string) {
        if (!expertId) return;
        try {
            const [row] = await this.prisma.$queryRaw<{ token: string | null }[]>`
        SELECT expert_fcm_token AS token FROM user_masters WHERE expert_id = ${expertId} LIMIT 1`;
            if (!row?.token) return;
            await this.notifications.sendToToken({
                token: row.token, title, body,
                data: { type, booking_id: bookingId, expert_id: expertId },
            });
        } catch (err) {
            this.logger.warn(`Notification failed for ${expertId}: ${err instanceof Error ? err.message : err}`);
        }
    }
}