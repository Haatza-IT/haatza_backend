import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

export interface Expert {
    userId: string;
    expertId: string;
}

@Injectable()
export class ExpertDeviceService {
    constructor(private readonly prisma: PrismaService) { }

    async saveToken(body: Record<string, unknown>, expert: Expert) {
        const token = typeof body?.token === 'string' ? body.token.trim() : '';
        const platform = body?.platform;
        if (!token || (platform !== 'android' && platform !== 'ios')) {
            throw new UnprocessableEntityException('token and platform (android or ios) are required');
        }

        await this.prisma.$executeRaw`
      UPDATE "user_masters"
      SET "expert_fcm_token" = ${token}, "updated_by" = ${expert.userId}, "updatedAt" = now()
      WHERE "userId" = ${expert.userId}`;
        return { saved: true };
    }

    async getActiveBooking(expert: Expert) {
        const booking = await this.prisma.nest_bookings.findFirst({
            where: {
                expert_id: expert.expertId,
                status_label: { in: ['on the way', 'arrived', 'ongoing'], mode: 'insensitive' },
            },
            orderBy: { updated_at: 'desc' },
        });
        if (!booking) return { booking: null };

        const label = (booking.status_label ?? '').toLowerCase();
        return {
            booking: {
                bookingId: booking.booking_id,
                status: label === 'on the way' ? 'ON_THE_WAY' : label.toUpperCase(),
                customerName: booking.user_name,
                customerPhone: booking.user_phone_number,
                address: booking.user_address,
                flatNo: booking.flat_no_floor_no,
                building: booking.building_tower_name,
                society: booking.society_name,
                lat: booking.latitude ? Number(booking.latitude) : null,
                lng: booking.longitude ? Number(booking.longitude) : null,
            },
        };
    }
}