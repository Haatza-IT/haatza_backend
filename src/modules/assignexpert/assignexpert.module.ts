import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { GetAvailableExpertsModule } from '../getavailableexperts/getavailableexperts.module';
import { AssignExpertController } from './assignexpert.controller';
import { AssignExpertService } from './assignexpert.service';

@Module({
  imports: [AuthModule, NotificationsModule, GetAvailableExpertsModule],
  controllers: [AssignExpertController],
  providers: [AssignExpertService],
})
export class AssignExpertModule {}