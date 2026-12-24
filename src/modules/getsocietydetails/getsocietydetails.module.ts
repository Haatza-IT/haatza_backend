import { Module } from '@nestjs/common';
import { GetSocietyDetailsController } from './getsocietydetails.controller';
import { GetSocietyDetailsService } from './getsocietydetails.service';

@Module({
    controllers: [GetSocietyDetailsController],
    providers: [GetSocietyDetailsService],
    exports: [GetSocietyDetailsService],
})
export class GetSocietyDetailsModule { }