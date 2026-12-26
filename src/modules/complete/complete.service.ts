import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { changeBookingStatus } from '../../common/utils/booking-status';
import { InvoiceService } from '../invoice/invoice.service';

@Injectable()
export class CompleteService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly invoiceService: InvoiceService,
    ) { }

    async complete(bookingId: string, expertId: string, updatedBy: string) {
        const changed = await changeBookingStatus(
            this.prisma, bookingId, expertId,
            'ongoing', 'completed', { completed_time: new Date() },
            updatedBy,
        );
        if (changed) {
            void this.invoiceService.enqueueForBooking(bookingId);
        }
        return { bookingId, status: 'COMPLETED' };
    }
}