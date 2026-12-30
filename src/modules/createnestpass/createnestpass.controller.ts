import { BadRequestException, Body, Controller, Post } from '@nestjs/common';
import { createNestPassSchema } from './createnestpass.schema';
import { CreateNestPassService } from './createnestpass.service';

@Controller()
export class CreateNestPassController {
    constructor(private readonly service: CreateNestPassService) { }

    @Post('createnestpass')
    create(@Body() body: unknown) {
        const result = createNestPassSchema.safeParse(body);
        if (!result.success) {
            throw new BadRequestException(
                result.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`),
            );
        }
        return this.service.create(result.data);
    }
}