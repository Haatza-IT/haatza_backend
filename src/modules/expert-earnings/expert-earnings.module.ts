import { Module } from '@nestjs/common';
import { ExpertEarningsController } from './expert-earnings.controller';
import { ExpertEarningsService } from './expert-earnings.service';

@Module({
    controllers: [ExpertEarningsController],
    providers: [ExpertEarningsService],
})
export class ExpertEarningsModule { }