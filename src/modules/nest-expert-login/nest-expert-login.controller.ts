import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { ClientAuditContext } from '../auth/auth.types';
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

  private extractAuditContext(req: Request): ClientAuditContext {
    const forwarded = req.headers['x-forwarded-for'];
    const ip =
      (typeof forwarded === 'string'
        ? forwarded.split(',')[0].trim()
        : Array.isArray(forwarded)
          ? forwarded[0]
          : req.ip) || 'unknown';
    const userAgent = (req.headers['user-agent'] as string) || 'unknown';
    const location =
      (req.headers['x-client-location'] as string) ||
      (req.headers['cf-ipcountry'] as string) ||
      (req.headers['x-app-location'] as string) ||
      undefined;
    return { ip, userAgent, location };
  }

  /**
   * POST /expert_login_email
   * Authenticates a NEST expert using email and password.
   * Issues access token headers and refreshToken HttpOnly cookie via AuthService.
   */
  @Post('expert_login_email')
  @HttpCode(HttpStatus.OK)
  async expertLoginEmail(
    @Body(new ZodValidationPipe(expertLoginEmailSchema))
    dto: ExpertLoginEmailDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ExpertLoginResponse> {
    const auditContext = this.extractAuditContext(req);
    return this.nestExpertLoginService.expertLoginEmail(dto, auditContext, res);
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
   * Issues access token headers and refreshToken HttpOnly cookie via AuthService.
   */
  @Post(['expert_verify_otp', 'expertverifyotp'])
  @HttpCode(HttpStatus.OK)
  async expertVerifyOtp(
    @Body(new ZodValidationPipe(expertVerifyOtpSchema))
    dto: ExpertVerifyOtpDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ExpertVerifyOtpResponse> {
    const auditContext = this.extractAuditContext(req);
    return this.nestExpertLoginService.expertVerifyOtp(dto, auditContext, res);
  }
}
