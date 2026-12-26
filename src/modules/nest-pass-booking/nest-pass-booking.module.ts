import { Module } from '@nestjs/common';
import { RazorpayModule } from '../razorpay/razorpay.module';
import { NestPassBookingController } from './nest-pass-booking.controller';
import { NestPassBookingService } from './nest-pass-booking.service';
import { NestPassBookingWalletExpiryJob } from './nest-pass-booking-wallet-expiry.job';

// PrismaModule and AuthModule are @Global().
@Module({
  imports: [RazorpayModule],
  controllers: [NestPassBookingController],
  providers: [NestPassBookingService, NestPassBookingWalletExpiryJob],
  exports: [NestPassBookingService],
})
export class NestPassBookingModule {}
