import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { NestBookingService } from './nest-booking.service';
import {
  nestAvailabilityQuerySchema,
  type NestAvailabilityQuery,
} from './nest-booking.schema';

@Controller('nest-booking')
export class NestBookingController {
  constructor(
    @Inject(NestBookingService) private readonly service: NestBookingService,
  ) {}

  /**
   * GET /nest-booking/availability?user_id=..&society_id=..[&date=YYYY-MM-DD&duration=60]
   */
  @Get('availability')
  async getAvailability(
    @Query(new ZodValidationPipe(nestAvailabilityQuerySchema))
    query: NestAvailabilityQuery,
  ) {
    const data = await this.service.getAvailability(query);
    return { success: true, data };
  }
}