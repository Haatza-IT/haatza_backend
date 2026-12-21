import { Module } from '@nestjs/common';
import { ExpertJobListController } from './expert-joblist.controller';
import { ExpertJobListService } from './expert-joblist.service';

@Module({
    controllers: [ExpertJobListController],
    providers: [ExpertJobListService],
})
export class ExpertJobListModule { }