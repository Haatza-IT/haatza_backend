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
import { SellerLoginService } from './sellerlogin.service';
import {
  sellerLoginEmailSchema,
  type SellerLoginEmailDto,
} from './sellerlogin.schema';
import type { SellerLoginEmailResponse } from './sellerlogin.types';

@Controller()
export class SellerLoginController {
  constructor(
    @Inject(SellerLoginService)
    private readonly service: SellerLoginService,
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
   * POST /sellerlogin_email
   * Authenticates a Haatza seller using email and password.
   * Issues access token headers and refreshToken HttpOnly cookie via AuthService.
   */
  @Post('sellerlogin_email')
  @HttpCode(HttpStatus.OK)
  async loginWithEmail(
    @Body(new ZodValidationPipe(sellerLoginEmailSchema))
    dto: SellerLoginEmailDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SellerLoginEmailResponse> {
    const auditContext = this.extractAuditContext(req);
    return this.service.loginWithEmail(dto, auditContext, res);
  }
}
