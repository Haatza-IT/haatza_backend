import { Controller, Get, Query } from '@nestjs/common';
import { ExpertReviewService } from './expert-review.service';
import { GetExpertReviewDto } from './dto/get-expert-review.dto';

@Controller('expert-review')
export class ExpertReviewController {
    constructor(private readonly service: ExpertReviewService) { }

    @Get()
    getExpertReview(@Query() query: GetExpertReviewDto) {
        return this.service.getExpertReview(query.expertId);
    }
}