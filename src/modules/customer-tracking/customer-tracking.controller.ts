import { Controller, Get, Param, Req, UseGuards } from '@nestjs/common';
import { MemberAuthGuard } from '../../common/guards/member-auth.guard';
import { CustomerTrackingService } from './customer-tracking.service';

@Controller('bookings')
export class CustomerTrackingController {
    constructor(private readonly service: CustomerTrackingService) { }

    @Get(':id/tracking')
    @UseGuards(MemberAuthGuard)
    getTracking(@Param('id') id: string, @Req() req: { memberUserId: string }) {
        return this.service.getTracking(id, req.memberUserId);
    }
}