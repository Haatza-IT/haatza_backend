import { Controller, Get, Inject, Logger, Query } from '@nestjs/common';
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
    private readonly logger = new Logger(ExpertJobListController.name);

    constructor(@Inject(ExpertJobListService) private readonly service: ExpertJobListService) { }

    @Get('expertjoblist')
    get(@Query(new ZodValidationPipe(expertJobListQuerySchema)) query: ExpertJobListQuery) {
        return this.run(query);
    }

    @Get('expertcompletedjoblist')
    getCompleted(
        @Query(new ZodValidationPipe(expertCompletedJobListQuerySchema)) query: ExpertCompletedJobListQuery,
    ) {
        return this.run({ ...query, status: ['completed'] });
    }

    private async run(query: ExpertJobListQuery) {
        try {
            return await this.service.get(query);
        } catch (error) {
            this.logger.error('Expert job list failed', error instanceof Error ? error.stack : String(error));
            throw error;
        }
    }
}