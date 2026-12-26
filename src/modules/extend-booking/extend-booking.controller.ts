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
import { ExtendBookingService } from './extend-booking.service';
import {
  initiateExtendBookingSchema,
  type InitiateExtendBookingDto,
} from './dto/initiate-extend-booking.dto';
import {
  verifyExtendBookingPaymentSchema,
  type VerifyExtendBookingPaymentDto,
} from './dto/verify-extend-booking-payment.dto';
import type {
  InitiateExtendBookingResponse,
  VerifyExtendBookingPaymentResponse,
} from './interfaces/extend-booking.interface';

@Controller()
export class ExtendBookingController {
  constructor(
    @Inject(ExtendBookingService)
    private readonly extendBookingService: ExtendBookingService,
  ) {}

  /**
   * POST /initiate-extend-booking
   * Validates extension request, checks ONLY the currently assigned expert's availability,
   * computes GST, creates a Razorpay order, and marks is_extended = 'extended_initiated'.
   */
  @UseGuards(MemberAuthGuard)
  @Post('initiate-extend-booking')
  @HttpCode(HttpStatus.OK)
  async initiateExtendBooking(
    @Body(new ZodValidationPipe(initiateExtendBookingSchema))
    dto: InitiateExtendBookingDto,
    @Req() req: AuthenticatedMemberRequest,
  ): Promise<InitiateExtendBookingResponse> {
    return this.extendBookingService.initiateExtendBooking(req.memberUserId!, dto);
  }

  /**
   * POST /verify-extend-booking-payment
   * Verifies Razorpay signature & captured payment, rechecks the same assigned expert's
   * availability under lock, and saves confirmed extension details atomically.
   */
  @UseGuards(MemberAuthGuard)
  @Post('verify-extend-booking-payment')
  @HttpCode(HttpStatus.OK)
  async verifyExtendBookingPayment(
    @Body(new ZodValidationPipe(verifyExtendBookingPaymentSchema))
    dto: VerifyExtendBookingPaymentDto,
    @Req() req: AuthenticatedMemberRequest,
  ): Promise<VerifyExtendBookingPaymentResponse> {
    return this.extendBookingService.verifyExtendBookingPayment(req.memberUserId!, dto);
  }
}
