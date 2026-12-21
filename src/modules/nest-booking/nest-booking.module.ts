import { Module } from '@nestjs/common';
import { RazorpayModule } from '../razorpay/razorpay.module';
import { NestBookingController } from './nest-booking.controller';
import { NestBookingService } from './nest-booking.service';
import { NestBookingPaymentReconcileJob } from './nest-booking-payment-reconcile.job';

// PrismaModule and AuthModule are @Global().
@Module({
  imports: [RazorpayModule],
  controllers: [NestBookingController],
  providers: [NestBookingService, NestBookingPaymentReconcileJob],
  exports: [NestBookingService],
})
export class NestBookingModule { }