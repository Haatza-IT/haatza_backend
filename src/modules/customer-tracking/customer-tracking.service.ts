import { ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import Redis from 'ioredis';
import { PrismaService } from '../../database/prisma.service';
import { REDIS } from '../../common/redis/redis.module';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS_NAMES: Record<string, string> = {
    assigned: 'ASSIGNED',
    reschedule: 'ASSIGNED',
    rescheduled: 'ASSIGNED',
    'on the way': 'ON_THE_WAY',
    arrived: 'ARRIVED',
    ongoing: 'ONGOING',
    completed: 'COMPLETED',
    cancelled: 'CANCELLED',
};

@Injectable()
export class CustomerTrackingService {
    private readonly logger = new Logger(CustomerTrackingService.name);

    constructor(
        private readonly prisma: PrismaService,
        @Inject(REDIS) private readonly redis: Redis,
    ) { }

    async getTracking(bookingId: string, userId: string) {
        if (!UUID_PATTERN.test(bookingId)) throw new NotFoundException('Booking not found');

        const booking = await this.prisma.nest_bookings.findUnique({
            where: { booking_id: bookingId },
            select: {
                user_id: true, status_label: true, latitude: true, longitude: true,
                expert_id: true, expert_name: true, expert_photo: true,
            },
        });
        if (!booking) throw new NotFoundException('Booking not found');
        if (booking.user_id !== userId) throw new ForbiddenException('This is not your booking');

        const label = (booking.status_label ?? '').trim().toLowerCase();
        const status = STATUS_NAMES[label] ?? label.toUpperCase();
        const showPhone = status === 'ON_THE_WAY' || status === 'ARRIVED';

        const expert = booking.expert_id
            ? await this.prisma.userMaster.findFirst({
                where: { expertId: booking.expert_id },
                select: { phoneNumber: true, expertPhoto: true },
            })
            : null;

        return {
            status,
            destination:
                booking.latitude != null && booking.longitude != null
                    ? { lat: Number(booking.latitude), lng: Number(booking.longitude) }
                    : null,
            expert: booking.expert_id
                ? {
                    name: booking.expert_name,
                    photoUrl: booking.expert_photo ?? expert?.expertPhoto ?? null,
                    phone: showPhone ? (expert?.phoneNumber ?? null) : null,
                }
                : null,
            location: status === 'ON_THE_WAY' ? await this.latestLocation(bookingId) : null,
            route: null, // needs Google Routes, later
        };
    }

    private async latestLocation(bookingId: string) {
        try {
            const raw = await this.redis.get(`tracking:${bookingId}:latest`);
            if (!raw) return null;
            const point = JSON.parse(raw);
            return {
                lat: point.lat,
                lng: point.lng,
                heading: point.heading ?? null,
                recordedAt: point.recordedAt,
            };
        } catch {
            this.logger.warn(`Could not read location for booking ${bookingId}`);
            return null;
        }
    }
}