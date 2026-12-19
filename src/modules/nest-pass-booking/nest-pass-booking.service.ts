import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RazorpayService } from '../razorpay/razorpay.service';
import type {
  InitiatePassBookingDto,
  VerifyPassBookingDto,
} from './nest-pass-booking.schema';
import type {
  InitiatePassBookingData,
  PassBookingDetails,
  VerifyPassBookingData,
} from './nest-pass-booking.types';

const DUPLICATE_PENDING_WINDOW_MINUTES = 15;

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const toPaise = (rupees: number): number => Math.round((rupees + Number.EPSILON) * 100);
const moneyMatches = (a: number, b: number): boolean => Math.abs(a - b) <= 0.01;
const str = (v: string | null | undefined): string =>
  v === null || v === undefined ? '' : String(v);
const num = (v: number | null | undefined): number => {
  if (v === null || v === undefined) return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const iso = (d: Date | string | null | undefined): string => {
  if (!d) return '';
  if (d instanceof Date) return Number.isNaN(d.getTime()) ? '' : d.toISOString();
  const parsed = new Date(d);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString();
};

/** "02:00:00" | "90" | "60 mins" | "1.5 hr" -> minutes. null when unreadable. */
const parseDurationMinutes = (raw: string | null | undefined): number | null => {
  if (!raw) return null;
  const text = raw.trim();
  const hhmm = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (hhmm) return Number(hhmm[1]) * 60 + Number(hhmm[2]);
  const numMatch = text.match(/(\d+(?:\.\d+)?)/);
  if (!numMatch) return null;
  const n = Number(numMatch[1]);
  return /h/i.test(text) ? Math.round(n * 60) : Math.round(n);
};

/** Formats a Date as DDMMYYYY in Indian Standard Time (Asia/Kolkata). */
export const formatIstDDMMYYYY = (now: Date = new Date()): string => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(now);
  const day = parts.find((p) => p.type === 'day')?.value ?? '';
  const month = parts.find((p) => p.type === 'month')?.value ?? '';
  const year = parts.find((p) => p.type === 'year')?.value ?? '';
  return `${day}${month}${year}`;
};

/**
 * Generates a daily sequential NEST Pass booking_id in IST: HN-DDMMYYYY-001.
 * Uses a transaction-level PostgreSQL advisory lock so concurrent requests never collide.
 * Pads to at least 3 digits and naturally expands beyond 999 (e.g. HN-19122026-1000).
 */
