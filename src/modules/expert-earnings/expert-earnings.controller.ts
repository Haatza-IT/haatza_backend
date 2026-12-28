import { Controller, Get, Query, ValidationPipe } from '@nestjs/common';
import { GetExpertEarningsDto } from './get-expert-earnings.dto';
import { ExpertEarningsService } from './expert-earnings.service';

@Controller('expert-earnings')
export class ExpertEarningsController {
    constructor(private readonly expertEarningsService: ExpertEarningsService) { }

    @Get()
    getExpertEarnings(
        @Query(new ValidationPipe({ transform: true, whitelist: true }))
        query: GetExpertEarningsDto,
    ) {
        return this.expertEarningsService.getExpertEarnings(query);
    }
}