import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { UserPassBookingDetailsService } from './userpassbookingdetails.service';
import { userPassBookingDetailsQuerySchema, UserPassBookingDetailsQuery } from './userpassbookingdetails.schema';

@Controller()
export class UserPassBookingDetailsController {
    constructor(@Inject(UserPassBookingDetailsService) private readonly service: UserPassBookingDetailsService) { }

    @Get('userpassbookingdetails')
    get(@Query(new ZodValidationPipe(userPassBookingDetailsQuerySchema)) query: UserPassBookingDetailsQuery) {
        return this.service.get(query.tableId);
    }
}