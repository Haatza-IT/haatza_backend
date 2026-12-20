import { Module } from '@nestjs/common';
import { ExpertReviewController } from './expert-review.controller';
import { ExpertReviewService } from './expert-review.service';

@Module({
    controllers: [ExpertReviewController],
    providers: [ExpertReviewService],
})
export class ExpertReviewModule { }