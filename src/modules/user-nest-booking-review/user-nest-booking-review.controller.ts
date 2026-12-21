import { Body, Controller, Post, ValidationPipe } from '@nestjs/common';
import { CreateUserNestBookingReviewDto } from './dto/create-user-nest-booking-review.dto';
import { UserNestBookingReviewService } from './user-nest-booking-review.service';

@Controller('user-nest-booking-review')
export class UserNestBookingReviewController {
    constructor(private readonly service: UserNestBookingReviewService) { }

    @Post()
    async create(
        @Body(new ValidationPipe({ whitelist: true, transform: true }))
        dto: CreateUserNestBookingReviewDto,
    ) {
        const data = await this.service.create(dto);
        return { success: true, message: 'Review submitted successfully', data };
    }
}