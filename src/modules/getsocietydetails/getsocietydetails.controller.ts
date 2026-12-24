import { Controller, Get, Inject, Param } from '@nestjs/common';
import { GetSocietyDetailsService } from './getsocietydetails.service';

@Controller('getsocietydetails')
export class GetSocietyDetailsController {
    constructor(
        @Inject(GetSocietyDetailsService) private readonly service: GetSocietyDetailsService,
    ) { }

    @Get(':societyId')
    getSocietyDetails(@Param('societyId') societyId: string) {
        return this.service.getSocietyDetails(societyId);
    }
}