import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { ExpertLocationModule } from '../expert-location/expert-location.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ArrivedController } from './arrived.controller';
import { ArrivedService } from './arrived.service';

@Module({
    imports: [PrismaModule, ExpertLocationModule, NotificationsModule],
    controllers: [ArrivedController],
    providers: [ArrivedService],
})
export class ArrivedModule { }