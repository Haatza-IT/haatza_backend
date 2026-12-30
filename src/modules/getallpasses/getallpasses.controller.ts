import {
    BadRequestException,
    Body,
    Controller,
    Get,
    Patch,
    Post,
    Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
    createNestPassSchema,
    listNestPassSchema,
    passIdSchema,
    updateNestPassSchema,
} from './getallpasses.schema';
import { GetAllPassesService } from './getallpasses.service';

function validate<T extends z.ZodTypeAny>(
    schema: T,
    value: unknown,
    label = 'value',
): z.infer<T> {
    const result = schema.safeParse(value);
    if (!result.success) {
        throw new BadRequestException(
            result.error.issues.map((i) => `${i.path.join('.') || label}: ${i.message}`),
        );
    }
    return result.data;
}

@Controller()
export class GetAllPassesController {
    constructor(private readonly service: GetAllPassesService) { }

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

    @Post('createnestpass')
    create(@Body() body: unknown) {
        return this.service.create(validate(createNestPassSchema, body, 'body'));
    }
}