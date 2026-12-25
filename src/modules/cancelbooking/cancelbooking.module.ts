import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NestBookingModule } from '../nest-booking/nest-booking.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { CancelBookingController } from './cancelbooking.controller';
import { CancelBookingService } from './cancelbooking.service';

@Module({
  imports: [AuthModule, NestBookingModule, NotificationsModule],
  controllers: [CancelBookingController],
  providers: [CancelBookingService],
})
export class CancelBookingModule {}