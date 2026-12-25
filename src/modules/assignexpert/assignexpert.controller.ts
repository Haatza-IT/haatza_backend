import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { assignExpertSchema, type AssignExpertDto } from './assignexpert.dto';
import { AssignExpertService } from './assignexpert.service';

@Controller('assignexpert')
export class AssignExpertController {
  constructor(@Inject(AssignExpertService) private readonly service: AssignExpertService) {}

  @Post()
  @HttpCode(200)
  async assign(@Body(new ZodValidationPipe(assignExpertSchema)) body: AssignExpertDto) {
    const data = await this.service.assign(body);
    return { success: true, message: 'Expert assigned successfully', data };
  }
}