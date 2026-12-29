import { Controller, Get, Query } from '@nestjs/common';
// Check this path against your project
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
    getAllPassUsageDetailsSchema,
    getAllPassUsagesSchema,
    type GetAllPassUsageDetailsDto,
    type GetAllPassUsagesDto,
} from './getallpassusage.dto';
import { GetAllPassUsageService } from './getallpassusage.service';

@Controller()
export class GetAllPassUsageController {
    constructor(private readonly service: GetAllPassUsageService) { }

    @Get('getallpassusages')
    getAllPassUsages(
        @Query(new ZodValidationPipe(getAllPassUsagesSchema)) query: GetAllPassUsagesDto,
    ) {
        return this.service.getAllPassUsages(query);
    }

    @Get('getallpassusagedetails')
    getAllPassUsageDetails(
        @Query(new ZodValidationPipe(getAllPassUsageDetailsSchema)) query: GetAllPassUsageDetailsDto,
    ) {
        return this.service.getAllPassUsageDetails(query.bookingId);
    }
}