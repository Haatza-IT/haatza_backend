import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { CustomerDevicesController } from './customer-devices.controller';

@Module({
    imports: [PrismaModule],
    controllers: [CustomerDevicesController],
})
export class CustomerDevicesModule { }