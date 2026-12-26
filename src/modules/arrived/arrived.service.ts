import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { changeBookingStatus } from '../../common/utils/booking-status';
import { ExpertLocationService } from '../expert-location/expert-location.service';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class ArrivedService {
    private readonly logger = new Logger(ArrivedService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly location: ExpertLocationService,
        private readonly notifications: NotificationsService,
    ) { }

    async arrived(bookingId: string, expertId: string, updatedBy: string) {
        const changed = await changeBookingStatus(
            this.prisma, bookingId, expertId,
            'on the way', 'arrived', { arrived_at: new Date() },
            updatedBy,
        );

        if (changed) {
            // Location data will be deleted in 1 hour
            await this.location
                .endTracking(bookingId)
                .catch(() => this.logger.warn(`Could not end tracking: ${bookingId}`));
            void this.notifyCustomerArrived(bookingId, expertId);
        }

        return { bookingId, status: 'ARRIVED' };
    }

    private async notifyCustomerArrived(bookingId: string, expertId: string): Promise<void> {
        try {
            const booking = await this.prisma.nest_bookings.findUnique({
                where: { booking_id: bookingId },
                select: { user_id: true },
            });
            if (!booking?.user_id) return;
            await this.notifications.sendToCustomer(
                booking.user_id,
                {
                    title: 'Expert Arrived',
                    body: 'Your expert has arrived at your location.',
                    data: {
                        type: 'EXPERT_ARRIVED',
                        bookingId,
                        booking_id: bookingId,
                        screen: 'booking_tracking',
                    },
                },
                { key: `expert_arrived:customer:${bookingId}:${expertId}`, ttlSeconds: 24 * 60 * 60 },
            );
        } catch (err) {
            this.logger.warn(`EXPERT_ARRIVED push failed for booking=${bookingId}: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
}