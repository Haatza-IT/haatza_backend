import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { NestBookingService } from '../nest-booking/nest-booking.service';
import { NotificationsService } from '../notifications/notifications.service';
import { blockExtensionsSql } from '../nest-booking/extension-eligibility';
import type { CancelBookingDto } from './cancelbooking.dto';

const CAN_CANCEL = ['booked', 'confirmed', 'assigned', 'rescheduled', 'on the way', 'arrived'];

@Injectable()
export class CancelBookingService {
    private readonly logger = new Logger(CancelBookingService.name);

    constructor(
        @Inject(PrismaService) private readonly prisma: PrismaService,
        @Inject(NestBookingService) private readonly nestBooking: NestBookingService,
        @Inject(NotificationsService) private readonly notifications: NotificationsService,
    ) { }

    async cancel({ bookingId, reason }: CancelBookingDto) {
        const before = await this.prisma.$transaction(async (tx) => {
            const [row] = await tx.$queryRaw<{
                status: string; expert_id: string | null; user_id: string | null; money_paid: boolean;
            }[]>`
        SELECT LOWER(TRIM(COALESCE(status_label, ''))) AS status,
               expert_id,
               user_id,
               ((payment_status AND total_amount > 0) OR wallet_usage > 0) AS money_paid
        FROM nest_bookings
        WHERE booking_id = ${bookingId}::uuid
        FOR UPDATE`;

            if (!row) {
                throw new NotFoundException({ success: false, message: 'Booking not found', errors: [] });
            }
            if (!CAN_CANCEL.includes(row.status)) {
                throw new ConflictException({
                    success: false, message: `Cannot cancel when status is "${row.status}"`, errors: [],
                });
            }

            // Existing function: sets "cancelled" and gives the pass visit back
            await this.nestBooking.updateBookingStatus(bookingId, 'cancelled', 'admin', tx);
            return row;
        });

        // No column for the reason yet, so it is only written to the server log
        this.logger.log(`Booking ${bookingId} cancelled. Reason: ${reason}`);
        const cancelledExpertId = (before.expert_id ?? '').trim();
        if (cancelledExpertId) {
            try {
                await this.prisma.$executeRaw(blockExtensionsSql(cancelledExpertId));
            } catch (err) {
                const reasonText = err instanceof Error ? err.message : String(err);
                this.logger.error(`accept_extended update failed for expert=${cancelledExpertId}: ${reasonText}`);
            }
        }
        await this.notifyExpert(before.expert_id, bookingId);
        void this.notifications.sendToCustomer(
            before.user_id,
            {
                title: 'Booking Cancelled',
                body: 'Your booking has been cancelled.',
                data: {
                    type: 'BOOKING_CANCELLED',
                    bookingId,
                    booking_id: bookingId,
                    screen: 'booking_details',
                },
            },
            { key: `booking_cancelled:customer:${bookingId}`, ttlSeconds: 7 * 24 * 60 * 60 },
        );

        return {
            booking_id: bookingId,
            status: 'cancelled',
            reason,
            refund_needed: before.money_paid, // no automatic refund
        };
    }

    private async notifyExpert(expertId: string | null, bookingId: string) {
        if (!expertId) return;
        try {
            const [row] = await this.prisma.$queryRaw<{ token: string | null }[]>`
        SELECT expert_fcm_token AS token FROM user_masters WHERE expert_id = ${expertId} LIMIT 1`;
            if (!row?.token) return;
            await this.notifications.sendToToken({
                token: row.token,
                title: 'Booking Cancelled',
                body: 'A booking assigned to you has been cancelled.',
                data: { type: 'BOOKING_CANCELLED', booking_id: bookingId, expert_id: expertId },
            });
        } catch (err) {
            this.logger.warn(`Notification failed for ${expertId}: ${err instanceof Error ? err.message : err}`);
        }
    }
}