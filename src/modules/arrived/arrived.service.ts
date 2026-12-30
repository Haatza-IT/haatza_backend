import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { changeBookingStatus } from '../../common/utils/booking-status';
import { ExpertLocationService } from '../expert-location/expert-location.service';
import { distanceMeters } from '../expert-location/location.utils';
import { NotificationsService } from '../notifications/notifications.service';
import { ArrivedDto } from './arrived.dto';

const MAX_ARRIVAL_DISTANCE_M = 100;

@Injectable()
export class ArrivedService {
    private readonly logger = new Logger(ArrivedService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly location: ExpertLocationService,
        private readonly notifications: NotificationsService,
    ) { }

    async arrived(bookingId: string, expertId: string, updatedBy: string, expertLocation: ArrivedDto) {
        await this.checkDistance(bookingId, expertId, expertLocation);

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

    // Checks distance only for this expert's "on the way" booking.
    // All other cases are handled by changeBookingStatus, same as before.
    private async checkDistance(bookingId: string, expertId: string, expertLocation: ArrivedDto): Promise<void> {
        const booking = await this.prisma.nest_bookings.findUnique({
            where: { booking_id: bookingId },
            select: { expert_id: true, status_label: true, latitude: true, longitude: true },
        });
        if (
            !booking ||
            booking.expert_id !== expertId ||
            booking.status_label?.trim().toLowerCase() !== 'on the way'
        ) {
            return;
        }

        const lat = Number(booking.latitude ?? 0);
        const lng = Number(booking.longitude ?? 0);
        if (lat === 0 || lng === 0) {
            throw new ConflictException('Customer location is not available.');
        }

        const distance = distanceMeters(
            { lat: expertLocation.lat, lng: expertLocation.lng },
            { lat, lng },
        );
        if (distance > MAX_ARRIVAL_DISTANCE_M) {
            throw new ConflictException(
                `You have not reached the location. You are ${Math.ceil(distance)} m away. Move within 100 m and try again.`,
            );
        }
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