import { Module } from '@nestjs/common';
import { GetSocietiesController } from './getsocieties.controller';
import { GetSocietiesService } from './getsocieties.service';

@Module({
    controllers: [GetSocietiesController],
    providers: [GetSocietiesService],
})
export class GetSocietiesModule { }