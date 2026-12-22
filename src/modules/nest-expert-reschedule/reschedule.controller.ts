import { Body, Controller, HttpCode, Post, UsePipes, ValidationPipe } from "@nestjs/common";
import { RescheduleDto } from "./reschedule.dto";
import { RescheduleService } from "./reschedule.service";

@Controller("reschedule") // add your auth guard here
export class RescheduleController {
    constructor(private readonly service: RescheduleService) { }

    @Post()
    @HttpCode(200)
    @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
    async reschedule(@Body() dto: RescheduleDto) {
        const data = await this.service.reschedule({
            bookingId: dto.booking_id,
            expertId: dto.expert_id,
            societyId: BigInt(dto.society_id),
            locality: dto.locality,
            start: new Date(dto.reschedule_at),
        });
        return { success: true, data };
    }
}