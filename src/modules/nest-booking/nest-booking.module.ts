import { Module } from '@nestjs/common';
import { RazorpayModule } from '../razorpay/razorpay.module';
import { NestBookingController } from './nest-booking.controller';
import { NestBookingService } from './nest-booking.service';

// PrismaModule and AuthModule are @Global().
@Module({
  imports: [RazorpayModule],
  controllers: [NestBookingController],
  providers: [NestBookingService],
  exports: [NestBookingService],
})
export class NestBookingModule { }