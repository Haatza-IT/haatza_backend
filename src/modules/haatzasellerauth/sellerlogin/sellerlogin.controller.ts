import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
} from '@nestjs/common';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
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

  /**
   * POST /sellerlogin_email
   * Authenticates a Haatza seller using email and password.
   */
  @Post('sellerlogin_email')
  @HttpCode(HttpStatus.OK)
  async loginWithEmail(
    @Body(new ZodValidationPipe(sellerLoginEmailSchema))
    dto: SellerLoginEmailDto,
  ): Promise<SellerLoginEmailResponse> {
    return this.service.loginWithEmail(dto);
  }
}
