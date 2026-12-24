import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { CustomerTrackingController } from './customer-tracking.controller';
import { CustomerTrackingService } from './customer-tracking.service';

@Module({
    imports: [PrismaModule],
    controllers: [CustomerTrackingController],
    providers: [CustomerTrackingService],
})
export class CustomerTrackingModule { }