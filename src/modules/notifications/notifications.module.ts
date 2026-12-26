import { Module } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { NotificationRemindersJob } from './notification-reminders.job';

@Module({
  providers: [NotificationsService, NotificationRemindersJob],
  exports: [NotificationsService],
})
export class NotificationsModule {}
