import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
} from '@nestjs/common';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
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

  /**
   * POST /verifyhaatzasellerrotp
   * Verifies a Haatza seller OTP against otp_storage and returns exactly 34 seller fields.
   */
  @Post('verifyhaatzasellerrotp')
  @HttpCode(HttpStatus.OK)
  async verifySellerOtp(
    @Body(new ZodValidationPipe(verifyHaatzaSellerOtpSchema))
    dto: VerifyHaatzaSellerOtpDto,
  ): Promise<VerifyHaatzaSellerOtpResponse> {
    return this.service.verifySellerOtp(dto);
  }
}
