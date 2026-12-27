import {
    BadRequestException,
    ForbiddenException,
    Inject,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { NestBookingDetails } from './nestbooking-details.types';
import {
    fetchNestBookingDetailsRow,
    mapNestBookingDetails,
} from './nestbooking-details.mapper';

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class NestBookingDetailsService {
    constructor(
        @Inject(PrismaService) private readonly prisma: PrismaService,
    ) { }

    /**
     * Fetches full details for a single booking from public.nest_bookings by booking_id (table_id).
     */
    async getDetails(
        tableId: string,
        customerId: string,
    ): Promise<NestBookingDetails & { invoice_url: string }> {
        if (!tableId || !UUID_RE.test(tableId)) {
            throw new BadRequestException({
                success: false,
                message: 'table_id must be a valid UUID',
                errors: [],
            });
        }

        const row = await fetchNestBookingDetailsRow(this.prisma, tableId);
        if (!row) {
            throw new NotFoundException({
                success: false,
                message: 'Booking not found',
                errors: [],
            });
        }

        // Strict ownership validation: customer can only access their own booking
        if (!customerId || row.owner_id !== customerId) {
            throw new ForbiddenException({
                success: false,
                message: 'You can only access your own bookings',
                errors: [],
            });
        }

        return { ...mapNestBookingDetails(row), invoice_url: row.invoice_url };
    }
}