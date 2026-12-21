import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { ExpertJobListDetailsService } from './expertjoblistdetails.service';
import { expertJobListDetailsQuerySchema, ExpertJobListDetailsQuery } from './expertjoblistdetails.schema';

@Controller()
export class ExpertJobListDetailsController {
    constructor(@Inject(ExpertJobListDetailsService) private readonly service: ExpertJobListDetailsService) { }

    @Get('expertjoblistdetails')
    get(@Query(new ZodValidationPipe(expertJobListDetailsQuerySchema)) query: ExpertJobListDetailsQuery) {
        return this.service.get(query.tableId);
    }
}