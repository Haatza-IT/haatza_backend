import {
    Body, Controller, HttpCode, Param, Post, Req, UseGuards, ValidationPipe,
} from '@nestjs/common';
import { Throttle, seconds } from '@nestjs/throttler';
import { ExpertAuthGuard } from '../../common/guards/expert-auth.guard';
import type { AuthenticatedExpertRequest } from '../../common/guards/expert-auth.guard';
import { bookingIdPipe } from '../../common/utils/booking-status';
import { StartServiceDto } from './start-service.dto';
import { StartServiceService } from './start-service.service';

@Controller('bookings')
@UseGuards(ExpertAuthGuard)
export class StartServiceController {
    constructor(private readonly service: StartServiceService) { }

    @Post(':id/start-service')
    @HttpCode(200)
    @Throttle({ default: { limit: 5, ttl: seconds(60) } })
    startService(
        @Param('id', bookingIdPipe) bookingId: string,
        @Body(new ValidationPipe({ errorHttpStatusCode: 422, whitelist: true }))
        dto: StartServiceDto,
        @Req() req: AuthenticatedExpertRequest,
    ) {
        return this.service.startService(
            bookingId,
            req.expert!.expertId,
            req.expert!.userId,
            dto.otp,
        );
    }
}