import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  MemberAuthGuard,
  type AuthenticatedMemberRequest,
} from '../../common/guards/member-auth.guard';
import { TipsService } from './tips.service';
import {
  tipsInitiateBookingSchema,
  type TipsInitiateBookingDto,
} from './dto/tips-initiate-booking.dto';
import {
  tipsVerifyPaymentSchema,
  type TipsVerifyPaymentDto,
} from './dto/tips-verify-payment.dto';
import type {
  TipsInitiateResponse,
  TipsVerifyResponse,
} from './interfaces/tips.interface';

@Controller('tips')
export class TipsController {
  constructor(
    @Inject(TipsService)
    private readonly tipsService: TipsService,
  ) {}

  /**
   * POST /tips/initiate-tips-booking
   * Initiates a Razorpay order for a tip on a completed booking owned by the authenticated customer.
   */
  @UseGuards(MemberAuthGuard)
  @Post('initiate-tips-booking')
  @HttpCode(HttpStatus.OK)
  async initiateTips(
    @Body(new ZodValidationPipe(tipsInitiateBookingSchema))
    dto: TipsInitiateBookingDto,
    @Req() req: AuthenticatedMemberRequest,
  ): Promise<TipsInitiateResponse> {
    return this.tipsService.initiateTips(req.memberUserId!, dto);
  }

  /**
   * POST /tips/verify-tips-payment
   * Verifies a captured Razorpay tip payment and atomically credits expert_earnings via UPSERT.
   */
  @UseGuards(MemberAuthGuard)
  @Post('verify-tips-payment')
  @HttpCode(HttpStatus.OK)
  async verifyTipsPayment(
    @Body(new ZodValidationPipe(tipsVerifyPaymentSchema))
    dto: TipsVerifyPaymentDto,
    @Req() req: AuthenticatedMemberRequest,
  ): Promise<TipsVerifyResponse> {
    return this.tipsService.verifyTipsPayment(req.memberUserId!, dto);
  }
}
