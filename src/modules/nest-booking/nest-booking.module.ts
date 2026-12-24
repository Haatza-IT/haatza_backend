import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { RazorpayModule } from '../razorpay/razorpay.module';
import { NestBookingController } from './nest-booking.controller';
import { NestBookingService } from './nest-booking.service';
import { NestBookingPaymentReconcileJob } from './nest-booking-payment-reconcile.job';

// PrismaModule and AuthModule are @Global().
@Module({
  imports: [RazorpayModule, NotificationsModule],
  controllers: [NestBookingController],
  providers: [NestBookingService, NestBookingPaymentReconcileJob],
  exports: [NestBookingService],
})
export class NestBookingModule { }