import { Body, Controller, Inject, Param, Patch } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { statusSchema } from '../societycommon/societywrite.schema';
import { SocietyWriteService } from '../societycommon/societywrite.service';

@Controller('api/societies')
export class UpdateSocietyStatusController {
    constructor(@Inject(SocietyWriteService) private readonly service: SocietyWriteService) { }

    @Patch(':societyId/status')
    handle(
        @Param('societyId') societyId: string,
        @Body(new ZodValidationPipe(statusSchema)) body: { is_active: boolean; updated_by: string },
    ) {
        return this.service.setSwitch(societyId, { isActive: body.is_active }, body.updated_by);
    }
}