import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { AdminAuthGuard } from '../../common/guards/admin-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getBookingsFilterSchema, type GetBookingsFilter } from './getbookings.dto';
import { GetBookingsService } from './getbookings.service';

@Controller('getbookings')
@UseGuards(AdminAuthGuard)
export class GetBookingsController {
    constructor(
        @Inject(GetBookingsService) private readonly service: GetBookingsService,
    ) { }

    @Get()
    async getBookings(
        @Query(new ZodValidationPipe(getBookingsFilterSchema)) query: GetBookingsFilter,
    ) {
        const data = await this.service.getBookings(query);
        return { success: true, message: 'Bookings retrieved successfully', data };
    }
}