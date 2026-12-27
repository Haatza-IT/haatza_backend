import { Module } from '@nestjs/common';
import { ExpertDashboardController } from './expert-dashboard.controller';
import { ExpertDashboardService } from './expert-dashboard.service';

@Module({
    controllers: [ExpertDashboardController],
    providers: [ExpertDashboardService],
})
export class ExpertDashboardModule { }