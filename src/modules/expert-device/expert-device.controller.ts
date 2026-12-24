import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ExpertAuthGuard } from '../../common/guards/expert-auth.guard';
import { ExpertDeviceService, type Expert } from './expert-device.service';

@Controller('expert')
@UseGuards(ExpertAuthGuard)
export class ExpertDeviceController {
    constructor(private readonly service: ExpertDeviceService) { }

    @Post('devices')
    @HttpCode(200)
    saveToken(@Body() body: Record<string, unknown>, @Req() req: { expert: Expert }) {
        return this.service.saveToken(body, req.expert);
    }

    @Get('active-booking')
    getActiveBooking(@Req() req: { expert: Expert }) {
        return this.service.getActiveBooking(req.expert);
    }
}