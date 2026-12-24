import { Body, Controller, Inject, Param, Put } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { updateSocietySchema, type UpdateSocietyInput } from '../societycommon/societywrite.schema';
import { SocietyWriteService } from '../societycommon/societywrite.service';

@Controller('updatesociety')
export class UpdateSocietyController {
    constructor(@Inject(SocietyWriteService) private readonly service: SocietyWriteService) { }

    @Put(':societyId')
    handle(
        @Param('societyId') societyId: string,
        @Body(new ZodValidationPipe(updateSocietySchema)) body: UpdateSocietyInput,
    ) {
        return this.service.update(societyId, body, body.updated_by);
    }
}