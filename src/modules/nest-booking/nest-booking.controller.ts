import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  MemberAuthGuard,
  type AuthenticatedMemberRequest,
} from '../../common/guards/member-auth.guard';
import { NestBookingService } from './nest-booking.service';
import {
  initiateBookingSchema,
  nestAvailabilityQuerySchema,
  verifyPaymentSchema,
  type InitiateBookingDto,
  type NestAvailabilityQuery,
  type VerifyPaymentDto,
} from './nest-booking.schema';

@Controller()
export class NestBookingController {
  constructor(
    @Inject(NestBookingService) private readonly service: NestBookingService,
  ) { }

  /**
   * GET /nest-booking/availability?user_id=..&society_id=..[&date=YYYY-MM-DD&duration=60]
   */
  @Get('nest-booking/availability')
  async getAvailability(
    @Query(new ZodValidationPipe(nestAvailabilityQuerySchema))
    query: NestAvailabilityQuery,
  ) {
    const data = await this.service.getAvailability(query);
    return { success: true, data };
  }

  /**
   * POST /initiatebooking
   * Validates booking + pricing, inserts a pending booking, and creates a Razorpay order.
   */
  @UseGuards(MemberAuthGuard)
  @Post(['initiatebooking', 'nest-booking/initiatebooking'])
  @HttpCode(HttpStatus.CREATED)
  async initiateBooking(
    @Body(new ZodValidationPipe(initiateBookingSchema))
    body: InitiateBookingDto,
    @Req() req: AuthenticatedMemberRequest,
  ) {
    const data = await this.service.initiateBooking(req.memberUserId!, body);
    return {
      success: true,
      message: 'Booking initiated successfully',
      data,
    };
  }

  /**
   * POST /verifypayment
   * Verifies Razorpay Checkout signature and confirms booking atomically in one transaction.
   */
  @UseGuards(MemberAuthGuard)
  @Post(['verifypayment', 'nest-booking/verifypayment'])
  @HttpCode(HttpStatus.OK)
  async verifyPayment(
    @Body(new ZodValidationPipe(verifyPaymentSchema))
    body: VerifyPaymentDto,
    @Req() req: AuthenticatedMemberRequest,
  ) {
    const data = await this.service.verifyPayment(req.memberUserId!, body);
    const message =
      data.status_label.toLowerCase() === 'assigned'
        ? 'Payment verified and expert assigned successfully'
        : 'Payment verified successfully. Expert assignment is pending.';
    return {
      success: true,
      message,
      data,
    };
  }

  /**
   * POST /razorpay/webhook and POST /webhook/razorpay
   * Public Razorpay webhook verified strictly via x-razorpay-signature against raw body bytes.
   */
  @Post(['razorpay/webhook', 'webhook/razorpay'])
  @HttpCode(HttpStatus.OK)
  async handleRazorpayWebhook(@Req() req: Request) {
    const rawSig = req.headers['x-razorpay-signature'];
    const signature = Array.isArray(rawSig) ? rawSig[0] : (rawSig ?? '');
    const rawEventId = req.headers['x-razorpay-event-id'];
    const eventId = Array.isArray(rawEventId) ? rawEventId[0] : rawEventId;

    let rawBody: Buffer;
    if (Buffer.isBuffer(req.body)) {
      rawBody = req.body;
    } else if (typeof req.body === 'string') {
      rawBody = Buffer.from(req.body, 'utf8');
    } else {
      throw new BadRequestException({
        success: false,
        message: 'Raw request body is required for webhook verification',
        errors: [],
      });
    }

    return this.service.handleRazorpayWebhook(rawBody, signature, eventId);
  }
}