import {
    Body, Controller, HttpCode, NotFoundException, Param, ParseUUIDPipe,
    Post, Req, UseGuards, ValidationPipe,
} from '@nestjs/common';
// CHECK: use the same import as your start travel controller
import { ExpertAuthGuard } from '../../common/guards/expert-auth.guard';
import { ExpertLocationService } from './expert-location.service';
import { SendLocationDto } from './dto/send-location.dto';

@Controller('bookings')
@UseGuards(ExpertAuthGuard)
export class ExpertLocationController {
    constructor(private readonly service: ExpertLocationService) { }

    @Post(':id/location')
    @HttpCode(200)
    sendLocation(
        @Param('id', new ParseUUIDPipe({
            exceptionFactory: () => new NotFoundException('Booking not found'),
        }))
        bookingId: string,
        @Body(new ValidationPipe({ transform: true, whitelist: true, errorHttpStatusCode: 422 }))
        dto: SendLocationDto,
        @Req() req: any,
    ) {
        // CHECK: read the expert id the same way your start travel controller does
        const expertId = req.expert?.expertId;
        return this.service.saveLocation(bookingId, expertId, dto.points);
    }
}