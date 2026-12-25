import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getAvailableExpertsSchema, type GetAvailableExpertsQuery } from './getavailableexperts.dto';
import { GetAvailableExpertsService } from './getavailableexperts.service';

@Controller('getavailableexperts')
export class GetAvailableExpertsController {
  constructor(
    @Inject(GetAvailableExpertsService) private readonly service: GetAvailableExpertsService,
  ) {}

  @Get()
  async getAvailableExperts(
    @Query(new ZodValidationPipe(getAvailableExpertsSchema)) query: GetAvailableExpertsQuery,
  ) {
    const data = await this.service.getAvailableExperts(query.bookingId);
    return { success: true, message: 'Available experts retrieved successfully', data };
  }
}