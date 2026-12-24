import { Body, Controller, Inject, Post } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { createSocietySchema, type CreateSocietyInput } from './createsociety.schema';
import { CreateSocietyService } from './createsociety.service';

@Controller('createsociety')
export class CreateSocietyController {
    constructor(@Inject(CreateSocietyService) private readonly service: CreateSocietyService) { }

    @Post()
    createSociety(@Body(new ZodValidationPipe(createSocietySchema)) body: CreateSocietyInput) {
        return this.service.createSociety(body);
    }
}