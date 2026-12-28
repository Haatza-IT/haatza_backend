import { BadRequestException, Body, Controller, Get, Post, Query, UsePipes, ValidationPipe } from '@nestjs/common';
import { ExpertDutySwapService } from './expert-duty-swap.service';
import { CreateExpertDutySwapDto } from './create-expert-duty-swap.dto';

@Controller('expert-duty-swap')
export class ExpertDutySwapController {
    constructor(private readonly service: ExpertDutySwapService) { }

    @Post()
    @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
    create(@Body() dto: CreateExpertDutySwapDto) {
        return this.service.create(dto);
    }

    @Get()
    findByExpert(@Query('expert_id') expertId: string) {
        if (!expertId) throw new BadRequestException('expert_id is required');
        return this.service.findByExpert(expertId);
    }

    // New API
    @Get('locations')
    getExpertLocations(@Query('expert_id') expertId: string) {
        if (!expertId) throw new BadRequestException('expert_id is required');
        return this.service.getExpertLocations(expertId);
    }
}