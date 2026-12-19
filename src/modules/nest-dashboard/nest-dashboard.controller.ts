import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { NestDashboardService } from './nest-dashboard.service';
import { nestDashboardQuerySchema, NestDashboardQuery } from './nest-dashboard.schema';

@Controller()
export class NestDashboardController {
  constructor(@Inject(NestDashboardService) private readonly service: NestDashboardService) { }

  @Get('nestdashboard')
  get(@Query(new ZodValidationPipe(nestDashboardQuerySchema)) query: NestDashboardQuery) {
    return this.service.get(query.userId, query.latitude, query.longitude);
  }
}