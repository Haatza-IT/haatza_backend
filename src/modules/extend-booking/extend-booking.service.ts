import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RazorpayService } from '../razorpay/razorpay.service';
import { GetAvailableExpertsService } from '../getavailableexperts/getavailableexperts.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  formatPaiseToDecimal,
  parseInrToPaise,
  type InitiateExtendBookingDto,
} from './dto/initiate-extend-booking.dto';
import type { VerifyExtendBookingPaymentDto } from './dto/verify-extend-booking-payment.dto';
import type {
  InitiateExtendBookingResponse,
  VerifyExtendBookingPaymentResponse,
} from './interfaces/extend-booking.interface';
import { bufferConflictSql } from '../nest-booking/extension-eligibility';

const IST_OFFSET_MS = 330 * 60 * 1000;

const CLAIM_STATUS_INITIATING = 'extended_initiating';
const STATUS_INITIATED = 'extended_initiated';
const STATUS_PAID = 'extended_paid';
const STATUS_PAYMENT_REVIEW = 'extended_payment_review';

interface BookingExtensionRow {
  bookingId: string;
  userId: string | null;
  expertId: string | null;
  societyId: bigint | null;
  locality: string | null;
  societyLocality: string | null;
  statusLabel: string | null;
  requestedAt: Date | null;
  startedAt: Date | null;
  baseDurationSec: number | null;
  currentExtendedDurationMin: number;
  isExtended: string;
  extendedAmount: string;
  extendedCgst: string;
  extendedSgst: string;
  extendedIgst: string;
  extendedRazorpayOrderId: string | null;
  extendedPaymentId: string | null;
}

interface DurationPricingRow {
  govtTax: number | null;
  extendDetails: unknown;
}

interface ParsedExtendOption {
  durationMinutes: number;
  pricePaise: bigint;
}

interface ComputedExtensionPricing {
  durationMinutes: number;
  basePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
  totalPaise: bigint;
}

const normalizeStr = (val: string | null | undefined): string =>
  typeof val === 'string' ? val.trim() : '';

const paiseToNumber = (paise: bigint): number => Number(paise) / 100;

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

const toPaiseBigInt = (n: number): bigint => BigInt(Math.round(n * 100));

const buildExtendReceipt = (bookingId: string): string => {
  const compactId = bookingId.replace(/-/g, '').slice(0, 22);
  const ts = Date.now().toString(36);
  return `ext_${compactId}_${ts}`.slice(0, 40);
};

const parseOptionDurationMinutes = (raw: unknown): number | null => {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) {
    return raw;
  }
  if (typeof raw === 'string') {
    const match = raw.trim().match(/^(\d+)\s*(?:min|mins|minute|minutes)?$/i);
    if (match) {
      const mins = Number(match[1]);
      if (Number.isInteger(mins) && mins > 0) return mins;
    }
  }
  return null;
};

const parseExtendOptions = (raw: unknown): ParsedExtendOption[] => {
  if (!Array.isArray(raw)) return [];
  const options: ParsedExtendOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const durationMinutes = parseOptionDurationMinutes(obj.duration ?? obj.duration_minutes);
    if (durationMinutes === null) continue;

    // Prefer onsale (selling price); fallback to price / mrp only if onsale is missing
    const rawPrice = obj.onsale ?? obj.price ?? obj.mrp;
    if (rawPrice === undefined || rawPrice === null) continue;
    const priceStr =
      typeof rawPrice === 'number' && Number.isFinite(rawPrice)
        ? rawPrice.toString()
        : typeof rawPrice === 'string'
          ? rawPrice.trim()
          : '';
    const pricePaise = priceStr ? parseInrToPaise(priceStr) : null;
    if (pricePaise === null || pricePaise <= 0n) continue;

    options.push({ durationMinutes, pricePaise });
  }
  return options;
};

const computeTaxBreakdown = (
  basePaise: bigint,
  govtTaxPercent: number | null,
): ComputedExtensionPricing & { durationMinutes: number } => {
  const baseNum = paiseToNumber(basePaise);
  const taxRate = govtTaxPercent !== null && Number.isFinite(Number(govtTaxPercent))
    ? Number(govtTaxPercent)
    : 5;
  const halfTaxRate = taxRate / 2 / 100;
  const cgstPaise = toPaiseBigInt(round2(baseNum * halfTaxRate));
  const sgstPaise = toPaiseBigInt(round2(baseNum * halfTaxRate));
  const igstPaise = 0n;
  const totalPaise = basePaise + cgstPaise + sgstPaise + igstPaise;
  return {
    durationMinutes: 0,
    basePaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    totalPaise,
  };
};

const isUniqueViolation = (err: unknown): boolean => {
  if (!err || typeof err !== 'object') return false;
  const e = err as {
    code?: string;
    meta?: { code?: string };
    cause?: { code?: string };
    message?: string;
  };
  return (
    e.code === 'P2002' ||
    e.code === '23505' ||
    e.meta?.code === '23505' ||
    e.cause?.code === '23505' ||
    (typeof e.message === 'string' && e.message.includes('23505'))
  );
};

