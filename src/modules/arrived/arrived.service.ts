import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { changeBookingStatus } from '../../common/utils/booking-status';
import { ExpertLocationService } from '../expert-location/expert-location.service';

@Injectable()
export class ArrivedService {
    private readonly logger = new Logger(ArrivedService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly location: ExpertLocationService,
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
            // TODO: send ARRIVED push to the customer
        }

        return { bookingId, status: 'ARRIVED' };
    }
}