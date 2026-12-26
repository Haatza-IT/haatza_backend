import { Body, Controller, Get, Param, Post, UsePipes, ValidationPipe } from '@nestjs/common';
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

    @Get(':expertId')
    findByExpert(@Param('expertId') expertId: string) {
        return this.service.findByExpert(expertId);
    }
}