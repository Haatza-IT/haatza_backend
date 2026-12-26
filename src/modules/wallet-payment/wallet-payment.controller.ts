import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { MemberAuthGuard } from '../../common/guards/member-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { WalletPaymentService } from './wallet-payment.service';
import {
  initiateWalletPaymentSchema,
  type InitiateWalletPaymentDto,
} from './dto/initiate-wallet-payment.dto';
import {
  verifyWalletPaymentSchema,
  type VerifyWalletPaymentDto,
} from './dto/verify-wallet-payment.dto';
import type {
  WalletInitiateResponse,
  WalletVerifyResponse,
} from './interfaces/wallet-payment.interface';

@Controller('api/wallet-payment')
@UseGuards(MemberAuthGuard)
export class WalletPaymentController {
  constructor(
    @Inject(WalletPaymentService)
    private readonly walletPaymentService: WalletPaymentService,
  ) {}

  /**
   * POST /api/wallet-payment/initiate_wallet_payment
   * - type = 'credit': creates a Razorpay order & saves transaction as credit/initiated (no balance update).
   * - type = 'debit': atomically deducts wallet balance & saves transaction as debit/paid (no Razorpay).
   */
  @Post('initiate_wallet_payment')
  async initiateWalletPayment(
    @Body(new ZodValidationPipe(initiateWalletPaymentSchema))
    dto: InitiateWalletPaymentDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<WalletInitiateResponse> {
    const result = await this.walletPaymentService.initiateWalletPayment(dto);
    res.status(result.httpStatus);
    return result.body;
  }

  /**
   * POST /api/wallet-payment/verify_wallet_payment
   * Verifies a captured Razorpay payment for a credit transaction and atomically updates wallet balance.
   */
  @Post('verify_wallet_payment')
  @HttpCode(HttpStatus.OK)
  async verifyWalletPayment(
    @Body(new ZodValidationPipe(verifyWalletPaymentSchema))
    dto: VerifyWalletPaymentDto,
  ): Promise<WalletVerifyResponse> {
    return this.walletPaymentService.verifyWalletPayment(dto);
  }
}
