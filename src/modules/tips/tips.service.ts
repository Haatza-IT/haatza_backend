import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RazorpayService } from '../razorpay/razorpay.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  formatPaiseToDecimalString,
  parseInrStringToPaise,
  type TipsInitiateBookingDto,
} from './dto/tips-initiate-booking.dto';
import type { TipsVerifyPaymentDto } from './dto/tips-verify-payment.dto';
import type {
  TipsInitiateResponse,
  TipsVerifyResponse,
} from './interfaces/tips.interface';

interface BookingTipRow {
  bookingId: string;
  userId: string | null;
  expertId: string | null;
  statusLabel: string | null;
  tips: string;
  tipsStatus: string | null;
  tipsRazorpayOrderId: string | null;
  tipsPaymentId: string | null;
}

const normalizeStr = (val: string | null | undefined): string =>
  typeof val === 'string' ? val.trim() : '';

const isCompletedStatusLabel = (statusLabel: string | null | undefined): boolean =>
  normalizeStr(statusLabel).toLowerCase() === 'completed';

const paiseToNumber = (paise: bigint): number => Number(paise) / 100;

/**
 * Generates a unique Razorpay receipt within the 40-char Razorpay limit.
 */
const buildTipReceipt = (bookingId: string): string => {
  const compactId = bookingId.replace(/-/g, '').slice(0, 24);
  const ts = Date.now().toString(36);
  return `tip_${compactId}_${ts}`.slice(0, 40);
};

/**
 * Extracts a lowercase text blob containing PostgreSQL constraint/target clues from Prisma errors.
 */
const getUniqueViolationDetails = (err: unknown): string => {
  if (!err || typeof err !== 'object') return '';
  const e = err as {
    message?: string;
    meta?: {
      code?: string;
      message?: string;
      constraint?: string;
      target?: string | string[];
      driverAdapterError?: { cause?: { constraint?: string | { fields?: string[]; index?: string }; message?: string } };
    };
    cause?: { code?: string; constraint?: string; message?: string };
  };
  const parts: string[] = [];
  if (typeof e.message === 'string') parts.push(e.message);
  if (typeof e.meta?.message === 'string') parts.push(e.meta.message);
  if (typeof e.meta?.constraint === 'string') parts.push(e.meta.constraint);
  if (Array.isArray(e.meta?.target)) parts.push(e.meta.target.join(','));
  else if (typeof e.meta?.target === 'string') parts.push(e.meta.target);
  if (typeof e.cause?.constraint === 'string') parts.push(e.cause.constraint);
  if (typeof e.cause?.message === 'string') parts.push(e.cause.message);
  const driverCause = e.meta?.driverAdapterError?.cause;
  if (driverCause) {
    if (typeof driverCause.constraint === 'string') parts.push(driverCause.constraint);
    else if (driverCause.constraint) {
      if (typeof driverCause.constraint.index === 'string') parts.push(driverCause.constraint.index);
      if (Array.isArray(driverCause.constraint.fields)) parts.push(driverCause.constraint.fields.join(','));
    }
    if (typeof driverCause.message === 'string') parts.push(driverCause.message);
  }
  return parts.join(' ').toLowerCase();
};

/**
 * Detects PostgreSQL unique constraint violation (23505) from Prisma raw or client errors.
 */
const isUniqueViolation = (err: unknown): boolean => {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; meta?: { code?: string }; cause?: { code?: string }; message?: string };
  return (
    e.code === 'P2002' ||
    e.code === '23505' ||
    e.meta?.code === '23505' ||
    e.cause?.code === '23505' ||
    (typeof e.message === 'string' && e.message.includes('23505'))
  );
};

