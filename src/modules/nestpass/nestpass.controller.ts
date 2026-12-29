import {
    BadRequestException,
    Body,
    Controller,
    Get,
    Patch,
    Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
    listNestPassSchema,
    passIdSchema,
    updateNestPassSchema,
} from './nestpass.schema';
import { NestPassService } from './nestpass.service';

function validate<T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
    const result = schema.safeParse(value);
    if (!result.success) {
        throw new BadRequestException(
            result.error.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`),
        );
    }
    return result.data;
}

@Controller()
export class NestPassController {
    constructor(private readonly service: NestPassService) { }

    @Get('getnestpass')
    findAll(@Query() query: unknown) {
        return this.service.findAll(validate(listNestPassSchema, query));
    }

    @Get('getnestpassdetails')
    findOne(@Query('passId') passId: unknown) {
        return this.service.findOne(validate(passIdSchema, passId));
    }

    @Patch('editnestpass')
    update(
        @Query('passId') passId: unknown,
        @Body() body: unknown,
    ) {
        return this.service.update(
            validate(passIdSchema, passId),
            validate(updateNestPassSchema, body),
        );
    }
}