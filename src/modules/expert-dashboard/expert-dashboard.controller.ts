import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { expertDashboardQuerySchema } from './expert-dashboard.schema';
import type { ExpertDashboardQuery } from './expert-dashboard.schema';
import { ExpertDashboardService } from './expert-dashboard.service';

@Controller('expert-dashboard')
export class ExpertDashboardController {
    constructor(@Inject(ExpertDashboardService) private readonly service: ExpertDashboardService) { }

    @Get()
    get(@Query(new ZodValidationPipe(expertDashboardQuerySchema)) query: ExpertDashboardQuery) {
        return this.service.get(query);
    }
}