import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ExpertLocationController } from './expert-location.controller';
import { ExpertLocationService } from './expert-location.service';

@Module({
    // CHECK: add anything else your start travel module needs for ExpertAuthGuard
    imports: [PrismaModule, NotificationsModule],
    controllers: [ExpertLocationController],
    providers: [ExpertLocationService],
    exports: [ExpertLocationService],
})
export class ExpertLocationModule { }