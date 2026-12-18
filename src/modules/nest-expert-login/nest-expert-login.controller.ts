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
  expertVerifyOtpSchema,
  type CheckExpertStatusQueryDto,
  type ExpertLoginEmailDto,
  type ExpertVerifyOtpDto,
} from './nest-expert-login.schema';
import type {
  CheckExpertStatusResponse,
  ExpertLoginResponse,
  ExpertVerifyOtpResponse,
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

  /**
   * POST /expert_verify_otp (also accepts /expertverifyotp)
   * Verifies a NEST expert's OTP against otp_storage and validates expert details in user_masters.
   */
  @Post(['expert_verify_otp', 'expertverifyotp'])
  @HttpCode(HttpStatus.OK)
  async expertVerifyOtp(
    @Body(new ZodValidationPipe(expertVerifyOtpSchema))
    dto: ExpertVerifyOtpDto,
  ): Promise<ExpertVerifyOtpResponse> {
    return this.nestExpertLoginService.expertVerifyOtp(dto);
  }
}
