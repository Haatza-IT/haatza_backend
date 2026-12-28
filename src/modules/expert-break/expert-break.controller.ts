import {
    Body, Controller, HttpCode, HttpStatus, Post, UsePipes, ValidationPipe,
} from '@nestjs/common';
import { EndBreakDto, StartBreakDto } from './expert-break.dto';
import { ExpertBreakService } from './expert-break.service';

@Controller('expert-break')
@UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
export class ExpertBreakController {
    constructor(private readonly expertBreakService: ExpertBreakService) { }

    @Post('start-break')
    @HttpCode(HttpStatus.OK)
    startBreak(@Body() dto: StartBreakDto) {
        return this.expertBreakService.startBreak(dto);
    }

    @Post('end-break')
    @HttpCode(HttpStatus.OK)
    endBreak(@Body() dto: EndBreakDto) {
        return this.expertBreakService.endBreak(dto);
    }
}