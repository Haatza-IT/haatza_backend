import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getSocietiesQuerySchema, type GetSocietiesQuery } from './getsocieties.schema';
import { GetSocietiesService } from './getsocieties.service';
import type { GetSocietiesResponse } from './getsocieties.types';

@Controller('api/societies')
export class GetSocietiesController {
    constructor(
        @Inject(GetSocietiesService) private readonly getSocietiesService: GetSocietiesService,
    ) { }

    @Get()
    getSocieties(
        @Query(new ZodValidationPipe(getSocietiesQuerySchema)) query: GetSocietiesQuery,
    ): Promise<GetSocietiesResponse> {
        return this.getSocietiesService.getSocieties(query);
    }
}