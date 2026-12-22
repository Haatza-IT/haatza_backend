import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import type { ClientAuditContext } from '../../auth/auth.types';
import { VerifyHaatzaSellerService } from './verifyhaatzaseller.service';
import {
  verifyHaatzaSellerOtpSchema,
  type VerifyHaatzaSellerOtpDto,
} from './verifyhaatzaseller.schema';
import type { VerifyHaatzaSellerOtpResponse } from './verifyhaatzaseller.types';

@Controller()
export class VerifyHaatzaSellerController {
  constructor(
    @Inject(VerifyHaatzaSellerService)
    private readonly service: VerifyHaatzaSellerService,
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
   * POST /verifyhaatzasellerrotp
   * Verifies a Haatza seller OTP against otp_storage and returns exactly 34 seller fields.
   * Issues access token headers and refreshToken HttpOnly cookie via AuthService.
   */
  @Post('verifyhaatzasellerrotp')
  @HttpCode(HttpStatus.OK)
  async verifySellerOtp(
    @Body(new ZodValidationPipe(verifyHaatzaSellerOtpSchema))
    dto: VerifyHaatzaSellerOtpDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<VerifyHaatzaSellerOtpResponse> {
    const auditContext = this.extractAuditContext(req);
    return this.service.verifySellerOtp(dto, auditContext, res);
  }
}
