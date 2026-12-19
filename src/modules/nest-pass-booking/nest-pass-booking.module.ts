import { Module } from '@nestjs/common';
import { RazorpayModule } from '../razorpay/razorpay.module';
import { NestPassBookingController } from './nest-pass-booking.controller';
import { NestPassBookingService } from './nest-pass-booking.service';

// PrismaModule and AuthModule are @Global().
@Module({
  imports: [RazorpayModule],
  controllers: [NestPassBookingController],
  providers: [NestPassBookingService],
  exports: [NestPassBookingService],
})
export class NestPassBookingModule {}
