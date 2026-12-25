import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { cancelBookingSchema, type CancelBookingDto } from './cancelbooking.dto';
import { CancelBookingService } from './cancelbooking.service';

@Controller('cancelbooking')
export class CancelBookingController {
  constructor(@Inject(CancelBookingService) private readonly service: CancelBookingService) {}

  @Post()
  @HttpCode(200)
  async cancel(@Body(new ZodValidationPipe(cancelBookingSchema)) body: CancelBookingDto) {
    const data = await this.service.cancel(body);
    return { success: true, message: 'Booking cancelled successfully', data };
  }
}