@Injectable()
export class ExtendBookingService {
  private readonly logger = new Logger(ExtendBookingService.name);

  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
    @Inject(RazorpayService)
    private readonly razorpayService: RazorpayService,
    @Inject(GetAvailableExpertsService)
    private readonly availableExperts: GetAvailableExpertsService,
    @Inject(NotificationsService)
    private readonly notifications: NotificationsService,
  ) { }

  /* ================================================================== */
  /* Shared DB / pricing / availability helpers                         */
  /* ================================================================== */

  private async fetchBookingForExtension(
    client: PrismaService | Prisma.TransactionClient,
    bookingId: string,
    forUpdate = false,
  ): Promise<BookingExtensionRow | null> {
    // Lock only the booking row: Postgres rejects FOR UPDATE on the nullable side of a LEFT JOIN
    const lockClause = forUpdate ? Prisma.sql`FOR UPDATE OF nb` : Prisma.sql``;
    const rows = await client.$queryRaw<BookingExtensionRow[]>(Prisma.sql`
      SELECT nb.booking_id::text                                      AS "bookingId",
             nb.user_id                                               AS "userId",
             nb.expert_id                                             AS "expertId",
             nb.society_id                                            AS "societyId",
             nb.locality                                              AS "locality",
             sm.locality                                              AS "societyLocality",
             nb.status_label                                          AS "statusLabel",
             nb.started_time                                          AS "startedAt",
             nb.requested_at                                          AS "requestedAt",
             (EXTRACT(EPOCH FROM nb.duration))::int                   AS "baseDurationSec",
             COALESCE(EXTRACT(EPOCH FROM nb.extended_duration) / 60, 0)::int
                                                                      AS "currentExtendedDurationMin",
             COALESCE(nb.is_extended, '')                             AS "isExtended",
             COALESCE(nb.extended_amount, 0)::text                    AS "extendedAmount",
             COALESCE(nb.extended_cgst, 0)::text                      AS "extendedCgst",
             COALESCE(nb.extended_sgst, 0)::text                      AS "extendedSgst",
             COALESCE(nb.extended_igst, 0)::text                      AS "extendedIgst",
             nb.extended_razorpay_order_id                            AS "extendedRazorpayOrderId",
             nb.extended_payment_id                                   AS "extendedPaymentId"
      FROM public.nest_bookings nb
      LEFT JOIN public.society_master sm ON sm.society_id = nb.society_id
      WHERE nb.booking_id = ${bookingId}::uuid
      LIMIT 1
      ${lockClause}
    `);
    return rows[0] ?? null;
  }

  private assertBookingEligible(
    booking: BookingExtensionRow | null,
    authUserId: string,
  ): {
    bookingId: string;
    expertId: string;
    societyId: bigint;
    locality: string;
    status: string;
    requestedAt: Date;
    startedAt: Date | null;
    baseDurationSec: number;
    baseDurationMin: number;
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
        message: 'You are not authorized to extend this booking',
        errors: [],
      });
    }

    const status = normalizeStr(booking.statusLabel).toLowerCase();

    const expertId = normalizeStr(booking.expertId);
    if (!expertId) {
      throw new ConflictException({
        success: false,
        message: 'No expert is currently assigned to this booking',
        errors: [{ field: 'booking_id', message: 'Booking has no assigned expert' }],
      });
    }

    if (booking.societyId === null || !booking.requestedAt || !booking.baseDurationSec || booking.baseDurationSec <= 0) {
      throw new UnprocessableEntityException({
        success: false,
        message: 'Booking is missing society, start time, or duration details',
        errors: [{ field: 'booking_id', message: 'Incomplete booking scheduling details' }],
      });
    }

    const locality = normalizeStr(booking.locality) || normalizeStr(booking.societyLocality);
    if (!locality) {
      throw new UnprocessableEntityException({
        success: false,
        message: 'Booking locality is missing for extension pricing lookup',
        errors: [{ field: 'booking_id', message: 'Missing booking locality' }],
      });
    }

    return {
      bookingId: booking.bookingId,
      expertId,
      societyId: booking.societyId,
      locality,
      status,
      requestedAt: booking.requestedAt,
      startedAt: booking.startedAt,
      baseDurationSec: booking.baseDurationSec,
      baseDurationMin: Math.round(booking.baseDurationSec / 60),
    };
  }

  private async fetchDurationPricingRow(
    client: PrismaService | Prisma.TransactionClient,
    locality: string,
    baseDurationMin: number,
  ): Promise<DurationPricingRow | null> {
    const rows = await client.$queryRaw<DurationPricingRow[]>(Prisma.sql`
      SELECT govt_tax::float8 AS "govtTax",
             extend_details   AS "extendDetails"
      FROM public.nest_duration
      WHERE lower(trim(area_name)) = lower(trim(${locality}))
        AND duration = ${baseDurationMin}
      LIMIT 1
    `);
    return rows[0] ?? null;
  }

  private buildExtensionSlot(
    eligible: ReturnType<ExtendBookingService['assertBookingEligible']>,
    extendedMinutes: number,
  ) {
    // Extension occupies [requested_at + base_duration, requested_at + base_duration + extended_duration]
    const actualStart = eligible.startedAt ?? eligible.requestedAt;
    const extStart = new Date(actualStart.getTime() + eligible.baseDurationSec * 1000);
    const extEnd = new Date(extStart.getTime() + extendedMinutes * 60 * 1000);
    const ist = new Date(extStart.getTime() + IST_OFFSET_MS);
    const day = ist.toISOString().slice(0, 10);
    const from = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    const to = from + extendedMinutes;

    return {
      bookingId: eligible.bookingId,
      status: eligible.status,
      expertId: eligible.expertId,
      societyId: eligible.societyId,
      day,
      slot: {
        start: extStart,
        end: extEnd,
        date: new Date(day),
        from,
        to,
      },
    };
  }

  /**
   * Checks ONLY the currently assigned expert using the existing GetAvailableExpertsService
   * (active shift in society, approved leave, booking overlaps across ALL societies incl.
   * extended_duration + 5-min buffer, lunch breaks) PLUS active user_masters.status = true.
   * Never searches for or proposes another expert.
   */
  private async isAssignedExpertAvailable(
    db: PrismaService | Prisma.TransactionClient,
    eligible: ReturnType<ExtendBookingService['assertBookingEligible']>,
    extendedMinutes: number,
  ): Promise<boolean> {
    const activeExpertRows = await db.$queryRaw<{ ok: number }[]>(Prisma.sql`
      SELECT 1 AS ok
      FROM public.user_masters
      WHERE expert_id = ${eligible.expertId}
        AND status = true
      LIMIT 1
    `);
    if (activeExpertRows.length === 0) {
      return false;
    }

    const extensionCheck = this.buildExtensionSlot(eligible, extendedMinutes);
    return this.availableExperts.isFree(
      db as Prisma.TransactionClient,
      eligible.expertId,
      extensionCheck,
    );
  }

  private async revertInitiationClaim(
    bookingId: string,
    authUserId: string,
    previousIsExtended: string,
    previousOrderId: string | null,
    previousAmount: string,
    previousCgst: string,
    previousSgst: string,
    previousIgst: string,
  ): Promise<void> {
    try {
      await this.prisma.$executeRaw(Prisma.sql`
        UPDATE public.nest_bookings
        SET is_extended = ${previousIsExtended},
            extended_razorpay_order_id = ${previousOrderId},
            extended_amount = ${previousAmount}::numeric,
            extended_cgst = ${previousCgst}::numeric,
            extended_sgst = ${previousSgst}::numeric,
            extended_igst = ${previousIgst}::numeric,
            updated_by = ${authUserId},
            updated_at = NOW()
        WHERE booking_id = ${bookingId}::uuid
          AND user_id = ${authUserId}
          AND LOWER(TRIM(COALESCE(is_extended, ''))) = ${CLAIM_STATUS_INITIATING}
      `);
    } catch (err) {
      this.logger.error(
        `Failed to revert extension initiating claim for booking=${bookingId}: ${err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /* ================================================================== */
  /* API 1: POST /initiate-extend-booking                               */
  /* ================================================================== */

  async initiateExtendBooking(
    authUserId: string,
    dto: InitiateExtendBookingDto,
  ): Promise<InitiateExtendBookingResponse> {
    // Fail fast before any DB writes if Razorpay credentials are missing
    this.razorpayService.assertConfigured();

    // 1. Load booking and validate ownership, status, and assigned expert
    const booking = await this.fetchBookingForExtension(this.prisma, dto.booking_id, false);
    const eligible = this.assertBookingEligible(booking, authUserId);

    if (['completed', 'cancelled'].includes(eligible.status)) {
      throw new ConflictException({
        success: false,
        message: 'This booking can no longer be extended',
        errors: [],
      });
    }

    const previousIsExtended = normalizeStr(booking!.isExtended);
    const previousStatusLower = previousIsExtended.toLowerCase();
    const previousOrderId = normalizeStr(booking!.extendedRazorpayOrderId) || null;
    const previousAmount = normalizeStr(booking!.extendedAmount) || '0.00';
    const previousCgst = normalizeStr(booking!.extendedCgst) || '0.00';
    const previousSgst = normalizeStr(booking!.extendedSgst) || '0.00';
    const previousIgst = normalizeStr(booking!.extendedIgst) || '0.00';

    // V1 rule: one extension per booking
    if (previousStatusLower === STATUS_PAID || booking!.currentExtendedDurationMin > 0) {
      throw new ConflictException({
        success: false,
        message: 'This booking has already been extended',
        errors: [{ field: 'booking_id', message: 'Booking already extended' }],
      });
    }

    if (previousStatusLower === STATUS_PAYMENT_REVIEW) {
      throw new ConflictException({
        success: false,
        message:
          'An extension payment for this booking is already captured and pending manual resolution or refund.',
        errors: [
          {
            field: 'booking_id',
            message: 'Extension payment pending manual review',
          },
        ],
      });
    }

    // 2. Authoritative extension pricing lookup from public.nest_duration
    const durationRow = await this.fetchDurationPricingRow(
      this.prisma,
      eligible.locality,
      eligible.baseDurationMin,
    );
    if (!durationRow) {
      throw new UnprocessableEntityException({
        success: false,
        message: 'Extension pricing is not configured for this booking locality and duration',
        errors: [{ field: 'extended_duration', message: 'Pricing configuration not found' }],
      });
    }

    const options = parseExtendOptions(durationRow.extendDetails);
    const matchedOption = options.find((o) => o.durationMinutes === dto.extended_duration);
    if (!matchedOption) {
      throw new BadRequestException({
        success: false,
        message: `Invalid extended_duration: ${dto.extended_duration} minutes is not available for this booking`,
        errors: [
          {
            field: 'extended_duration',
            message: 'Requested extension duration is not supported',
          },
        ],
      });
    }

    // 3. Calculate GST using the exact same formula as regular bookings
    const pricingBase = computeTaxBreakdown(matchedOption.pricePaise, durationRow.govtTax);
    const pricing: ComputedExtensionPricing = {
      ...pricingBase,
      durationMinutes: matchedOption.durationMinutes,
    };

    const requestedAmountPaise = parseInrToPaise(dto.extended_amount);
    if (requestedAmountPaise === null || requestedAmountPaise !== pricing.basePaise) {
      const expectedStr = formatPaiseToDecimal(pricing.basePaise);
      throw new BadRequestException({
        success: false,
        message: `Invalid extended_amount: expected ${expectedStr}`,
        errors: [{ field: 'extended_amount', message: `Expected ${expectedStr}` }],
      });
    }

    // 4. Check ONLY the currently assigned expert's availability for the additional duration
    const expertFree = await this.isAssignedExpertAvailable(
      this.prisma,
      eligible,
      pricing.durationMinutes,
    );
    if (!expertFree) {
      throw new ConflictException({
        success: false,
        message: 'The currently assigned expert is not available for the extended duration',
        errors: [
          {
            field: 'expert_id',
            message: 'Currently assigned expert is unavailable for the requested extension',
          },
        ],
      });
    }

    const extension = this.buildExtensionSlot(eligible, pricing.durationMinutes);
    const conflicts = await this.prisma.$queryRaw<{ conflict: number }[]>(
      bufferConflictSql(eligible.expertId, eligible.bookingId, eligible.requestedAt, extension.slot.end),
    );
    if (conflicts.length > 0) {
      throw new ConflictException({
        success: false,
        message: 'This extension is too close to the expert\'s next booking',
        errors: [{ field: 'extended_duration', message: 'A 15-minute buffer is required' }],
      });
    }

    const baseDecimal = formatPaiseToDecimal(pricing.basePaise);
    const cgstDecimal = formatPaiseToDecimal(pricing.cgstPaise);
    const sgstDecimal = formatPaiseToDecimal(pricing.sgstPaise);
    const igstDecimal = formatPaiseToDecimal(pricing.igstPaise);
    const totalPaiseNum = Number(pricing.totalPaise);

    // 5. Handle existing initiated extension order safely (outside DB lock)
    if (previousStatusLower === STATUS_INITIATED && previousOrderId) {
      const existingOrder = await this.razorpayService.fetchOrder(previousOrderId);
      const existingStatus = normalizeStr(existingOrder.status).toLowerCase();

      if (existingStatus === 'paid') {
        throw new ConflictException({
          success: false,
          message:
            'Extension payment has already been paid for this order. Please verify the payment.',
          errors: [],
        });
      }

      const existingDurationNote = Number(existingOrder.notes?.extended_duration_minutes ?? 0);
      const orderIsReusable =
        (existingStatus === 'created' || existingStatus === 'attempted') &&
        existingOrder.currency.toUpperCase() === 'INR' &&
        BigInt(existingOrder.amountPaise) === pricing.totalPaise &&
        (existingDurationNote === 0 || existingDurationNote === pricing.durationMinutes);

      if (orderIsReusable) {
        return {
          success: true,
          message: 'Extension payment initiated successfully',
          data: {
            booking_id: eligible.bookingId,
            expert_id: eligible.expertId,
            is_extended: 'extended_initiated',
            extended_amount: paiseToNumber(pricing.basePaise),
            extended_duration: pricing.durationMinutes,
            extended_cgst: paiseToNumber(pricing.cgstPaise),
            extended_sgst: paiseToNumber(pricing.sgstPaise),
            extended_igst: paiseToNumber(pricing.igstPaise),
            razorpay_order_id: existingOrder.id,
            razorpay_key_id: this.razorpayService.getKeyId(),
            amount: existingOrder.amountPaise,
            currency: existingOrder.currency,
            payment_status: existingOrder.status || 'created',
          },
        };
      }

      // Check that no captured/authorized payment exists before replacing an unpaid order
      const existingPayments = await this.razorpayService.fetchOrderPayments(previousOrderId);
      const hasActivePayment = existingPayments.some((p) => {
        const st = normalizeStr(p.status).toLowerCase();
        return st === 'captured' || st === 'authorized';
      });
      if (hasActivePayment) {
        throw new ConflictException({
          success: false,
          message:
            'A payment already exists for the initiated extension order. Please verify the existing payment.',
          errors: [],
        });
      }
    }

    // 6. Concurrency-safe atomic claim (does NOT hold DB lock during Razorpay call)
    const claimed = await this.prisma.$queryRaw<{ bookingId: string }[]>(Prisma.sql`
      UPDATE public.nest_bookings
      SET is_extended = ${CLAIM_STATUS_INITIATING},
          updated_by = ${authUserId},
          updated_at = NOW()
      WHERE booking_id = ${eligible.bookingId}::uuid
        AND user_id = ${authUserId}
        AND expert_id = ${eligible.expertId}
        AND COALESCE(is_extended, '') <> ${STATUS_PAID}
        AND COALESCE(is_extended, '') <> ${STATUS_PAYMENT_REVIEW}
        AND COALESCE(EXTRACT(EPOCH FROM extended_duration), 0) = 0
        AND (
          (
            ${previousStatusLower} = ${STATUS_INITIATED}
            AND LOWER(TRIM(COALESCE(is_extended, ''))) = ${STATUS_INITIATED}
            AND COALESCE(extended_razorpay_order_id, '') = ${previousOrderId ?? ''}
          )
          OR (
            ${previousStatusLower} <> ${STATUS_INITIATED}
            AND (
              COALESCE(TRIM(is_extended), '') = ''
              OR (
                LOWER(TRIM(COALESCE(is_extended, ''))) = ${CLAIM_STATUS_INITIATING}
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
        message: 'Extension payment initiation is already in progress or booking state changed. Please retry.',
        errors: [],
      });
    }

    // 7. Create Razorpay order outside any DB lock
    let createdOrder;
    try {
      createdOrder = await this.razorpayService.createOrder({
        amountPaise: totalPaiseNum,
        currency: 'INR',
        receipt: buildExtendReceipt(eligible.bookingId),
        notes: {
          booking_id: eligible.bookingId,
          expert_id: eligible.expertId,
          purpose: 'booking_extension',
          extended_duration_minutes: String(pricing.durationMinutes),
          extended_amount: baseDecimal,
          extended_cgst: cgstDecimal,
          extended_sgst: sgstDecimal,
          extended_igst: igstDecimal,
        },
      });
    } catch (err) {
      await this.revertInitiationClaim(
        eligible.bookingId,
        authUserId,
        previousIsExtended,
        previousOrderId,
        previousAmount,
        previousCgst,
        previousSgst,
        previousIgst,
      );
      throw err;
    }

    // 8. Persist initiation fields (do NOT update extended_duration, extended_payment_id, expert_id, or accept_extended)
    try {
      const updated = await this.prisma.$queryRaw<{ bookingId: string }[]>(Prisma.sql`
        UPDATE public.nest_bookings
        SET extended_amount = ${baseDecimal}::numeric,
            extended_cgst = ${cgstDecimal}::numeric,
            extended_sgst = ${sgstDecimal}::numeric,
            extended_igst = ${igstDecimal}::numeric,
            extended_razorpay_order_id = ${createdOrder.orderId},
            is_extended = ${STATUS_INITIATED},
            updated_by = ${authUserId},
            updated_at = NOW()
        WHERE booking_id = ${eligible.bookingId}::uuid
          AND user_id = ${authUserId}
          AND LOWER(TRIM(COALESCE(is_extended, ''))) = ${CLAIM_STATUS_INITIATING}
        RETURNING booking_id::text AS "bookingId"
      `);

      if (updated.length === 0) {
        this.logger.error(
          `Extension order created (order=${createdOrder.orderId}) for booking=${eligible.bookingId}, but conditional DB update returned 0 rows.`,
        );
        throw new InternalServerErrorException({
          success: false,
          message: 'Unable to save extension payment order details. Please try again.',
          errors: [],
        });
      }
    } catch (dbErr) {
      this.logger.error(
        `DB update failed after creating extension order=${createdOrder.orderId} for booking=${eligible.bookingId}: ${dbErr instanceof Error ? dbErr.message : String(dbErr)
        }`,
      );
      await this.revertInitiationClaim(
        eligible.bookingId,
        authUserId,
        previousIsExtended,
        previousOrderId,
        previousAmount,
        previousCgst,
        previousSgst,
        previousIgst,
      );
      if (dbErr instanceof InternalServerErrorException) {
        throw dbErr;
      }
      throw new InternalServerErrorException({
        success: false,
        message: 'Unable to finalize extension payment initiation right now. Please try again.',
        errors: [],
      });
    }

    return {
      success: true,
      message: 'Extension payment initiated successfully',
      data: {
        booking_id: eligible.bookingId,
        expert_id: eligible.expertId,
        is_extended: 'extended_initiated',
        extended_amount: paiseToNumber(pricing.basePaise),
        extended_duration: pricing.durationMinutes,
        extended_cgst: paiseToNumber(pricing.cgstPaise),
        extended_sgst: paiseToNumber(pricing.sgstPaise),
        extended_igst: paiseToNumber(pricing.igstPaise),
        razorpay_order_id: createdOrder.orderId,
        razorpay_key_id: this.razorpayService.getKeyId(),
        amount: createdOrder.amount,
        currency: createdOrder.currency,
        payment_status: 'created',
      },
    };
  }

  /* ================================================================== */
  /* API 2: POST /verify-extend-booking-payment                         */
  /* ================================================================== */

  async verifyExtendBookingPayment(
    authUserId: string,
    dto: VerifyExtendBookingPaymentDto,
  ): Promise<VerifyExtendBookingPaymentResponse> {
    // 1. Pre-check booking state outside DB transaction
    const booking = await this.fetchBookingForExtension(this.prisma, dto.booking_id, false);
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
        message: 'You are not authorized to verify extension payment for this booking',
        errors: [],
      });
    }

    const storedOrderId = normalizeStr(booking.extendedRazorpayOrderId);
    const storedStatus = normalizeStr(booking.isExtended).toLowerCase();
    const storedPaymentId = normalizeStr(booking.extendedPaymentId);
    const storedBasePaise = parseInrToPaise(normalizeStr(booking.extendedAmount) || '0') ?? 0n;
    const storedCgstPaise = parseInrToPaise(normalizeStr(booking.extendedCgst) || '0') ?? 0n;
    const storedSgstPaise = parseInrToPaise(normalizeStr(booking.extendedSgst) || '0') ?? 0n;
    const storedIgstPaise = parseInrToPaise(normalizeStr(booking.extendedIgst) || '0') ?? 0n;
    const storedTotalPaise = storedBasePaise + storedCgstPaise + storedSgstPaise + storedIgstPaise;

    if (!storedOrderId || storedOrderId !== dto.razorpay_order_id) {
      throw new BadRequestException({
        success: false,
        message: 'razorpay_order_id does not match the booking extension order',
        errors: [{ field: 'razorpay_order_id', message: 'Order ID mismatch' }],
      });
    }

    if (storedTotalPaise <= 0n) {
      throw new BadRequestException({
        success: false,
        message: 'Stored extension amount is invalid for this booking',
        errors: [{ field: 'booking_id', message: 'Invalid stored extension amount' }],
      });
    }

    // 2. Verify Razorpay HMAC-SHA256 signature using the stored order ID
    const isSignatureValid = this.razorpayService.verifySignature(
      storedOrderId,
      dto.razorpay_payment_id,
      dto.razorpay_signature,
    );
    if (!isSignatureValid) {
      this.logger.warn(
        `Invalid Razorpay extension signature rejected for booking=${booking.bookingId}`,
      );
      throw new BadRequestException({
        success: false,
        message: 'Invalid payment signature',
        errors: [{ field: 'razorpay_signature', message: 'Signature verification failed' }],
      });
    }

    // 3. Idempotent return for already-verified extension payment
    if (storedStatus === STATUS_PAID) {
      if (storedPaymentId && storedPaymentId !== dto.razorpay_payment_id) {
        throw new BadRequestException({
          success: false,
          message: 'Booking extension is already paid with a different payment ID',
          errors: [{ field: 'razorpay_payment_id', message: 'Payment ID mismatch' }],
        });
      }
      return {
        success: true,
        message: 'Booking extension payment already verified',
        data: {
          booking_id: booking.bookingId,
          expert_id: normalizeStr(booking.expertId),
          is_extended: 'extended_paid',
          extended_amount: paiseToNumber(storedBasePaise),
          extended_duration: booking.currentExtendedDurationMin,
          extended_payment_id: storedPaymentId || dto.razorpay_payment_id,
          extended_razorpay_order_id: storedOrderId,
          extended_cgst: paiseToNumber(storedCgstPaise),
          extended_sgst: paiseToNumber(storedSgstPaise),
          extended_igst: paiseToNumber(storedIgstPaise),
          payment_status: 'captured',
        },
      };
    }

    // Idempotent handling when captured payment was already saved for manual review/refund
    if (storedStatus === STATUS_PAYMENT_REVIEW) {
      if (storedPaymentId && storedPaymentId !== dto.razorpay_payment_id) {
        throw new BadRequestException({
          success: false,
          message: 'A different extension payment is already recorded for manual resolution',
          errors: [{ field: 'razorpay_payment_id', message: 'Payment ID mismatch' }],
        });
      }
      throw new ConflictException({
        success: false,
        message:
          'Payment was captured, but the assigned expert is no longer available for the extended duration. Your payment has been recorded for manual resolution or refund.',
        errors: [
          {
            field: 'expert_id',
            message: 'EXPERT_UNAVAILABLE_AFTER_PAYMENT',
          },
        ],
      });
    }

    if (storedStatus !== STATUS_INITIATED) {
      throw new BadRequestException({
        success: false,
        message: 'Booking extension payment has not been initiated',
        errors: [{ field: 'booking_id', message: 'Extension payment not in initiated state' }],
      });
    }

    // 4. Verify booking is still eligible before Razorpay network call
    const eligible = this.assertBookingEligible(booking, authUserId);

    // 5. Fetch live payment + order details from Razorpay OUTSIDE any DB transaction
    const [rzPayment, rzOrder] = await Promise.all([
      this.razorpayService.fetchPayment(dto.razorpay_payment_id),
      this.razorpayService.fetchOrder(storedOrderId),
    ]);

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
        message: 'Payment does not belong to the expected extension order',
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
    if (BigInt(rzPayment.amountPaise) !== storedTotalPaise) {
      throw new BadRequestException({
        success: false,
        message: 'Payment amount does not match expected extension amount including taxes',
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

    // 6. Determine extension duration (from immutable Razorpay order notes, fallback to nest_duration lookup)
    let extendedMinutes = parseOptionDurationMinutes(rzOrder.notes?.extended_duration_minutes);
    if (
      rzOrder.notes?.booking_id &&
      rzOrder.notes.booking_id !== eligible.bookingId
    ) {
      throw new BadRequestException({
        success: false,
        message: 'Razorpay order does not belong to this booking',
        errors: [{ field: 'razorpay_order_id', message: 'Order booking mismatch' }],
      });
    }
    if (extendedMinutes === null) {
      const durationRow = await this.fetchDurationPricingRow(
        this.prisma,
        eligible.locality,
        eligible.baseDurationMin,
      );
      const matched = durationRow
        ? parseExtendOptions(durationRow.extendDetails).find((o) => o.pricePaise === storedBasePaise)
        : undefined;
      if (!matched) {
        throw new UnprocessableEntityException({
          success: false,
          message: 'Unable to determine extension duration for the verified payment',
          errors: [{ field: 'booking_id', message: 'Extension duration could not be resolved' }],
        });
      }
      extendedMinutes = matched.durationMinutes;
    }

    const extensionSlot = this.buildExtensionSlot(eligible, extendedMinutes);
    const baseDecimal = formatPaiseToDecimal(storedBasePaise);
    const cgstDecimal = formatPaiseToDecimal(storedCgstPaise);
    const sgstDecimal = formatPaiseToDecimal(storedSgstPaise);
    const igstDecimal = formatPaiseToDecimal(storedIgstPaise);

    // 7. Atomically lock booking + slot + expert, recheck same expert availability, and persist
    let txOutcome:
      | { kind: 'paid'; alreadyProcessed: boolean; durationMinutes: number; paymentId: string; expertId: string }
      | { kind: 'expert_unavailable_after_payment' };

    try {
      txOutcome = await this.prisma.$transaction(
        async (tx) => {
          const locked = await this.fetchBookingForExtension(tx, eligible.bookingId, true);
          if (!locked) {
            throw new NotFoundException({
              success: false,
              message: 'Booking not found',
              errors: [],
            });
          }
          if (!locked.userId || locked.userId !== authUserId) {
            throw new ForbiddenException({
              success: false,
              message: 'You are not authorized to verify extension payment for this booking',
              errors: [],
            });
          }

          const lockedOrderId = normalizeStr(locked.extendedRazorpayOrderId);
          const lockedStatus = normalizeStr(locked.isExtended).toLowerCase();
          const lockedPaymentId = normalizeStr(locked.extendedPaymentId);

          if (!lockedOrderId || lockedOrderId !== dto.razorpay_order_id) {
            throw new BadRequestException({
              success: false,
              message: 'razorpay_order_id does not match the booking extension order',
              errors: [{ field: 'razorpay_order_id', message: 'Order ID mismatch' }],
            });
          }

          if (lockedStatus === STATUS_PAID) {
            if (lockedPaymentId && lockedPaymentId !== dto.razorpay_payment_id) {
              throw new BadRequestException({
                success: false,
                message: 'Booking extension is already paid with a different payment ID',
                errors: [{ field: 'razorpay_payment_id', message: 'Payment ID mismatch' }],
              });
            }
            return {
              kind: 'paid' as const,
              alreadyProcessed: true,
              durationMinutes: locked.currentExtendedDurationMin || extendedMinutes!,
              paymentId: lockedPaymentId || dto.razorpay_payment_id,
              expertId: normalizeStr(locked.expertId),
            };
          }

          if (lockedStatus === STATUS_PAYMENT_REVIEW) {
            return { kind: 'expert_unavailable_after_payment' as const };
          }

          if (lockedStatus !== STATUS_INITIATED) {
            throw new ConflictException({
              success: false,
              message: 'Extension payment state changed concurrently. Please retry verification.',
              errors: [],
            });
          }

          const lockedEligible = this.assertBookingEligible(locked, authUserId);

          // Same lock ordering as AssignExpertService to avoid double-booking / deadlocks
          const lockKey = `society_slot|${lockedEligible.societyId}|${extensionSlot.day}`;
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
          await tx.$queryRaw(Prisma.sql`
            SELECT id
            FROM public.expert_society_master
            WHERE expert_id = ${lockedEligible.expertId}
            ORDER BY id
            FOR UPDATE
          `);

          // Recheck ONLY the same currently assigned expert — never reassign
          const expertStillFree = await this.isAssignedExpertAvailable(
            tx,
            lockedEligible,
            extendedMinutes!,
          );

          const conflicts = await tx.$queryRaw<{ conflict: number }[]>(
            bufferConflictSql(lockedEligible.expertId, lockedEligible.bookingId,
              lockedEligible.requestedAt, extensionSlot.slot.end),
          );

          if (!expertStillFree || conflicts.length > 0) {
            // Preserve the captured payment safely for manual resolution/refund; do NOT set extended_duration or change expert_id
            await tx.$executeRaw(Prisma.sql`
              UPDATE public.nest_bookings
              SET extended_payment_id = ${dto.razorpay_payment_id},
                  is_extended = ${STATUS_PAYMENT_REVIEW},
                  updated_by = ${authUserId},
                  updated_at = NOW()
              WHERE booking_id = ${lockedEligible.bookingId}::uuid
                AND user_id = ${authUserId}
                AND extended_razorpay_order_id = ${lockedOrderId}
                AND LOWER(TRIM(COALESCE(is_extended, ''))) = ${STATUS_INITIATED}
            `);

            this.logger.error(
              `MANUAL_RESOLUTION_REQUIRED: Captured extension payment=${dto.razorpay_payment_id} ` +
              `(order=${lockedOrderId}, amountPaise=${storedTotalPaise.toString()}) for booking=${lockedEligible.bookingId}, ` +
              `but assigned expert=${lockedEligible.expertId} is no longer available for +${extendedMinutes}m.`,
            );

            return { kind: 'expert_unavailable_after_payment' as const };
          }

          // completed_time is the expected end once started; before that it stays NULL and is set at service start
          const updatedRows = await tx.$queryRaw<{ bookingId: string }[]>(Prisma.sql`
            UPDATE public.nest_bookings
            SET extended_amount = ${baseDecimal}::numeric,
                extended_cgst = ${cgstDecimal}::numeric,
                extended_sgst = ${sgstDecimal}::numeric,
                extended_igst = ${igstDecimal}::numeric,
                extended_duration = (${extendedMinutes}::int * interval '1 minute'),
                                completed_time = CASE WHEN lower(trim(COALESCE(status_label, ''))) = 'ongoing' THEN
                                   COALESCE(completed_time, started_time + duration)
                                   + (${extendedMinutes}::int * interval '1 minute')
                                 ELSE completed_time END,
                accept_extended = false,
                extended_payment_id = ${dto.razorpay_payment_id},
                is_extended = ${STATUS_PAID},
                updated_by = ${authUserId},
                updated_at = NOW()
            WHERE booking_id = ${lockedEligible.bookingId}::uuid
              AND user_id = ${authUserId}
              AND expert_id = ${lockedEligible.expertId}
              AND extended_razorpay_order_id = ${lockedOrderId}
              AND LOWER(TRIM(COALESCE(is_extended, ''))) = ${STATUS_INITIATED}
            RETURNING booking_id::text AS "bookingId"
          `);

          if (updatedRows.length === 0) {
            throw new ConflictException({
              success: false,
              message: 'Extension payment state changed concurrently. Please retry verification.',
              errors: [],
            });
          }

          return {
            kind: 'paid' as const,
            alreadyProcessed: false,
            durationMinutes: extendedMinutes!,
            paymentId: dto.razorpay_payment_id,
            expertId: lockedEligible.expertId,
          };
        },
        { timeout: 15000 },
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new BadRequestException({
          success: false,
          message: 'Payment ID is already associated with another booking extension',
          errors: [{ field: 'razorpay_payment_id', message: 'Duplicate payment ID' }],
        });
      }
      throw err;
    }

    if (txOutcome.kind === 'expert_unavailable_after_payment') {
      throw new ConflictException({
        success: false,
        message:
          'Payment was captured, but the assigned expert is no longer available for the extended duration. Your payment has been recorded for manual resolution or refund.',
        errors: [
          {
            field: 'expert_id',
            message: 'EXPERT_UNAVAILABLE_AFTER_PAYMENT',
          },
        ],
      });
    }

    // Fire-and-forget confirmation notifications strictly AFTER extension payment verification commits
    if (!txOutcome.alreadyProcessed) {
      const durationLabel = `${txOutcome.durationMinutes} mins`;
      void this.notifications.sendToCustomer(
        authUserId,
        {
          title: 'Service Extended',
          body: `Your service has been successfully extended by ${durationLabel}.`,
          data: {
            type: 'SERVICE_EXTENDED',
            bookingId: eligible.bookingId,
            booking_id: eligible.bookingId,
            extended_duration: String(txOutcome.durationMinutes),
            screen: 'booking_details',
          },
        },
        { key: `ext_confirmed:customer:${eligible.bookingId}`, ttlSeconds: 7 * 24 * 60 * 60 },
      );
      void this.notifications.sendToExpert(
        txOutcome.expertId,
        {
          title: 'Job Extended',
          body: `The customer's service has been extended by ${durationLabel}.`,
          data: {
            type: 'JOB_EXTENDED',
            bookingId: eligible.bookingId,
            booking_id: eligible.bookingId,
            expert_id: txOutcome.expertId,
            extended_duration: String(txOutcome.durationMinutes),
            screen: 'job_details',
          },
        },
        { key: `ext_confirmed:expert:${eligible.bookingId}`, ttlSeconds: 7 * 24 * 60 * 60 },
      );
    }

    return {
      success: true,
      message: txOutcome.alreadyProcessed
        ? 'Booking extension payment already verified'
        : 'Booking extension payment verified successfully',
      data: {
        booking_id: eligible.bookingId,
        expert_id: txOutcome.expertId,
        is_extended: 'extended_paid',
        extended_amount: paiseToNumber(storedBasePaise),
        extended_duration: txOutcome.durationMinutes,
        extended_payment_id: txOutcome.paymentId,
        extended_razorpay_order_id: storedOrderId,
        extended_cgst: paiseToNumber(storedCgstPaise),
        extended_sgst: paiseToNumber(storedSgstPaise),
        extended_igst: paiseToNumber(storedIgstPaise),
        payment_status: 'captured',
      },
    };
  }
}