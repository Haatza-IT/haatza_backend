import { Module } from '@nestjs/common';
import { RazorpayModule } from '../razorpay/razorpay.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TipsController } from './tips.controller';
import { TipsService } from './tips.service';

// PrismaModule and AuthModule are @Global().
@Module({
  imports: [RazorpayModule, NotificationsModule],
  controllers: [TipsController],
  providers: [TipsService],
  exports: [TipsService],
})
export class TipsModule {}
