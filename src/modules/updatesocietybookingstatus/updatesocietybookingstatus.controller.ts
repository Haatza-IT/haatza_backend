import { Body, Controller, Inject, Param, Patch } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { bookingStatusSchema } from '../societycommon/societywrite.schema';
import { SocietyWriteService } from '../societycommon/societywrite.service';

@Controller('api/societies')
export class UpdateSocietyBookingStatusController {
    constructor(@Inject(SocietyWriteService) private readonly service: SocietyWriteService) { }

    @Patch(':societyId/booking-status')
    handle(
        @Param('societyId') societyId: string,
        @Body(new ZodValidationPipe(bookingStatusSchema))
        body: { accept_booking: boolean; updated_by: string },
    ) {
        return this.service.setSwitch(societyId, { acceptBooking: body.accept_booking }, body.updated_by);
    }
}