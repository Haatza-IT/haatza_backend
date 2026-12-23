import { Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ExpertAuthGuard } from '../../common/guards/expert-auth.guard';
import type { AuthenticatedExpertRequest } from '../../common/guards/expert-auth.guard';
import { bookingIdPipe } from '../../common/utils/booking-status';
import { CompleteService } from './complete.service';

@Controller('bookings')
@UseGuards(ExpertAuthGuard)
export class CompleteController {
    constructor(private readonly service: CompleteService) { }

    @Post(':id/complete')
    @HttpCode(200)
    complete(
        @Param('id', bookingIdPipe) bookingId: string,
        @Req() req: AuthenticatedExpertRequest,
    ) {
        return this.service.complete(bookingId, req.expert!.expertId, req.expert!.userId);
    }
}