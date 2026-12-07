import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { DarkhousesController } from './darkhouses.controller';
import { DarkhousesService } from './darkhouses.service';

@Module({
  imports: [PrismaModule],
  controllers: [DarkhousesController],
  providers: [DarkhousesService],
  exports: [DarkhousesService],
})
export class DarkhousesModule {}
