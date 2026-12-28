import { Body, Controller, Get, Post, Query, UsePipes, ValidationPipe } from '@nestjs/common';
import { CreateExpertLeaveRequestDto, GetExpertLeaveRequestDto } from './expertleave-request.dto';
import { ExpertLeaveRequestService } from './expertleave-request.service';

@Controller('expertleave-request')
@UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
export class ExpertLeaveRequestController {
    constructor(private readonly service: ExpertLeaveRequestService) { }

    @Post()
    create(@Body() dto: CreateExpertLeaveRequestDto) {
        return this.service.create(dto);
    }

    @Get()
    findByExpert(@Query() query: GetExpertLeaveRequestDto) {
        return this.service.findByExpert(query.expert_id);
    }
}