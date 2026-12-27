import { Module } from '@nestjs/common';
import { RazorpayModule } from '../razorpay/razorpay.module';
import { GetAvailableExpertsModule } from '../getavailableexperts/getavailableexperts.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ExtendBookingController } from './extend-booking.controller';
import { ExtendBookingService } from './extend-booking.service';

// PrismaModule and AuthModule are @Global().
@Module({
  imports: [RazorpayModule, GetAvailableExpertsModule, NotificationsModule],
  controllers: [ExtendBookingController],
  providers: [ExtendBookingService],
  exports: [ExtendBookingService],
})
export class ExtendBookingModule { }
