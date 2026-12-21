import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { UserPassBookingListService } from './userpassbookinglist.service';
import { userPassBookingListQuerySchema, UserPassBookingListQuery } from './userpassbookinglist.schema';

@Controller()
export class UserPassBookingListController {
    constructor(@Inject(UserPassBookingListService) private readonly service: UserPassBookingListService) { }

    @Get('userpassbookinglist')
    get(@Query(new ZodValidationPipe(userPassBookingListQuerySchema)) query: UserPassBookingListQuery) {
        return this.service.get(query);
    }
}