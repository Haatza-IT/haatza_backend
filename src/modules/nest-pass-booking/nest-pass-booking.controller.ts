import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  MemberAuthGuard,
  type AuthenticatedMemberRequest,
} from '../../common/guards/member-auth.guard';
import { NestPassBookingService } from './nest-pass-booking.service';
import {
  initiatePassBookingSchema,
  verifyPassBookingSchema,
  type InitiatePassBookingDto,
  type VerifyPassBookingDto,
} from './nest-pass-booking.schema';

@Controller()
export class NestPassBookingController {
  constructor(
    @Inject(NestPassBookingService)
    private readonly service: NestPassBookingService,
  ) {}

  /**
   * POST /initiate-pass-booking
   * Validates pass details & pricing, creates a pending nestpass_booking row (status = false),
   * and creates a Razorpay order when payment is required.
   */
  @UseGuards(MemberAuthGuard)
  @Post('initiate-pass-booking')
  @HttpCode(HttpStatus.CREATED)
  async initiatePassBooking(
    @Body(new ZodValidationPipe(initiatePassBookingSchema))
    body: InitiatePassBookingDto,
    @Req() req: AuthenticatedMemberRequest,
  ) {
    const data = await this.service.initiatePassBooking(req.memberUserId!, body);
    return {
      success: true,
      message: 'Pass booking initiated successfully',
      data,
    };
  }

  /**
   * POST /verify-pass-booking
   * Verifies Razorpay signature & live payment capture, then activates the pass (status = true)
   * and calculates expired_on = activation_date + validity_days atomically.
   */
  @UseGuards(MemberAuthGuard)
  @Post('verify-pass-booking')
  @HttpCode(HttpStatus.OK)
  async verifyPassBooking(
    @Body(new ZodValidationPipe(verifyPassBookingSchema))
    body: VerifyPassBookingDto,
    @Req() req: AuthenticatedMemberRequest,
  ) {
    const data = await this.service.verifyPassBooking(req.memberUserId!, body);
    return {
      success: true,
      message: 'Pass payment verified and activated successfully',
      data,
    };
  }

  /**
   * POST /razorpay/pass-webhook
   * Public Razorpay webhook dedicated to NEST Pass payment recovery.
   * Strictly verifies x-razorpay-signature against the unmodified raw request body Buffer.
   */
  @Post('razorpay/pass-webhook')
  @HttpCode(HttpStatus.OK)
  async handleRazorpayPassWebhook(@Req() req: Request) {
    const rawSig = req.headers['x-razorpay-signature'];
    const signature = Array.isArray(rawSig) ? rawSig[0] : (rawSig ?? '');
    const rawEventId = req.headers['x-razorpay-event-id'];
    const eventId = Array.isArray(rawEventId) ? rawEventId[0] : rawEventId;

    if (!Buffer.isBuffer(req.body)) {
      throw new BadRequestException({
        success: false,
        message: 'Raw request body Buffer is required for webhook signature verification',
        errors: [],
      });
    }

    return this.service.handleRazorpayPassWebhook(req.body, signature, eventId);
  }
}