export async function generatePassBookingId(
  tx: Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>,
  now: Date = new Date(),
): Promise<string> {
  const ddmmyyyy = formatIstDDMMYYYY(now);
  const prefix = `HN-${ddmmyyyy}-`;
  const likePattern = `${prefix}%`;
  const seqRegex = `^HN-${ddmmyyyy}-([0-9]+)$`;
  const lockKey = `nestpass_id|${ddmmyyyy}`;

  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`,
  );

  const rows = await tx.$queryRaw<{ lastSeq: number }[]>(Prisma.sql`
    SELECT COALESCE(
      MAX(substring(booking_id FROM ${seqRegex})::int),
      0
    )::int AS "lastSeq"
    FROM public.nestpass_booking
    WHERE booking_id LIKE ${likePattern}
  `);

  const nextSeq = (rows[0]?.lastSeq ?? 0) + 1;
  return `${prefix}${String(nextSeq).padStart(3, '0')}`;
}

interface NestPassRow {
  passId: string;
  areaName: string | null;
  totalVisits: number | null;
  price: number;
  mrp: number | null;
  expertMobilityFee: number | null;
  platformFee: number | null;
  governmentTax: number | null;
  maximumSellingCount: number | null;
  validityDays: number | null;
  duration: string | null;
  status: boolean;
  expiryDate: Date | null;
}

interface PassBookingDbRow {
  tableId: string | null;
  bookingId: string;
  userId: string;
  passId: string;
  status: boolean;
  totalVisits: number | null;
  remainingVisits: number | null;
  completedVisits: number;
  duration: string | null;
  validityDays: number | null;
  expiredOn: Date | null;
  basePrice: number;
  paidAmount: number;
  capturedAmount: number | null;
  expertMobilityFee: number | null;
  platformFee: number | null;
  govtTax: number | null;
  walletUsage: number;
  walletHeld: number;
  walletDeductionFailed: boolean;
  paymentMethod: string | null;
  razorpayOrderId: string | null;
  paidOn: Date | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const PASS_BOOKING_SELECT = Prisma.sql`
  table_id::text                           AS "tableId",
  booking_id                               AS "bookingId",
  user_id                                  AS "userId",
  pass_id                                  AS "passId",
  status,
  total_visits                             AS "totalVisits",
  remaining_visits                         AS "remainingVisits",
  completed_visits                         AS "completedVisits",
  duration,
  validity_days                            AS "validityDays",
  expired_on                               AS "expiredOn",
  base_price::float8                       AS "basePrice",
  paid_amount::float8                      AS "paidAmount",
  captured_amount::float8                  AS "capturedAmount",
  COALESCE(expert_mobility_fee, 0)::float8 AS "expertMobilityFee",
  COALESCE(platform_fee, 0)::float8        AS "platformFee",
  COALESCE(govt_tax, 0)::float8            AS "govtTax",
  wallet_usage::float8                     AS "walletUsage",
  wallet_held::float8                      AS "walletHeld",
  wallet_deduction_failed                  AS "walletDeductionFailed",
  payment_method                           AS "paymentMethod",
  razorpay_order_id                        AS "razorpayOrderId",
  paid_on                                  AS "paidOn",
  created_by                               AS "createdBy",
  updated_by                               AS "updatedBy",
  created_at                               AS "createdAt",
  updated_at                               AS "updatedAt"
`;

function mapPassBookingRow(
  row: PassBookingDbRow,
  mrpRupees: number,
  razorpayPaymentId = '',
): PassBookingDetails {
  return {
    table_id: str(row.tableId),
    booking_id: str(row.bookingId),
    user_id: str(row.userId),
    pass_id: str(row.passId),
    status: row.status === true,
    total_visits: num(row.totalVisits),
    remaining_visits: num(row.remainingVisits),
    completed_visits: num(row.completedVisits),
    duration: str(row.duration),
    validity_days: num(row.validityDays),
    expired_on: iso(row.expiredOn),
    mrp: round2(num(mrpRupees)),
    selling_price: round2(num(row.basePrice)),
    base_price: round2(num(row.basePrice)),
    paid_amount: round2(num(row.paidAmount)),
    captured_amount: round2(num(row.capturedAmount)),
    expert_mobility_fee: round2(num(row.expertMobilityFee)),
    platform_fee: round2(num(row.platformFee)),
    govt_tax: round2(num(row.govtTax)),
    wallet_usage: round2(num(row.walletUsage)),
    wallet_held: round2(num(row.walletHeld)),
    wallet_deduction_failed: row.walletDeductionFailed === true,
    payment_method: str(row.paymentMethod),
    razorpay_order_id: str(row.razorpayOrderId),
    razorpay_payment_id: str(razorpayPaymentId),
    paid_on: iso(row.paidOn),
    created_by: str(row.createdBy),
    updated_by: str(row.updatedBy),
    created_at: iso(row.createdAt),
    updated_at: iso(row.updatedAt),
  };
}

@Injectable()
export class NestPassBookingService {
  private readonly logger = new Logger(NestPassBookingService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RazorpayService) private readonly razorpayService: RazorpayService,
  ) {}

  /* ================================================================ */
  /* POST /initiate-pass-booking                                       */
  /* ================================================================ */
  async initiatePassBooking(
    authUserId: string,
    dto: InitiatePassBookingDto,
  ): Promise<InitiatePassBookingData> {
    // 1. Fail early if Razorpay credentials are missing (before any DB write)
    this.razorpayService.assertConfigured();

    // 2. Reject unsupported wallet usage / hold / deduction
    const requestsWalletDeduction =
      dto.wallet_deduction === true ||
      (typeof dto.wallet_deduction === 'number' && dto.wallet_deduction > 0);
    if (dto.wallet_usage > 0 || dto.wallet_held > 0 || requestsWalletDeduction) {
      throw new BadRequestException({
        success: false,
        message: 'Wallet payment is not available yet',
        errors: [
          {
            field: dto.wallet_held > 0 ? 'wallet_held' : requestsWalletDeduction ? 'wallet_deduction' : 'wallet_usage',
            message: 'Wallet payment is not available yet',
          },
        ],
      });
    }

    // 3. Validate user, pass, existing active pass, and total sold count in parallel
    const [userRows, passRows, activeUserPassRows, soldCountRows] = await Promise.all([
      this.prisma.$queryRaw<{ userId: string; status: boolean }[]>(Prisma.sql`
        SELECT "userId", status
        FROM public.user_masters
        WHERE "userId" = ${authUserId}
        LIMIT 1
      `),
      this.prisma.$queryRaw<NestPassRow[]>(Prisma.sql`
        SELECT pass_id                        AS "passId",
               area_name                      AS "areaName",
               total_visits                   AS "totalVisits",
               price::float8                  AS price,
               mrp::float8                    AS mrp,
               expert_mobility_fee::float8    AS "expertMobilityFee",
               platform_fee::float8           AS "platformFee",
               government_tax::float8         AS "governmentTax",
               maximum_selling_count          AS "maximumSellingCount",
               validity_days                  AS "validityDays",
               duration::text                 AS duration,
               status,
               expiry_date                    AS "expiryDate"
        FROM public.nest_pass
        WHERE pass_id = ${dto.pass_id}
        LIMIT 1
      `),
      this.prisma.$queryRaw<{ bookingId: string }[]>(Prisma.sql`
        SELECT booking_id AS "bookingId"
        FROM public.nestpass_booking
        WHERE user_id = ${authUserId}
          AND pass_id = ${dto.pass_id}
          AND status = true
          AND (expired_on IS NULL OR expired_on > NOW())
          AND COALESCE(remaining_visits, 0) > 0
        LIMIT 1
      `),
      this.prisma.$queryRaw<{ total: number }[]>(Prisma.sql`
        SELECT count(*)::int AS total
        FROM public.nestpass_booking
        WHERE pass_id = ${dto.pass_id}
          AND status = true
      `),
    ]);

    const user = userRows[0];
    if (!user) {
      throw new NotFoundException({
        success: false,
        message: 'User not found',
        errors: [],
      });
    }
    if (!user.status) {
      throw new ForbiddenException({
        success: false,
        message: 'User account is inactive',
        errors: [],
      });
    }

    const pass = passRows[0];
    if (!pass) {
      throw new NotFoundException({
        success: false,
        message: 'Pass not found',
        errors: [{ field: 'pass_id', message: 'Invalid pass_id' }],
      });
    }
    if (!pass.status) {
      throw new BadRequestException({
        success: false,
        message: 'Selected pass is inactive',
        errors: [{ field: 'pass_id', message: 'Pass is inactive' }],
      });
    }
    if (pass.expiryDate && pass.expiryDate.getTime() <= Date.now()) {
      throw new BadRequestException({
        success: false,
        message: 'Selected pass has expired and is no longer available for purchase',
        errors: [{ field: 'pass_id', message: 'Pass sale expired' }],
      });
    }
    if (activeUserPassRows.length > 0) {
      throw new ConflictException({
        success: false,
        message: 'You already have an active pass for this plan',
        errors: [{ field: 'pass_id', message: 'Pass already active' }],
      });
    }

    const soldCount = soldCountRows[0]?.total ?? 0;
    if (
      pass.maximumSellingCount !== null &&
      pass.maximumSellingCount > 0 &&
      soldCount >= pass.maximumSellingCount
    ) {
      throw new BadRequestException({
        success: false,
        message: 'This pass has reached its maximum selling limit',
        errors: [{ field: 'pass_id', message: 'Maximum selling limit reached' }],
      });
    }

    // 4. Compute authoritative pass pricing & metadata from public.nest_pass
    const expectedSellingPrice = round2(Number(pass.price ?? 0));
    const expectedMrp = round2(Number(pass.mrp ?? pass.price ?? 0));
    const expectedMobilityFee = round2(Number(pass.expertMobilityFee ?? 0));
    const expectedPlatformFee = round2(Number(pass.platformFee ?? 0));
    const taxRatePct = Number(pass.governmentTax ?? 0);
    const expectedGovtTax = round2(expectedSellingPrice * (taxRatePct / 100));
    const expectedTotalVisits = pass.totalVisits ?? 0;
    const expectedValidityDays = pass.validityDays ?? 0;
    const expectedDuration = pass.duration?.trim() || null;

    // Validate client-supplied values when provided
    if (dto.mrp !== undefined && !moneyMatches(dto.mrp, expectedMrp)) {
      throw new BadRequestException({
        success: false,
        message: `Invalid mrp: expected ${expectedMrp}`,
        errors: [{ field: 'mrp', message: `Expected ${expectedMrp}` }],
      });
    }
    if (dto.selling_price !== undefined && !moneyMatches(dto.selling_price, expectedSellingPrice)) {
      throw new BadRequestException({
        success: false,
        message: `Invalid selling_price: expected ${expectedSellingPrice}`,
        errors: [{ field: 'selling_price', message: `Expected ${expectedSellingPrice}` }],
      });
    }
    if (
      dto.expert_mobility_fee !== undefined &&
      !moneyMatches(dto.expert_mobility_fee, expectedMobilityFee)
    ) {
      throw new BadRequestException({
        success: false,
        message: `Invalid expert_mobility_fee: expected ${expectedMobilityFee}`,
        errors: [{ field: 'expert_mobility_fee', message: `Expected ${expectedMobilityFee}` }],
      });
    }
    if (dto.platform_fee !== undefined && !moneyMatches(dto.platform_fee, expectedPlatformFee)) {
      throw new BadRequestException({
        success: false,
        message: `Invalid platform_fee: expected ${expectedPlatformFee}`,
        errors: [{ field: 'platform_fee', message: `Expected ${expectedPlatformFee}` }],
      });
    }
    if (dto.govt_tax !== undefined && !moneyMatches(dto.govt_tax, expectedGovtTax)) {
      throw new BadRequestException({
        success: false,
        message: `Invalid govt_tax: expected ${expectedGovtTax}`,
        errors: [{ field: 'govt_tax', message: `Expected ${expectedGovtTax}` }],
      });
    }
    if (dto.total_visits !== undefined && dto.total_visits !== expectedTotalVisits) {
      throw new BadRequestException({
        success: false,
        message: `Invalid total_visits: expected ${expectedTotalVisits}`,
        errors: [{ field: 'total_visits', message: `Expected ${expectedTotalVisits}` }],
      });
    }
    if (dto.validity_days !== undefined && dto.validity_days !== expectedValidityDays) {
      throw new BadRequestException({
        success: false,
        message: `Invalid validity_days: expected ${expectedValidityDays}`,
        errors: [{ field: 'validity_days', message: `Expected ${expectedValidityDays}` }],
      });
    }
    if (dto.duration !== undefined && expectedDuration !== null) {
      const suppliedMins = parseDurationMinutes(dto.duration);
      const expectedMins = parseDurationMinutes(expectedDuration);
      if (
        (suppliedMins !== null && expectedMins !== null && suppliedMins !== expectedMins) ||
        ((suppliedMins === null || expectedMins === null) &&
          dto.duration.trim().toLowerCase() !== expectedDuration.toLowerCase())
      ) {
        throw new BadRequestException({
          success: false,
          message: `Invalid duration: expected ${expectedDuration}`,
          errors: [{ field: 'duration', message: `Expected ${expectedDuration}` }],
        });
      }
    }

    const payablePaise =
      toPaise(expectedSellingPrice) +
      toPaise(expectedMobilityFee) +
      toPaise(expectedPlatformFee) +
      toPaise(expectedGovtTax);

    if (payablePaise >= 1 && payablePaise <= 99) {
      throw new BadRequestException({
        success: false,
        message: 'Payable amount must be ₹0 or at least ₹1.00 (100 paise) for Razorpay',
        errors: [],
      });
    }

    const paidAmountRupees = payablePaise / 100;
    const paymentMethod = dto.payment_method ?? (payablePaise === 0 ? 'free' : 'razorpay');
    const lockKey = `pass_booking|${authUserId}|${pass.passId}`;

    // 5. Transactional duplicate check & insert (status = false, expired_on = NULL)
    const txResult = await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`,
        );

        const existingRows = await tx.$queryRaw<PassBookingDbRow[]>(Prisma.sql`
          SELECT ${PASS_BOOKING_SELECT}
          FROM public.nestpass_booking
          WHERE user_id = ${authUserId}
            AND pass_id = ${pass.passId}
            AND status = false
            AND paid_on IS NULL
            AND wallet_deduction_failed = false
            AND created_at >= NOW() - (${DUPLICATE_PENDING_WINDOW_MINUTES}::int * interval '1 minute')
          ORDER BY created_at DESC
          LIMIT 1
        `);

        const existing = existingRows[0];
        if (existing && toPaise(existing.paidAmount) === payablePaise) {
          return {
            row: existing,
            reused: true,
          };
        }

        const newBookingId = await generatePassBookingId(tx);
        const insertedRows = await tx.$queryRaw<PassBookingDbRow[]>(Prisma.sql`
          INSERT INTO public.nestpass_booking (
            booking_id,
            user_id,
            pass_id,
            status,
            total_visits,
            remaining_visits,
            completed_visits,
            expired_on,
            paid_amount,
            base_price,
            paid_on,
            razorpay_order_id,
            duration,
            wallet_usage,
            validity_days,
            payment_method,
            captured_amount,
            wallet_deduction_failed,
            wallet_held,
            created_by,
            updated_by,
            expert_mobility_fee,
            platform_fee,
            govt_tax
          ) VALUES (
            ${newBookingId},
            ${authUserId},
            ${pass.passId},
            false,
            ${expectedTotalVisits}::int,
            ${expectedTotalVisits}::int,
            0,
            NULL,
            ${paidAmountRupees}::numeric,
            ${expectedSellingPrice}::numeric,
            NULL,
            NULL,
            ${expectedDuration},
            0,
            ${expectedValidityDays}::int,
            ${paymentMethod},
            NULL,
            false,
            0,
            ${authUserId},
            ${authUserId},
            ${expectedMobilityFee}::numeric,
            ${expectedPlatformFee}::numeric,
            ${expectedGovtTax}::numeric
          )
          RETURNING ${PASS_BOOKING_SELECT}
        `);

        return {
          row: insertedRows[0],
          reused: false,
        };
      },
      { maxWait: 10000, timeout: 15000 },
    );

    const pendingRow = txResult.row;
    const mappedPending = mapPassBookingRow(pendingRow, expectedMrp);

    // 6. If payable amount is 0, no Razorpay order is needed (status stays false until explicitly handled)
    if (payablePaise === 0) {
      return {
        ...mappedPending,
        payment_required: false,
        razorpay_key_id: '',
        amount: 0,
        currency: 'INR',
      };
    }

    // Return existing Razorpay order idempotently on duplicate initiation
    if (pendingRow.razorpayOrderId) {
      return {
        ...mappedPending,
        payment_required: true,
        razorpay_order_id: str(pendingRow.razorpayOrderId),
        razorpay_key_id: str(this.razorpayService.getKeyId()),
        amount: payablePaise,
        currency: 'INR',
      };
    }

    // 7. Create Razorpay order OUTSIDE the DB transaction
    const receiptSource = (pendingRow.tableId ?? pendingRow.bookingId).replace(/-/g, '');
    const receipt = `np_${receiptSource.slice(0, 32)}`;
    const orderResult = await this.razorpayService.createOrder({
      amountPaise: payablePaise,
      currency: 'INR',
      receipt,
      notes: {
        table_id: str(pendingRow.tableId),
        booking_id: str(pendingRow.bookingId),
        pass_id: str(pass.passId),
        type: 'nest_pass',
      },
    });

    // 8. Store Razorpay order ID in public.nestpass_booking.razorpay_order_id
    const updatedRows = await this.prisma.$queryRaw<PassBookingDbRow[]>(Prisma.sql`
      UPDATE public.nestpass_booking
      SET razorpay_order_id = ${orderResult.orderId},
          updated_by = ${authUserId},
          updated_at = NOW()
      WHERE booking_id = ${pendingRow.bookingId}
        AND status = false
      RETURNING ${PASS_BOOKING_SELECT}
    `);

    const savedRow = updatedRows[0] ?? { ...pendingRow, razorpayOrderId: orderResult.orderId };
    return {
      ...mapPassBookingRow(savedRow, expectedMrp, ''),
      payment_required: true,
      razorpay_order_id: str(orderResult.orderId),
      razorpay_key_id: str(this.razorpayService.getKeyId()),
      amount: payablePaise,
      currency: 'INR',
    };
  }

  /* ================================================================ */
  /* POST /verify-pass-booking                                         */
  /* ================================================================ */
  async verifyPassBooking(
    authUserId: string,
    dto: VerifyPassBookingDto,
  ): Promise<VerifyPassBookingData> {
    // 1. Lookup pass booking by table_id
    const bookingRows = await this.prisma.$queryRaw<PassBookingDbRow[]>(Prisma.sql`
      SELECT ${PASS_BOOKING_SELECT}
      FROM public.nestpass_booking
      WHERE table_id = ${dto.table_id}::uuid
      LIMIT 1
    `);

    const booking = bookingRows[0];
    if (!booking) {
      throw new NotFoundException({
        success: false,
        message: 'Pass booking not found',
        errors: [{ field: 'table_id', message: 'Pass booking not found' }],
      });
    }

    // 2. Ownership check
    if (booking.userId !== authUserId) {
      throw new ForbiddenException({
        success: false,
        message: 'Pass booking does not belong to authenticated user',
        errors: [{ field: 'table_id', message: 'Forbidden for this pass booking' }],
      });
    }

    // 3. Stored Razorpay order ID check
    if (!booking.razorpayOrderId || booking.razorpayOrderId !== dto.razorpay_order_id) {
      throw new BadRequestException({
        success: false,
        message: 'razorpay_order_id does not match pass booking',
        errors: [{ field: 'razorpay_order_id', message: 'Order ID mismatch' }],
      });
    }

    // 4. Verify Razorpay Checkout signature (HMAC SHA256 using RAZORPAY_KEY_SECRET)
    const isValidSignature = this.razorpayService.verifySignature(
      dto.razorpay_order_id,
      dto.razorpay_payment_id,
      dto.razorpay_signature,
    );
    if (!isValidSignature) {
      this.logger.warn(
        `Invalid Razorpay signature on verify-pass-booking for table_id=${dto.table_id}`,
      );
      throw new BadRequestException({
        success: false,
        message: 'Invalid payment signature',
        errors: [{ field: 'razorpay_signature', message: 'Signature verification failed' }],
      });
    }

    // 5. Verify live payment details directly with Razorpay API
    const rzPayment = await this.razorpayService.fetchPayment(dto.razorpay_payment_id);

    if (rzPayment.orderId !== booking.razorpayOrderId) {
      throw new BadRequestException({
        success: false,
        message: 'Payment does not belong to this pass booking order',
        errors: [{ field: 'razorpay_payment_id', message: 'Order ID mismatch on Razorpay' }],
      });
    }

    if (rzPayment.currency.toUpperCase() !== 'INR') {
      throw new BadRequestException({
        success: false,
        message: 'Invalid payment currency',
        errors: [{ field: 'razorpay_payment_id', message: 'Currency mismatch' }],
      });
    }

    if (rzPayment.amountPaise !== toPaise(booking.paidAmount)) {
      throw new BadRequestException({
        success: false,
        message: 'Payment amount does not match pass booking amount',
        errors: [{ field: 'razorpay_payment_id', message: 'Amount mismatch' }],
      });
    }

    if (rzPayment.status === 'authorized') {
      throw new BadRequestException({
        success: false,
        message: 'Payment is authorized but not captured yet',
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

    // Fetch pass MRP for response completeness
    const passMrpRows = await this.prisma.$queryRaw<{ mrp: number | null; price: number }[]>(
      Prisma.sql`
        SELECT mrp::float8 AS mrp, price::float8 AS price
        FROM public.nest_pass
        WHERE pass_id = ${booking.passId}
        LIMIT 1
      `,
    );
    const mrpRupees = Number(passMrpRows[0]?.mrp ?? passMrpRows[0]?.price ?? booking.basePrice);

    // 6. Atomically activate pass inside a transaction (idempotent; never activates twice)
    const capturedRupees = rzPayment.amountPaise / 100;
    const activatedRow = await this.prisma.$transaction(
      async (tx) => {
        const lockedRows = await tx.$queryRaw<PassBookingDbRow[]>(Prisma.sql`
          SELECT ${PASS_BOOKING_SELECT}
          FROM public.nestpass_booking
          WHERE booking_id = ${booking.bookingId}
          FOR UPDATE
        `);

        const locked = lockedRows[0];
        if (!locked) {
          throw new NotFoundException({
            success: false,
            message: 'Pass booking not found',
            errors: [{ field: 'table_id', message: 'Pass booking not found' }],
          });
        }

        // Already active: return idempotently without modifying paid_on or expired_on
        if (locked.status === true) {
          return locked;
        }

        const updatedRows = await tx.$queryRaw<PassBookingDbRow[]>(Prisma.sql`
          UPDATE public.nestpass_booking
          SET status = true,
              paid_on = NOW(),
              expired_on = CASE
                WHEN COALESCE(validity_days, 0) > 0 THEN NOW() + (validity_days * interval '1 day')
                ELSE NULL
              END,
              captured_amount = ${capturedRupees}::numeric,
              updated_by = ${authUserId},
              updated_at = NOW()
          WHERE booking_id = ${locked.bookingId}
            AND status = false
          RETURNING ${PASS_BOOKING_SELECT}
        `);

        return updatedRows[0] ?? locked;
      },
      { maxWait: 10000, timeout: 15000 },
    );

    // 7. Fetch the complete updated booking record directly from PostgreSQL
    const freshRows = await this.prisma.$queryRaw<PassBookingDbRow[]>(Prisma.sql`
      SELECT ${PASS_BOOKING_SELECT}
      FROM public.nestpass_booking
      WHERE booking_id = ${booking.bookingId}
      LIMIT 1
    `);
    const finalRow = freshRows[0] ?? activatedRow;

    return {
      ...mapPassBookingRow(finalRow, mrpRupees, str(rzPayment.id)),
      payment_required: false,
      razorpay_key_id: str(this.razorpayService.getKeyId()),
      amount: num(rzPayment.amountPaise),
      currency: 'INR',
    };
  }
}
