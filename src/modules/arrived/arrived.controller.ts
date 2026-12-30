import {
    Body, Controller, HttpCode, Param, Post, Req, UseGuards, ValidationPipe,
} from '@nestjs/common';
import { ExpertAuthGuard } from '../../common/guards/expert-auth.guard';
import type { AuthenticatedExpertRequest } from '../../common/guards/expert-auth.guard';
import { bookingIdPipe } from '../../common/utils/booking-status';
import { ArrivedDto } from './arrived.dto';
import { ArrivedService } from './arrived.service';

@Controller('bookings')
@UseGuards(ExpertAuthGuard)
export class ArrivedController {
    constructor(private readonly service: ArrivedService) { }

    @Post(':id/arrived')
    @HttpCode(200)
    arrived(
        @Param('id', bookingIdPipe) bookingId: string,
        @Body(new ValidationPipe({ errorHttpStatusCode: 422 })) dto: ArrivedDto,
        @Req() req: AuthenticatedExpertRequest,
    ) {
        return this.service.arrived(bookingId, req.expert!.expertId, req.expert!.userId, dto);
    }
}