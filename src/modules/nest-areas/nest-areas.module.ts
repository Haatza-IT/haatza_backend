import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { NestAreasController } from './nest-areas.controller';
import { NestAreasService } from './nest-areas.service';

@Module({
  imports: [PrismaModule],
  controllers: [NestAreasController],
  providers: [NestAreasService],
  exports: [NestAreasService],
})
export class NestAreasModule {}
