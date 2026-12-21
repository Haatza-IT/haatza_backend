import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { UserNestBookingReviewController } from './user-nest-booking-review.controller';
import { UserNestBookingReviewService } from './user-nest-booking-review.service';

@Module({
    imports: [PrismaModule],
    controllers: [UserNestBookingReviewController],
    providers: [UserNestBookingReviewService],
})
export class UserNestBookingReviewModule { }