@Injectable()
export class TipsService {
  private readonly logger = new Logger(TipsService.name);

  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
    @Inject(RazorpayService)
    private readonly razorpayService: RazorpayService,
    @Inject(NotificationsService)
    private readonly notifications: NotificationsService,
  ) { }

  /* ================================================================== */
  /* Shared validation helpers                                          */
  /* ================================================================== */

  private async fetchBookingForTips(
    client: PrismaService | Prisma.TransactionClient,
    bookingId: string,
    forUpdate = false,
  ): Promise<BookingTipRow | null> {
    const lockClause = forUpdate ? Prisma.sql`FOR UPDATE` : Prisma.sql``;
    const rows = await client.$queryRaw<BookingTipRow[]>(Prisma.sql`
      SELECT booking_id::text                               AS "bookingId",
             user_id                                        AS "userId",
             expert_id                                      AS "expertId",
             status_label                                   AS "statusLabel",
             COALESCE(tips, 0)::text                        AS "tips",
             tips_status                                    AS "tipsStatus",
             tips_razorpay_order_id                         AS "tipsRazorpayOrderId",
             tips_payment_id                                AS "tipsPaymentId"
      FROM public.nest_bookings
      WHERE booking_id = ${bookingId}::uuid
      LIMIT 1
      ${lockClause}
    `);
    return rows[0] ?? null;
  }

  private assertBookingEligibleForTips(booking: BookingTipRow | null, authUserId: string): {
    bookingId: string;
    expertId: string;
  } {
    if (!booking) {
      throw new NotFoundException({
        success: false,
        message: 'Booking not found',
        errors: [],
      });
    }

    if (!booking.userId || booking.userId !== authUserId) {
      throw new ForbiddenException({
        success: false,
        message: 'You are not authorized to manage tips for this booking',
        errors: [],
      });
    }

    // Completed eligibility is strictly based on status_label (never boolean status).
    if (!isCompletedStatusLabel(booking.statusLabel)) {
      throw new BadRequestException({
        success: false,
        message: 'Tips are only allowed for completed bookings',
        errors: [{ field: 'booking_id', message: 'Booking is not completed' }],
      });
    }

    const expertId = normalizeStr(booking.expertId);
    if (!expertId) {
      throw new BadRequestException({
        success: false,
        message: 'No expert is assigned to this booking',
        errors: [{ field: 'booking_id', message: 'Booking has no assigned expert' }],
      });
    }

    return { bookingId: booking.bookingId, expertId };
  }

  private async revertInitiationClaim(
    bookingId: string,
    authUserId: string,
    previousTips: string,
    previousTipsStatus: string,
    previousOrderId: string,
  ): Promise<void> {
    try {
      await this.prisma.$executeRaw(Prisma.sql`
        UPDATE public.nest_bookings
        SET tips = ${previousTips}::numeric,
            tips_status = ${previousTipsStatus},
            tips_razorpay_order_id = ${previousOrderId},
            updated_by = ${authUserId},
            updated_at = NOW()
        WHERE booking_id = ${bookingId}::uuid
          AND user_id = ${authUserId}
          AND LOWER(TRIM(COALESCE(tips_status, ''))) = 'initiating'
      `);
    } catch (revertErr) {
      this.logger.error(
        `Failed to revert initiating claim for booking=${bookingId}: ${revertErr instanceof Error ? revertErr.message : String(revertErr)
        }`,
      );
    }
  }

  /**
   * New balance = existing balance + amount. Creates the wallet on the first credit.
   * Must run inside the caller's transaction.
   */
  private async creditExpertWallet(
    tx: Prisma.TransactionClient,
    expertId: string,
    amount: string,
    updatedBy: string,
  ): Promise<void> {
    // Same lock key as expert check-out, so two wallet rows are never created
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtext(${expertId}))
    `);

    const updated = await tx.$executeRaw(Prisma.sql`
      UPDATE public.expert_wallet
      SET balance = balance + ${amount}::numeric,
          updated_by = ${updatedBy},
          updated_at = NOW()
      WHERE expert_id = ${expertId}
    `);

    if (updated === 0) {
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO public.expert_wallet (expert_id, balance, created_by, updated_by)
        VALUES (${expertId}, ${amount}::numeric, ${updatedBy}, ${updatedBy})
      `);
    }
  }

  /* ================================================================== */
  /* API 1: POST /tips/initiate-tips-booking                            */
  /* ================================================================== */

  async initiateTips(
    authUserId: string,
    dto: TipsInitiateBookingDto,
  ): Promise<TipsInitiateResponse> {
    // Fail fast before any DB writes if Razorpay credentials are not configured
    this.razorpayService.assertConfigured();

    const requestedPaise = parseInrStringToPaise(dto.tips);
    if (requestedPaise === null || requestedPaise <= 0n) {
      throw new BadRequestException({
        success: false,
        message: 'tips must be greater than zero',
        errors: [{ field: 'tips', message: 'Invalid tip amount' }],
      });
    }
    const requestedDecimal = formatPaiseToDecimalString(requestedPaise);
    const requestedPaiseNum = Number(requestedPaise);

    const booking = await this.fetchBookingForTips(this.prisma, dto.booking_id, false);
    const { bookingId, expertId } = this.assertBookingEligibleForTips(booking, authUserId);

    const previousTips = normalizeStr(booking!.tips) || '0.00';
    const previousTipsStatus = normalizeStr(booking!.tipsStatus);
    const previousStatusLower = previousTipsStatus.toLowerCase();
    const previousOrderId = normalizeStr(booking!.tipsRazorpayOrderId);

    // Case 1: Tip already paid — never overwrite
    if (previousStatusLower === 'paid') {
      throw new ConflictException({
        success: false,
        message: 'Tip has already been paid for this booking',
        errors: [],
      });
    }

    // Case 2: Tip already initiated — inspect existing Razorpay order outside any DB lock
    if (previousStatusLower === 'initiated' && previousOrderId) {
      const existingOrder = await this.razorpayService.fetchOrder(previousOrderId);
      const existingStatus = normalizeStr(existingOrder.status).toLowerCase();

      if (existingStatus === 'paid') {
        throw new ConflictException({
          success: false,
          message: 'Tip payment is already paid for this order. Please verify the payment.',
          errors: [],
        });
      }

      const orderIsReusable =
        (existingStatus === 'created' || existingStatus === 'attempted') &&
        existingOrder.currency.toUpperCase() === 'INR' &&
        BigInt(existingOrder.amountPaise) === requestedPaise;

      if (orderIsReusable) {
        return {
          success: true,
          message: 'Tip payment initiated successfully',
          data: {
            booking_id: bookingId,
            tips: paiseToNumber(requestedPaise),
            tips_status: 'initiated',
            tips_razorpay_order_id: existingOrder.id,
            razorpay_key_id: this.razorpayService.getKeyId(),
            amount: existingOrder.amountPaise,
            currency: existingOrder.currency,
          },
        };
      }

      // Amount changed or existing order is unusable — ensure no captured/authorized payment exists before replacing
      const existingPayments = await this.razorpayService.fetchOrderPayments(previousOrderId);
      const hasActivePayment = existingPayments.some((p) => {
        const st = normalizeStr(p.status).toLowerCase();
        return st === 'captured' || st === 'authorized';
      });
      if (hasActivePayment) {
        throw new ConflictException({
          success: false,
          message:
            'A payment already exists for the initiated tip order. Please verify the existing tip payment.',
          errors: [],
        });
      }
    }

    // Concurrency-safe atomic claim (does NOT hold DB lock during Razorpay network call)
    const claimed = await this.prisma.$queryRaw<{ bookingId: string }[]>(Prisma.sql`
      UPDATE public.nest_bookings
      SET tips_status = 'initiating',
          updated_by = ${authUserId},
          updated_at = NOW()
      WHERE booking_id = ${bookingId}::uuid
        AND user_id = ${authUserId}
        AND LOWER(TRIM(COALESCE(status_label, ''))) = 'completed'
        AND LOWER(TRIM(COALESCE(tips_status, ''))) <> 'paid'
        AND (
          (
            ${previousStatusLower} = 'initiated'
            AND LOWER(TRIM(COALESCE(tips_status, ''))) = 'initiated'
            AND COALESCE(tips_razorpay_order_id, '') = ${previousOrderId}
          )
          OR (
            ${previousStatusLower} <> 'initiated'
            AND (
              tips_status IS NULL
              OR TRIM(tips_status) = ''
              OR LOWER(TRIM(tips_status)) = 'failed'
              OR (
                LOWER(TRIM(tips_status)) = 'initiating'
                AND updated_at < NOW() - interval '2 minutes'
              )
            )
          )
        )
      RETURNING booking_id::text AS "bookingId"
    `);

    if (claimed.length === 0) {
      throw new ConflictException({
        success: false,
        message: 'Tip payment initiation is already in progress or tip state changed. Please retry.',
        errors: [],
      });
    }

    // Create Razorpay order outside any DB lock
    let createdOrder;
    try {
      createdOrder = await this.razorpayService.createOrder({
        amountPaise: requestedPaiseNum,
        currency: 'INR',
        receipt: buildTipReceipt(bookingId),
        notes: {
          booking_id: bookingId,
          expert_id: expertId,
          purpose: 'tips',
        },
      });
    } catch (err) {
      await this.revertInitiationClaim(
        bookingId,
        authUserId,
        previousTips,
        previousTipsStatus,
        previousOrderId,
      );
      throw err;
    }

    // Persist tip initiation in nest_bookings
    try {
      const updated = await this.prisma.$queryRaw<{ bookingId: string }[]>(Prisma.sql`
        UPDATE public.nest_bookings
        SET tips = ${requestedDecimal}::numeric,
            tips_status = 'initiated',
            tips_razorpay_order_id = ${createdOrder.orderId},
            updated_by = ${authUserId},
            updated_at = NOW()
        WHERE booking_id = ${bookingId}::uuid
          AND user_id = ${authUserId}
          AND LOWER(TRIM(COALESCE(tips_status, ''))) = 'initiating'
        RETURNING booking_id::text AS "bookingId"
      `);

      if (updated.length === 0) {
        this.logger.error(
          `Tip order created (order=${createdOrder.orderId}) for booking=${bookingId}, but conditional DB update returned 0 rows.`,
        );
        throw new InternalServerErrorException({
          success: false,
          message: 'Unable to save tip order details. Please try again.',
          errors: [],
        });
      }
    } catch (dbErr) {
      this.logger.error(
        `DB update failed after creating Razorpay tip order=${createdOrder.orderId} for booking=${bookingId}: ${dbErr instanceof Error ? dbErr.message : String(dbErr)
        }`,
      );
      await this.revertInitiationClaim(
        bookingId,
        authUserId,
        previousTips,
        previousTipsStatus,
        previousOrderId,
      );
      if (dbErr instanceof InternalServerErrorException) {
        throw dbErr;
      }
      throw new InternalServerErrorException({
        success: false,
        message: 'Unable to finalize tip payment initiation right now. Please try again.',
        errors: [],
      });
    }

    return {
      success: true,
      message: 'Tip payment initiated successfully',
      data: {
        booking_id: bookingId,
        tips: paiseToNumber(requestedPaise),
        tips_status: 'initiated',
        tips_razorpay_order_id: createdOrder.orderId,
        razorpay_key_id: this.razorpayService.getKeyId(),
        amount: createdOrder.amount,
        currency: createdOrder.currency,
      },
    };
  }

  /* ================================================================== */
  /* API 2: POST /tips/verify-tips-payment                              */
  /* ================================================================== */

  async verifyTipsPayment(
    authUserId: string,
    dto: TipsVerifyPaymentDto,
  ): Promise<TipsVerifyResponse> {
    // 1. Pre-check booking state outside DB transaction
    const booking = await this.fetchBookingForTips(this.prisma, dto.booking_id, false);
    const { bookingId, expertId } = this.assertBookingEligibleForTips(booking, authUserId);

    const storedOrderId = normalizeStr(booking!.tipsRazorpayOrderId);
    const storedStatus = normalizeStr(booking!.tipsStatus).toLowerCase();
    const storedPaymentId = normalizeStr(booking!.tipsPaymentId);
    const storedTipPaise = parseInrStringToPaise(normalizeStr(booking!.tips) || '0');

    if (!storedOrderId || storedOrderId !== dto.tips_razorpay_order_id) {
      throw new BadRequestException({
        success: false,
        message: 'tips_razorpay_order_id does not match the booking',
        errors: [{ field: 'tips_razorpay_order_id', message: 'Order ID mismatch' }],
      });
    }

    if (storedTipPaise === null || storedTipPaise <= 0n) {
      throw new BadRequestException({
        success: false,
        message: 'Stored tip amount is invalid for this booking',
        errors: [{ field: 'booking_id', message: 'Invalid stored tip amount' }],
      });
    }

    // 2. Verify Razorpay HMAC-SHA256 signature using stored order ID
    const isSignatureValid = this.razorpayService.verifySignature(
      storedOrderId,
      dto.razorpay_payment_id,
      dto.razorpay_signature,
    );
    if (!isSignatureValid) {
      this.logger.warn(`Invalid Razorpay tip signature rejected for booking=${bookingId}`);
      throw new BadRequestException({
        success: false,
        message: 'Invalid payment signature',
        errors: [{ field: 'razorpay_signature', message: 'Signature verification failed' }],
      });
    }

    // 3. Handle already-paid tips idempotently before hitting Razorpay
    if (storedStatus === 'paid') {
      if (storedPaymentId && storedPaymentId !== dto.razorpay_payment_id) {
        throw new BadRequestException({
          success: false,
          message: 'Tip is already paid with a different payment ID',
          errors: [{ field: 'razorpay_payment_id', message: 'Payment ID mismatch' }],
        });
      }

      return {
        success: true,
        message: 'Tip payment already verified',
        data: {
          booking_id: bookingId,
          tips: paiseToNumber(storedTipPaise),
          tips_status: 'paid',
          tips_razorpay_order_id: storedOrderId,
          razorpay_payment_id: storedPaymentId || dto.razorpay_payment_id,
          expert_id: expertId,
          expert_earnings_created: false,
        },
      };
    }

    if (storedStatus !== 'initiated') {
      throw new BadRequestException({
        success: false,
        message: 'Tip payment has not been initiated for this booking',
        errors: [{ field: 'booking_id', message: 'Tip payment not in initiated state' }],
      });
    }

    // 4. Verify live payment details directly with Razorpay OUTSIDE any DB transaction
    const rzPayment = await this.razorpayService.fetchPayment(dto.razorpay_payment_id);

    if (rzPayment.id !== dto.razorpay_payment_id) {
      throw new BadRequestException({
        success: false,
        message: 'Payment ID does not match Razorpay payment record',
        errors: [{ field: 'razorpay_payment_id', message: 'Payment ID mismatch' }],
      });
    }

    if (rzPayment.orderId !== storedOrderId) {
      throw new BadRequestException({
        success: false,
        message: 'Payment does not belong to the expected tip order',
        errors: [{ field: 'razorpay_payment_id', message: 'Order ID mismatch on Razorpay' }],
      });
    }

    if (rzPayment.currency.toUpperCase() !== 'INR') {
      throw new BadRequestException({
        success: false,
        message: 'Invalid payment currency',
        errors: [{ field: 'razorpay_payment_id', message: 'Currency must be INR' }],
      });
    }

    if (BigInt(rzPayment.amountPaise) !== storedTipPaise) {
      throw new BadRequestException({
        success: false,
        message: 'Payment amount does not match stored tip amount',
        errors: [{ field: 'razorpay_payment_id', message: 'Amount mismatch' }],
      });
    }

    if (rzPayment.status === 'authorized') {
      throw new BadRequestException({
        success: false,
        message: 'Payment is authorized but not captured yet. Please retry once captured.',
        errors: [{ field: 'razorpay_payment_id', message: 'Payment not captured yet' }],
      });
    }

    if (rzPayment.status !== 'captured') {
      throw new BadRequestException({
        success: false,
        message: `Payment is not captured (status: ${rzPayment.status || 'unknown'})`,
        errors: [{ field: 'razorpay_payment_id', message: 'Payment not captured' }],
      });
    }

    const tipDecimal = formatPaiseToDecimalString(storedTipPaise);

    // 5. Atomically update nest_bookings, INSERT expert_earnings and credit expert_wallet
    let txResult: { alreadyProcessed: boolean; paymentId: string; tipPaise: bigint; expertId: string };
    try {
      txResult = await this.prisma.$transaction(async (tx) => {
        const locked = await this.fetchBookingForTips(tx, bookingId, true);
        const verified = this.assertBookingEligibleForTips(locked, authUserId);

        const lockedOrderId = normalizeStr(locked!.tipsRazorpayOrderId);
        const lockedStatus = normalizeStr(locked!.tipsStatus).toLowerCase();
        const lockedPaymentId = normalizeStr(locked!.tipsPaymentId);
        const lockedTipPaise = parseInrStringToPaise(normalizeStr(locked!.tips) || '0');

        if (!lockedOrderId || lockedOrderId !== dto.tips_razorpay_order_id) {
          throw new BadRequestException({
            success: false,
            message: 'tips_razorpay_order_id does not match the booking',
            errors: [{ field: 'tips_razorpay_order_id', message: 'Order ID mismatch' }],
          });
        }

        if (lockedTipPaise === null || lockedTipPaise !== storedTipPaise) {
          throw new ConflictException({
            success: false,
            message: 'Stored tip amount changed during verification. Please retry.',
            errors: [],
          });
        }

        if (lockedStatus === 'paid') {
          if (lockedPaymentId && lockedPaymentId !== dto.razorpay_payment_id) {
            throw new BadRequestException({
              success: false,
              message: 'Tip is already paid with a different payment ID',
              errors: [{ field: 'razorpay_payment_id', message: 'Payment ID mismatch' }],
            });
          }
          return {
            alreadyProcessed: true,
            paymentId: lockedPaymentId || dto.razorpay_payment_id,
            tipPaise: lockedTipPaise,
            expertId: verified.expertId,
          };
        }

        // Conditional state transition prevents double crediting
        const updatedRows = await tx.$queryRaw<{ bookingId: string }[]>(Prisma.sql`
          UPDATE public.nest_bookings
          SET tips_status = 'paid',
              tips_payment_id = ${dto.razorpay_payment_id},
              updated_by = ${authUserId},
              updated_at = NOW()
          WHERE booking_id = ${verified.bookingId}::uuid
            AND user_id = ${authUserId}
            AND tips_razorpay_order_id = ${lockedOrderId}
            AND LOWER(TRIM(COALESCE(tips_status, ''))) = 'initiated'
          RETURNING booking_id::text AS "bookingId"
        `);

        if (updatedRows.length === 0) {
          throw new ConflictException({
            success: false,
            message: 'Tip payment state changed concurrently. Please retry verification.',
            errors: [],
          });
        }

        // Insert a separate earnings record for each successful tip transaction.
        // Preserves existing earnings rows and links this record to booking_id.
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO public.expert_earnings (
            id,
            expert_id,
            booking_id,
            user_id,
            attendance_date,
            tip_amount,
            total_earnings,
            reason,
            status,
            settlement_status,
            created_by,
            updated_by
          ) VALUES (
            gen_random_uuid(),
            ${verified.expertId},
            ${verified.bookingId}::uuid,
            ${authUserId},
            (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
            ${tipDecimal}::numeric,
            ${tipDecimal}::numeric,
            'tips',
            'credit',
            'pending',
            ${authUserId},
            ${authUserId}
          )
        `);

        // Add the tip to the expert's wallet in the same transaction
        await this.creditExpertWallet(tx, verified.expertId, tipDecimal, authUserId);

        return {
          alreadyProcessed: false,
          paymentId: dto.razorpay_payment_id,
          tipPaise: lockedTipPaise,
          expertId: verified.expertId,
        };
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        const details = getUniqueViolationDetails(err);
        if (
          details.includes('uq_nest_bookings_tips_payment_id') ||
          details.includes('tips_payment_id')
        ) {
          throw new BadRequestException({
            success: false,
            message: 'Payment ID is already associated with another booking tip',
            errors: [{ field: 'razorpay_payment_id', message: 'Duplicate payment ID' }],
          });
        }
        if (details.includes('uq_expert_earnings_tips_booking_id')) {
          throw new ConflictException({
            success: false,
            message: 'Tip earnings have already been recorded for this booking',
            errors: [{ field: 'booking_id', message: 'Duplicate tip earnings record' }],
          });
        }
        this.logger.warn(
          `Unexpected unique violation while verifying tip payment for booking=${bookingId}: ${details}`,
        );
        throw new ConflictException({
          success: false,
          message: 'Tip payment could not be recorded due to a duplicate constraint conflict. Please retry.',
          errors: [],
        });
      }
      throw err;
    }

    // Fire-and-forget expert earnings notification strictly after DB commit (only on first processing)
    if (!txResult.alreadyProcessed) {
      void this.notifications.sendToExpert(
        txResult.expertId,
        {
          title: 'Earnings Update',
          body: `Your earnings have been updated by ₹${paiseToNumber(txResult.tipPaise).toFixed(2)}.`,
          data: {
            type: 'EARNINGS_UPDATE',
            bookingId,
            booking_id: bookingId,
            expert_id: txResult.expertId,
            screen: 'earnings',
          },
        },
        {
          key: `earnings_update:expert:${bookingId}:${txResult.paymentId}`,
          ttlSeconds: 7 * 24 * 60 * 60,
        },
      );
    }

    return {
      success: true,
      message: txResult.alreadyProcessed
        ? 'Tip payment already verified'
        : 'Tip payment verified successfully',
      data: {
        booking_id: bookingId,
        tips: paiseToNumber(txResult.tipPaise),
        tips_status: 'paid',
        tips_razorpay_order_id: storedOrderId,
        razorpay_payment_id: txResult.paymentId,
        expert_id: txResult.expertId,
        expert_earnings_created: !txResult.alreadyProcessed,
      },
    };
  }
}