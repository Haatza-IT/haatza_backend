import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Query,
} from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { NestExpertLoginService } from './nest-expert-login.service';
import {
  checkExpertStatusQuerySchema,
  expertLoginEmailSchema,
  type CheckExpertStatusQueryDto,
  type ExpertLoginEmailDto,
} from './nest-expert-login.schema';
import type {
  CheckExpertStatusResponse,
  ExpertLoginResponse,
} from './nest-expert-login.types';

@Controller()
export class NestExpertLoginController {
  constructor(
    @Inject(NestExpertLoginService)
    private readonly nestExpertLoginService: NestExpertLoginService,
  ) {}

  /**
   * POST /expert_login_email
   * Authenticates a NEST expert using email and password.
   */
  @Post('expert_login_email')
  @HttpCode(HttpStatus.OK)
  async expertLoginEmail(
    @Body(new ZodValidationPipe(expertLoginEmailSchema))
    dto: ExpertLoginEmailDto,
  ): Promise<ExpertLoginResponse> {
    return this.nestExpertLoginService.expertLoginEmail(dto);
  }

  /**
   * GET /checkexpertstatus
   * Verifies NEST expert eligibility by email or phone_number.
   */
  @Get('checkexpertstatus')
  @HttpCode(HttpStatus.OK)
  async checkExpertStatus(
    @Query(new ZodValidationPipe(checkExpertStatusQuerySchema))
    query: CheckExpertStatusQueryDto,
  ): Promise<CheckExpertStatusResponse> {
    return this.nestExpertLoginService.checkExpertStatus(query);
  }
}
