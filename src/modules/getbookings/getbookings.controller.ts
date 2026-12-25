import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getBookingsFilterSchema, type GetBookingsFilter } from './getbookings.dto';
import { GetBookingsService } from './getbookings.service';

@Controller('getbookings')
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