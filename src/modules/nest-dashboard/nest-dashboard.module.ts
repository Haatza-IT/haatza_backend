import { Module } from '@nestjs/common';
import { NestDashboardController } from './nest-dashboard.controller';
import { NestDashboardService } from './nest-dashboard.service';

@Module({
  controllers: [NestDashboardController],
  providers: [NestDashboardService],
})
export class NestDashboardModule { }