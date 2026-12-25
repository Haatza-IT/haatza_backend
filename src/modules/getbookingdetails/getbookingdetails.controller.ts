import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getBookingDetailsSchema, type GetBookingDetailsQuery } from './getbookingdetails.dto';
import { GetBookingDetailsService } from './getbookingdetails.service';

@Controller('getbookingdetails')
export class GetBookingDetailsController {
    constructor(
        @Inject(GetBookingDetailsService) private readonly service: GetBookingDetailsService,
    ) { }

    @Get()
    async getDetails(
        @Query(new ZodValidationPipe(getBookingDetailsSchema)) query: GetBookingDetailsQuery,
    ) {
        const data = await this.service.getDetails(query.bookingId);
        return { success: true, message: 'Booking details retrieved successfully', data };
    }
}