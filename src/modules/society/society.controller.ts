import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe'; // adjust path/name
import { SocietyService } from './society.service';
import { checkLocationQuerySchema, CheckLocationQuery } from './society.schema';
import { CheckLocationResponse } from './society.types';

@Controller()
export class SocietyController {
  constructor(@Inject(SocietyService) private readonly societyService: SocietyService) {}

  @Get('checklocationavailable')
  checkLocationAvailable(
    @Query(new ZodValidationPipe(checkLocationQuerySchema)) query: CheckLocationQuery,
  ): Promise<CheckLocationResponse> {
    return this.societyService.checkLocationAvailable(query.latitude, query.longitude);
  }
}