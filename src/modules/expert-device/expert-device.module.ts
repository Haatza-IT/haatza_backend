import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { ExpertDeviceController } from './expert-device.controller';
import { ExpertDeviceService } from './expert-device.service';

@Module({
    imports: [PrismaModule],
    controllers: [ExpertDeviceController],
    providers: [ExpertDeviceService],
})
export class ExpertDeviceModule { }