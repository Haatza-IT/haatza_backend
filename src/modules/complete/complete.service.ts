import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { changeBookingStatus } from '../../common/utils/booking-status';

@Injectable()
export class CompleteService {
    constructor(private readonly prisma: PrismaService) { }

    async complete(bookingId: string, expertId: string, updatedBy: string) {
        await changeBookingStatus(
            this.prisma, bookingId, expertId,
            'ongoing', 'completed', { completed_time: new Date() },
            updatedBy,
        );
        return { bookingId, status: 'COMPLETED' };
    }
}