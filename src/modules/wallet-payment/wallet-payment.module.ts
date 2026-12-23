import { Module } from '@nestjs/common';
import { RazorpayModule } from '../razorpay/razorpay.module';
import { WalletPaymentController } from './wallet-payment.controller';
import { WalletPaymentService } from './wallet-payment.service';

// PrismaModule is @Global().
@Module({
  imports: [RazorpayModule],
  controllers: [WalletPaymentController],
  providers: [WalletPaymentService],
  exports: [WalletPaymentService],
})
export class WalletPaymentModule {}
