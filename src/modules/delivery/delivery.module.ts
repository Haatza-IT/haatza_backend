import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { DeliveryService } from './delivery.service';

@Module({
  imports: [PrismaModule],
  providers: [DeliveryService],
  exports: [DeliveryService],
})
export class DeliveryModule {}
