import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { ExpertJobListService } from './expert-joblist.service';
import {
    expertJobListQuerySchema,
    expertCompletedJobListQuerySchema,
    ExpertJobListQuery,
    ExpertCompletedJobListQuery,
} from './expert-joblist.schema';

@Controller()
export class ExpertJobListController {
    constructor(@Inject(ExpertJobListService) private readonly service: ExpertJobListService) { }

    @Get('expertjoblist')
    get(@Query(new ZodValidationPipe(expertJobListQuerySchema)) query: ExpertJobListQuery) {
        return this.service.get(query);
    }

    @Get('expertcompletedjoblist')
    getCompleted(
        @Query(new ZodValidationPipe(expertCompletedJobListQuerySchema)) query: ExpertCompletedJobListQuery,
    ) {
        return this.service.get({ ...query, status: ['completed'] });
    }
}