import { Module } from '@nestjs/common';
import { ExpertJobListDetailsController } from './expertjoblistdetails.controller';
import { ExpertJobListDetailsService } from './expertjoblistdetails.service';

@Module({
    controllers: [ExpertJobListDetailsController],
    providers: [ExpertJobListDetailsService],
})
export class ExpertJobListDetailsModule { }