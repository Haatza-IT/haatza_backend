import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { WidgetMasterController } from './widget-master.controller';
import { WidgetMasterService } from './widget-master.service';

@Module({
  imports: [PrismaModule],
  controllers: [WidgetMasterController],
  providers: [WidgetMasterService],
  exports: [WidgetMasterService],
})
export class WidgetMasterModule {}
