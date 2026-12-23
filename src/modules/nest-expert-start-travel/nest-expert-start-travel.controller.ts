import { Body, Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ExpertAuthGuard } from '../../common/guards/expert-auth.guard';
import { NestExpertStartTravelService } from './nest-expert-start-travel.service';
import type { AuthenticatedExpert } from './nest-expert-start-travel.types';

@Controller('bookings')
export class NestExpertStartTravelController {
    constructor(private readonly service: NestExpertStartTravelService) { }

    @Post(':id/start-travel')
    @HttpCode(200)
    @UseGuards(ExpertAuthGuard)
    startTravel(
        @Param('id') bookingId: string,
        @Body() body: Record<string, unknown>,
        @Req() req: { expert: AuthenticatedExpert },
    ) {
        return this.service.startTravel(bookingId, body, req.expert);
    }
}