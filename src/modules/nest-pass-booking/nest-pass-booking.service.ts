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
const PASS_WALLET_EXPIRY_MINUTES = 30;

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const toPaise = (rupees: number): number => Math.round((rupees + Number.EPSILON) * 100);
const paiseToDecimal = (paise: number): string => (paise / 100).toFixed(2);
const parseNumericStringToPaise = (raw: string): number => {
  const trimmed = (raw ?? '').trim();
  const match = /^(\d+)(?:\.(\d{1,2})\d*)?$/.exec(trimmed);
  if (!match) {
    throw new BadRequestException({
      success: false,
      message: 'Invalid stored wallet balance precision',
      errors: [],
    });
  }
  const rupees = Number(match[1]);
  const paisePart = Number((match[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(rupees) || rupees > Math.floor((Number.MAX_SAFE_INTEGER - paisePart) / 100)) {
    throw new BadRequestException({
      success: false,
      message: 'Stored wallet balance out of safe range',
      errors: [],
    });
  }
  return rupees * 100 + paisePart;
};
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
    // 1. Resolve requested wallet usage from existing DTO fields (wallet_usage / wallet_deduction)
    const numericWalletDeduction =
      typeof dto.wallet_deduction === 'number' ? dto.wallet_deduction : 0;
    if (dto.wallet_usage < 0 || numericWalletDeduction < 0) {
      throw new BadRequestException({
        success: false,
        message: 'wallet_usage cannot be negative',
        errors: [{ field: 'wallet_usage', message: 'wallet_usage cannot be negative' }],
      });
    }
    if (
      dto.wallet_usage > 0 &&
      numericWalletDeduction > 0 &&
      !moneyMatches(dto.wallet_usage, numericWalletDeduction)
    ) {
      throw new BadRequestException({
        success: false,
        message: 'wallet_usage and wallet_deduction must match',
        errors: [{ field: 'wallet_deduction', message: 'Must match wallet_usage' }],
      });
    }
    const requestedWalletRupees =
      dto.wallet_usage > 0 ? dto.wallet_usage : numericWalletDeduction > 0 ? numericWalletDeduction : 0;
    if (dto.wallet_deduction === false && requestedWalletRupees > 0) {
      throw new BadRequestException({
        success: false,
        message: 'wallet_deduction cannot be false when wallet_usage is greater than 0',
        errors: [{ field: 'wallet_deduction', message: 'Set wallet_deduction to true to use wallet balance' }],
      });
    }
    if (dto.wallet_deduction === true && requestedWalletRupees === 0) {
      throw new BadRequestException({
        success: false,
        message: 'wallet_usage must be greater than 0 when wallet_deduction is true',
        errors: [{ field: 'wallet_usage', message: 'wallet_usage must be greater than 0' }],
      });
    }
    const walletUsagePaise = toPaise(requestedWalletRupees);
    const walletUsageRupees = walletUsagePaise / 100;

    // 2. Validate user, pass, existing active pass, total sold count, and wallet (if used) in parallel
    const [userRows, passRows, activeUserPassRows, soldCountRows, walletRows] = await Promise.all([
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
      walletUsagePaise > 0
        ? this.prisma.$queryRaw<{
            wallet_id: string;
            balance: string;
            currency: string;
            status: boolean;
          }[]>(Prisma.sql`
            SELECT wallet_id,
                   balance::text AS balance,
                   currency,
                   status
            FROM public.wallet
            WHERE user_id = ${authUserId}
            LIMIT 1
          `)
        : Promise.resolve([]),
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

    const grossPaise =
      toPaise(expectedSellingPrice) +
      toPaise(expectedMobilityFee) +
      toPaise(expectedPlatformFee) +
      toPaise(expectedGovtTax);

    if (walletUsagePaise > 0) {
      if (walletUsagePaise > grossPaise) {
        throw new BadRequestException({
          success: false,
          message: 'wallet_usage cannot exceed payable pass amount',
          errors: [{ field: 'wallet_usage', message: 'Exceeds payable pass amount' }],
        });
      }
      const walletRow = walletRows[0];
      if (!walletRow) {
        throw new BadRequestException({
          success: false,
          message: 'Wallet not found',
          errors: [{ field: 'wallet_usage', message: 'Wallet not found for user' }],
        });
      }
      if (walletRow.status !== true) {
        throw new BadRequestException({
          success: false,
          message: 'Wallet is inactive',
          errors: [{ field: 'wallet_usage', message: 'Wallet is not active' }],
        });
      }
      if ((walletRow.currency ?? '').trim().toUpperCase() !== 'INR') {
        throw new BadRequestException({
          success: false,
          message: 'Wallet currency must be INR',
          errors: [{ field: 'wallet_usage', message: 'Only INR wallet currency is supported' }],
        });
      }
      if (parseNumericStringToPaise(walletRow.balance) < walletUsagePaise) {
        throw new BadRequestException({
          success: false,
          message: 'Insufficient wallet balance',
          errors: [{ field: 'wallet_usage', message: 'Insufficient wallet balance' }],
        });
      }
    }

    const payablePaise = Math.max(0, grossPaise - walletUsagePaise);

    if (payablePaise >= 1 && payablePaise <= 99) {
      throw new BadRequestException({
        success: false,
        message: 'Payable amount must be ₹0 or at least ₹1.00 (100 paise) for Razorpay',
        errors: [],
      });
    }

    // Require Razorpay credentials only when a Razorpay payment is actually needed
    if (payablePaise > 0) {
      this.razorpayService.assertConfigured();
    }

    const paidAmountRupees = payablePaise / 100;
    const isFullWallet = walletUsagePaise > 0 && payablePaise === 0;
    const paymentMethod =
      dto.payment_method ??
      (payablePaise === 0 ? (walletUsagePaise > 0 ? 'wallet' : 'free') : 'razorpay');
    const lockKey = `pass_booking|${authUserId}|${pass.passId}`;

    // 5. Transactional duplicate check, wallet reservation (if used) & insert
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
        if (
          existing &&
          toPaise(existing.paidAmount) === payablePaise &&
          toPaise(existing.walletUsage) === walletUsagePaise
        ) {
          return {
            row: existing,
            reused: true,
            walletReserved: toPaise(existing.walletHeld) > 0,
            activated: false,
          };
        }

        const newBookingId = await generatePassBookingId(tx);
        let walletReserved = false;

        if (walletUsagePaise > 0) {
          const lockedWallets = await tx.$queryRaw<{
            wallet_id: string;
            balance: string;
            currency: string;
            status: boolean;
          }[]>(Prisma.sql`
            SELECT wallet_id,
                   balance::text AS balance,
                   currency,
                   status
            FROM public.wallet
            WHERE user_id = ${authUserId}
            LIMIT 1
            FOR UPDATE
          `);

          const lockedWallet = lockedWallets[0];
          if (!lockedWallet) {
            throw new BadRequestException({
              success: false,
              message: 'Wallet not found',
              errors: [{ field: 'wallet_usage', message: 'Wallet not found for user' }],
            });
          }
          if (lockedWallet.status !== true) {
            throw new BadRequestException({
              success: false,
              message: 'Wallet is inactive',
              errors: [{ field: 'wallet_usage', message: 'Wallet is not active' }],
            });
          }
          if ((lockedWallet.currency ?? '').trim().toUpperCase() !== 'INR') {
            throw new BadRequestException({
              success: false,
              message: 'Wallet currency must be INR',
              errors: [{ field: 'wallet_usage', message: 'Only INR wallet currency is supported' }],
            });
          }

          const currentBalancePaise = parseNumericStringToPaise(lockedWallet.balance);
          if (currentBalancePaise < walletUsagePaise) {
            throw new BadRequestException({
              success: false,
              message: 'Insufficient wallet balance',
              errors: [{ field: 'wallet_usage', message: 'Insufficient wallet balance' }],
            });
          }

          const newBalancePaise = currentBalancePaise - walletUsagePaise;
          const walletDecimal = paiseToDecimal(walletUsagePaise);
          const beforeDecimal = paiseToDecimal(currentBalancePaise);
          const afterDecimal = paiseToDecimal(newBalancePaise);

          const updatedWallet = await tx.$queryRaw<{ wallet_id: string }[]>(Prisma.sql`
            UPDATE public.wallet
            SET balance = ${afterDecimal}::numeric,
                updated_by = ${authUserId},
                updated_at = NOW()
            WHERE wallet_id = ${lockedWallet.wallet_id}
              AND balance >= ${walletDecimal}::numeric
            RETURNING wallet_id
          `);
          if (updatedWallet.length === 0) {
            throw new BadRequestException({
              success: false,
              message: 'Insufficient wallet balance',
              errors: [{ field: 'wallet_usage', message: 'Insufficient wallet balance' }],
            });
          }

          await tx.$executeRaw(Prisma.sql`
            INSERT INTO public.wallet_transactions (
              wallet_id,
              type,
              amount,
              currency,
              balance_before,
              balance_after,
              status,
              reference_id,
              purpose,
              razorpay_order_id,
              payment_id,
              payment_mode,
              initiated_by,
              created_by,
              updated_by,
              created_at,
              updated_at
            ) VALUES (
              ${lockedWallet.wallet_id},
              'debit',
              ${walletDecimal}::numeric,
              'INR',
              ${beforeDecimal}::numeric,
              ${afterDecimal}::numeric,
              ${isFullWallet ? 'paid' : 'initiated'},
              ${newBookingId},
              'Pass booking payment',
              NULL,
              NULL,
              'wallet',
              ${authUserId},
              ${authUserId},
              ${authUserId},
              NOW(),
              NOW()
            )
          `);
          walletReserved = !isFullWallet;
        }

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
            ${isFullWallet},
            ${expectedTotalVisits}::int,
            ${expectedTotalVisits}::int,
            0,
            ${isFullWallet
              ? Prisma.sql`CASE WHEN ${expectedValidityDays}::int > 0 THEN NOW() + (${expectedValidityDays}::int * interval '1 day') ELSE NULL END`
              : Prisma.sql`NULL`},
            ${paidAmountRupees}::numeric,
            ${expectedSellingPrice}::numeric,
            ${isFullWallet ? Prisma.sql`NOW()` : Prisma.sql`NULL`},
            NULL,
            ${expectedDuration},
            ${walletUsageRupees}::numeric,
            ${expectedValidityDays}::int,
            ${paymentMethod},
            ${isFullWallet ? Prisma.sql`0` : Prisma.sql`NULL`},
            false,
            ${isFullWallet ? 0 : walletUsageRupees}::numeric,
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
          walletReserved,
          activated: isFullWallet,
        };
      },
      { maxWait: 10000, timeout: 15000 },
    );

    const pendingRow = txResult.row;
    const mappedPending = mapPassBookingRow(pendingRow, expectedMrp);

    // 6. If payable amount is 0, no Razorpay order is needed
    // (Full-wallet passes were atomically paid & activated inside the transaction above; free passes keep existing status=false.)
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

    // Re-check if another concurrent request already saved razorpay_order_id
    const preOrderRows = await this.prisma.$queryRaw<{ orderId: string | null }[]>(Prisma.sql`
      SELECT NULLIF(trim(COALESCE(razorpay_order_id, '')), '') AS "orderId"
      FROM public.nestpass_booking
      WHERE booking_id = ${pendingRow.bookingId}
      LIMIT 1
    `);
    const existingOrderBeforeCreate = preOrderRows[0]?.orderId ?? null;
    if (existingOrderBeforeCreate) {
      return {
        ...mapPassBookingRow({ ...pendingRow, razorpayOrderId: existingOrderBeforeCreate }, expectedMrp),
        payment_required: true,
        razorpay_order_id: existingOrderBeforeCreate,
        razorpay_key_id: str(this.razorpayService.getKeyId()),
        amount: payablePaise,
        currency: 'INR',
      };
    }

    // 7. Create Razorpay order OUTSIDE the DB transaction (remaining amount only)
    const receiptSource = (pendingRow.tableId ?? pendingRow.bookingId).replace(/-/g, '');
    const receipt = `np_${receiptSource.slice(0, 32)}`;
    let orderResult: { orderId: string; amount: number; currency: string };
    try {
      orderResult = await this.razorpayService.createOrder({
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
    } catch (err) {
      // Only restore if no other concurrent request already saved a valid Razorpay order ID
      try {
        const latestRows = await this.prisma.$queryRaw<{
          orderId: string | null;
          status: boolean;
        }[]>(Prisma.sql`
          SELECT NULLIF(trim(COALESCE(razorpay_order_id, '')), '') AS "orderId",
                 status
          FROM public.nestpass_booking
          WHERE booking_id = ${pendingRow.bookingId}
          LIMIT 1
        `);
        const latest = latestRows[0];
        if (latest?.orderId) {
          this.logger.warn(
            `Pass createOrder failed for ${pendingRow.bookingId}, reusing concurrent order ${latest.orderId}`,
          );
          return {
            ...mapPassBookingRow({ ...pendingRow, razorpayOrderId: latest.orderId }, expectedMrp),
            payment_required: true,
            razorpay_order_id: latest.orderId,
            razorpay_key_id: str(this.razorpayService.getKeyId()),
            amount: payablePaise,
            currency: 'INR',
          };
        }
        if (!latest?.status && txResult.walletReserved) {
          await this.releasePassWalletReservation(pendingRow.bookingId, authUserId, true, true);
        }
      } catch (releaseErr) {
        this.logger.error(
          `Failed to release pass wallet reservation for ${pendingRow.bookingId}: ${releaseErr instanceof Error ? releaseErr.message : String(releaseErr)}`,
        );
      }
      throw err;
    }

    // 8. Atomically store Razorpay order ID in nestpass_booking AND wallet_transactions (if reserved)
    const savedRow = await this.prisma.$transaction(
      async (tx) => {
        const lockedRows = await tx.$queryRaw<PassBookingDbRow[]>(Prisma.sql`
          SELECT ${PASS_BOOKING_SELECT}
          FROM public.nestpass_booking
          WHERE booking_id = ${pendingRow.bookingId}
          FOR UPDATE
        `);
        const locked = lockedRows[0];
        if (locked?.razorpayOrderId && locked.razorpayOrderId.trim().length > 0) {
          return locked;
        }

        const updatedRows = await tx.$queryRaw<PassBookingDbRow[]>(Prisma.sql`
          UPDATE public.nestpass_booking
          SET razorpay_order_id = ${orderResult.orderId},
              updated_by = ${authUserId},
              updated_at = NOW()
          WHERE booking_id = ${pendingRow.bookingId}
            AND status = false
            AND (razorpay_order_id IS NULL OR trim(razorpay_order_id) = '')
          RETURNING ${PASS_BOOKING_SELECT}
        `);

        if (txResult.walletReserved) {
          await tx.$executeRaw(Prisma.sql`
            UPDATE public.wallet_transactions
            SET razorpay_order_id = ${orderResult.orderId},
                updated_by = ${authUserId},
                updated_at = NOW()
            WHERE id = (
              SELECT id
              FROM public.wallet_transactions
              WHERE reference_id = ${pendingRow.bookingId}
                AND type = 'debit'
                AND status = 'initiated'
              ORDER BY created_at DESC
              LIMIT 1
            )
          `);
        }

        return updatedRows[0] ?? locked ?? { ...pendingRow, razorpayOrderId: orderResult.orderId };
      },
      { maxWait: 10000, timeout: 15000 },
    );

    const finalOrderId = str(savedRow.razorpayOrderId || orderResult.orderId);
    return {
      ...mapPassBookingRow(savedRow, expectedMrp, ''),
      payment_required: true,
      razorpay_order_id: finalOrderId,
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

    // 6. Atomically activate pass & settle wallet reservation (shared with Razorpay webhook)
    const capturedRupees = rzPayment.amountPaise / 100;
    const { row: activatedRow } = await this.activatePassAndSettleWallet({
      bookingId: booking.bookingId,
      razorpayOrderId: dto.razorpay_order_id,
      razorpayPaymentId: dto.razorpay_payment_id,
      capturedRupees,
      actor: authUserId,
    });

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

  /* ================================================================ */
  /* POST /razorpay/pass-webhook                                       */
  /* ================================================================ */
  async handleRazorpayPassWebhook(
    rawBody: Buffer,
    signature: string,
    eventId?: string,
  ): Promise<{ success: boolean; message: string }> {
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      throw new BadRequestException({
        success: false,
        message: 'Raw request body is required for webhook signature verification',
        errors: [],
      });
    }

    const isValidSignature = this.razorpayService.verifyWebhookSignature(rawBody, signature);
    if (!isValidSignature) {
      this.logger.warn(
        `Invalid Razorpay pass webhook signature rejected (eventId=${eventId ?? 'none'})`,
      );
      throw new BadRequestException({
        success: false,
        message: 'Invalid webhook signature',
        errors: [],
      });
    }

    let payload: {
      event?: unknown;
      payload?: {
        payment?: {
          entity?: {
            id?: unknown;
            order_id?: unknown;
            status?: unknown;
            amount?: unknown;
            currency?: unknown;
          };
        };
        order?: {
          entity?: {
            id?: unknown;
          };
        };
      };
    };
    try {
      payload = JSON.parse(rawBody.toString('utf8')) as typeof payload;
    } catch {
      throw new BadRequestException({
        success: false,
        message: 'Invalid webhook JSON payload',
        errors: [],
      });
    }

    const eventName = typeof payload.event === 'string' ? payload.event : '';
    const trimmedEventId = eventId?.trim() || undefined;
    const paymentEntity = payload.payload?.payment?.entity;
    const orderEntity = payload.payload?.order?.entity;
    const orderId =
      typeof paymentEntity?.order_id === 'string'
        ? paymentEntity.order_id.trim()
        : typeof orderEntity?.id === 'string'
          ? orderEntity.id.trim()
          : '';
    let paymentId = typeof paymentEntity?.id === 'string' ? paymentEntity.id.trim() : '';

    if (eventName !== 'payment.captured' && eventName !== 'order.paid') {
      await this.recordPassWebhookEventIfNew(trimmedEventId, eventName || 'unknown', orderId || null, paymentId || null);
      this.logger.log(
        `Pass webhook ignored event=${eventName || 'unknown'} orderId=${orderId || 'none'} (eventId=${trimmedEventId ?? 'none'})`,
      );
      return { success: true, message: 'Webhook acknowledged' };
    }

    if (!orderId) {
      this.logger.warn(
        `Pass webhook ${eventName} missing order_id (eventId=${trimmedEventId ?? 'none'})`,
      );
      await this.recordPassWebhookEventIfNew(trimmedEventId, eventName, null, paymentId || null);
      return { success: true, message: 'Webhook acknowledged' };
    }

    // Identify the NEST Pass booking strictly by saved razorpay_order_id
    const bookingRows = await this.prisma.$queryRaw<PassBookingDbRow[]>(Prisma.sql`
      SELECT ${PASS_BOOKING_SELECT}
      FROM public.nestpass_booking
      WHERE razorpay_order_id = ${orderId}
      LIMIT 1
    `);
    const booking = bookingRows[0];
    if (!booking) {
      this.logger.log(
        `Pass webhook ${eventName} skipped: no nestpass_booking for order_id=${orderId} (eventId=${trimmedEventId ?? 'none'})`,
      );
      await this.recordPassWebhookEventIfNew(trimmedEventId, eventName, orderId, paymentId || null);
      return { success: true, message: 'Webhook acknowledged' };
    }

    // Full-wallet pass bookings (paid_amount = 0) are never processed via Razorpay webhook
    if (toPaise(booking.paidAmount) === 0) {
      this.logger.warn(
        `Pass webhook ${eventName} skipped: booking ${booking.bookingId} has zero Razorpay payable amount`,
      );
      await this.recordPassWebhookEventIfNew(trimmedEventId, eventName, orderId, paymentId || null);
      return { success: true, message: 'Webhook acknowledged' };
    }

    // Verify captured payment details (always fetch live payment if incomplete or to verify order ownership)
    let rzOrderId = '';
    let rzStatus = typeof paymentEntity?.status === 'string' ? paymentEntity.status.toLowerCase() : '';
    let rzAmountPaise = paymentEntity?.amount !== undefined ? Number(paymentEntity.amount) : Number.NaN;
    let rzCurrency = typeof paymentEntity?.currency === 'string' ? paymentEntity.currency.toUpperCase() : '';

    if (paymentId) {
      const fetched = await this.razorpayService.fetchPayment(paymentId);
      rzOrderId = fetched.orderId;
      rzStatus = fetched.status.toLowerCase();
      rzAmountPaise = fetched.amountPaise;
      rzCurrency = fetched.currency.toUpperCase();
    } else {
      const orderPayments = await this.razorpayService.fetchOrderPayments(orderId);
      const capturedPayment = orderPayments.find((p) => p.status.toLowerCase() === 'captured');
      if (capturedPayment) {
        paymentId = capturedPayment.id;
        rzOrderId = capturedPayment.orderId;
        rzStatus = capturedPayment.status.toLowerCase();
        rzAmountPaise = capturedPayment.amountPaise;
        rzCurrency = capturedPayment.currency.toUpperCase();
      }
    }

    if (!paymentId || rzStatus !== 'captured') {
      this.logger.warn(
        `Pass webhook ${eventName} skipped for booking ${booking.bookingId}: payment not captured (status=${rzStatus || 'unknown'})`,
      );
      return { success: true, message: 'Webhook acknowledged' };
    }

    if (rzOrderId !== orderId) {
      this.logger.warn(
        `Pass webhook ${eventName} skipped for booking ${booking.bookingId}: payment order mismatch`,
      );
      return { success: true, message: 'Webhook acknowledged' };
    }

    if (rzCurrency !== 'INR') {
      this.logger.warn(
        `Pass webhook ${eventName} skipped for booking ${booking.bookingId}: currency mismatch (${rzCurrency})`,
      );
      return { success: true, message: 'Webhook acknowledged' };
    }

    if (rzAmountPaise !== toPaise(booking.paidAmount)) {
      this.logger.warn(
        `Pass webhook ${eventName} skipped for booking ${booking.bookingId}: amount mismatch (got=${rzAmountPaise}, expected=${toPaise(booking.paidAmount)})`,
      );
      return { success: true, message: 'Webhook acknowledged' };
    }

    try {
      const { duplicateWebhook } = await this.activatePassAndSettleWallet({
        bookingId: booking.bookingId,
        razorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
        capturedRupees: rzAmountPaise / 100,
        actor: 'razorpay_pass_webhook',
        webhookEventId: trimmedEventId,
        webhookEventType: eventName,
      });
      return {
        success: true,
        message: duplicateWebhook ? 'Duplicate webhook event ignored' : 'Pass webhook processed',
      };
    } catch (err) {
      if (err instanceof ConflictException) {
        // Late webhook after wallet reversal or missing debit tx: do NOT reactivate or re-debit; record event so Razorpay does not retry forever
        await this.recordPassWebhookEventIfNew(trimmedEventId, eventName, orderId, paymentId || null);
        this.logger.error(
          `Pass webhook ${eventName} blocked for booking ${booking.bookingId}: ${err.message}`,
        );
        return {
          success: true,
          message: 'Webhook acknowledged; payment requires manual review',
        };
      }
      throw err;
    }
  }

  private async recordPassWebhookEventIfNew(
    eventId: string | undefined,
    eventType: string,
    orderId: string | null,
    paymentId: string | null,
  ): Promise<boolean> {
    if (!eventId) return true;
    const rows = await this.prisma.$queryRaw<{ event_id: string }[]>(Prisma.sql`
      INSERT INTO razorpay_webhook_events (
        event_id, event_type, razorpay_order_id, payment_id, status, processed_at
      )
      VALUES (
        ${eventId}, ${eventType.slice(0, 50)}, ${orderId}, ${paymentId}, 'processed', NOW()
      )
      ON CONFLICT (event_id) DO NOTHING
      RETURNING event_id
    `);
    return rows.length > 0;
  }

  /**
   * Shared atomic NEST Pass activation + wallet reservation settlement.
   * Reused by both POST /verify-pass-booking and POST /razorpay/pass-webhook.
   */
  private async activatePassAndSettleWallet(args: {
    bookingId: string;
    razorpayOrderId: string;
    razorpayPaymentId: string;
    capturedRupees: number;
    actor: string;
    webhookEventId?: string;
    webhookEventType?: string;
  }): Promise<{ row: PassBookingDbRow; duplicateWebhook: boolean }> {
    const {
      bookingId,
      razorpayOrderId,
      razorpayPaymentId,
      capturedRupees,
      actor,
      webhookEventId,
      webhookEventType,
    } = args;

    return this.prisma.$transaction(
      async (tx) => {
        let duplicateWebhook = false;

        if (webhookEventId) {
          const insertedEvent = await tx.$queryRaw<{ event_id: string }[]>(Prisma.sql`
            INSERT INTO razorpay_webhook_events (
              event_id, event_type, razorpay_order_id, payment_id, status, processed_at
            )
            VALUES (
              ${webhookEventId},
              ${(webhookEventType ?? 'webhook').slice(0, 50)},
              ${razorpayOrderId},
              ${razorpayPaymentId},
              'processed',
              NOW()
            )
            ON CONFLICT (event_id) DO NOTHING
            RETURNING event_id
          `);
          if (insertedEvent.length === 0) {
            duplicateWebhook = true;
          }
        }

        const lockedRows = await tx.$queryRaw<PassBookingDbRow[]>(Prisma.sql`
          SELECT ${PASS_BOOKING_SELECT}
          FROM public.nestpass_booking
          WHERE booking_id = ${bookingId}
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

        if (duplicateWebhook || locked.status === true) {
          return { row: locked, duplicateWebhook };
        }

        // If wallet was used, confirm its reserved debit transaction atomically (never deduct twice)
        if (toPaise(locked.walletUsage) > 0) {
          const walletTxRows = await tx.$queryRaw<{ id: string; status: string }[]>(Prisma.sql`
            SELECT id::text AS id, status
            FROM public.wallet_transactions
            WHERE reference_id = ${locked.bookingId}
              AND type = 'debit'
            ORDER BY created_at DESC
            LIMIT 1
            FOR UPDATE
          `);
          const walletTx = walletTxRows[0];
          if (!walletTx) {
            this.logger.error(
              `Missing wallet debit transaction for pass booking=${locked.bookingId} orderId=${razorpayOrderId} paymentId=${razorpayPaymentId}`,
            );
            throw new ConflictException({
              success: false,
              message: 'Wallet reservation not found for this pass booking. Please contact support.',
              errors: [],
            });
          }
          if (walletTx.status === 'reversed') {
            this.logger.error(
              `Late Razorpay payment after pass wallet reversal: booking=${locked.bookingId} orderId=${razorpayOrderId} paymentId=${razorpayPaymentId} walletUsage=${locked.walletUsage}`,
            );
            throw new ConflictException({
              success: false,
              message:
                'Wallet reservation for this pass booking has already been reversed. Payment requires manual review.',
              errors: [],
            });
          }
          if (walletTx.status === 'initiated') {
            await tx.$executeRaw(Prisma.sql`
              UPDATE public.wallet_transactions
              SET status = 'paid',
                  razorpay_order_id = COALESCE(${locked.razorpayOrderId || razorpayOrderId}, razorpay_order_id),
                  payment_id = ${razorpayPaymentId.slice(0, 30)},
                  updated_by = ${actor},
                  updated_at = NOW()
              WHERE id = ${walletTx.id}::uuid
                AND status = 'initiated'
            `);
          }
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
              wallet_held = 0,
              updated_by = ${actor},
              updated_at = NOW()
          WHERE booking_id = ${locked.bookingId}
            AND status = false
          RETURNING ${PASS_BOOKING_SELECT}
        `);

        return { row: updatedRows[0] ?? locked, duplicateWebhook: false };
      },
      { maxWait: 10000, timeout: 15000 },
    );
  }

  /**
   * Lists expired unpaid pass bookings that still have a reserved wallet balance (wallet_held > 0).
   * Intentionally does NOT require razorpay_order_id so crashes before saving order_id are recovered.
   */
  async listExpiredPassWalletReservations(
    expiryMinutes = PASS_WALLET_EXPIRY_MINUTES,
    limit = 50,
    offset = 0,
  ): Promise<{ bookingId: string; orderId: string | null; createdAt: Date }[]> {
    return this.prisma.$queryRaw<{ bookingId: string; orderId: string | null; createdAt: Date }[]>(
      Prisma.sql`
        SELECT booking_id                                        AS "bookingId",
               NULLIF(trim(COALESCE(razorpay_order_id, '')), '') AS "orderId",
               created_at                                        AS "createdAt"
        FROM public.nestpass_booking
        WHERE status = false
          AND paid_on IS NULL
          AND COALESCE(wallet_held, 0) > 0
          AND COALESCE(wallet_usage, 0) > 0
          AND created_at < NOW() - (${expiryMinutes}::int * interval '1 minute')
        ORDER BY created_at ASC, booking_id ASC
        LIMIT ${limit}
        OFFSET ${offset}
      `,
    );
  }

  /**
   * Safely restores a single reserved wallet debit (status = 'initiated' -> 'reversed') for an unpaid
   * NEST Pass booking. Idempotent and deadlock-safe (locks nestpass_booking -> wallet_transactions -> wallet).
   */
  async releasePassWalletReservation(
    bookingId: string,
    actor: string,
    markFailed: boolean,
    requireMissingOrderId = false,
  ): Promise<boolean> {
    return this.prisma.$transaction(
      async (tx) => {
        const bookingRows = await tx.$queryRaw<{
          status: boolean;
          walletHeld: string;
          orderId: string | null;
        }[]>(Prisma.sql`
          SELECT status,
                 COALESCE(wallet_held, 0)::text                    AS "walletHeld",
                 NULLIF(trim(COALESCE(razorpay_order_id, '')), '') AS "orderId"
          FROM public.nestpass_booking
          WHERE booking_id = ${bookingId}
          FOR UPDATE
        `);

        const booking = bookingRows[0];
        if (!booking || booking.status === true || parseNumericStringToPaise(booking.walletHeld) <= 0) {
          return false;
        }
        if (requireMissingOrderId && booking.orderId) {
          return false;
        }

        const reversedRows = await tx.$queryRaw<{
          id: string;
          wallet_id: string;
          amount: string;
        }[]>(Prisma.sql`
          UPDATE public.wallet_transactions
          SET status = 'reversed',
              updated_by = ${actor},
              updated_at = NOW()
          WHERE id = (
            SELECT id
            FROM public.wallet_transactions
            WHERE reference_id = ${bookingId}
              AND type = 'debit'
              AND status = 'initiated'
            ORDER BY created_at DESC
            LIMIT 1
          )
            AND status = 'initiated'
          RETURNING id::text AS id, wallet_id, amount::text AS amount
        `);

        if (reversedRows.length === 0) {
          return false;
        }

        const txRow = reversedRows[0];
        await tx.$queryRaw(Prisma.sql`
          SELECT wallet_id
          FROM public.wallet
          WHERE wallet_id = ${txRow.wallet_id}
          FOR UPDATE
        `);

        await tx.$executeRaw(Prisma.sql`
          UPDATE public.wallet
          SET balance = balance + ${txRow.amount}::numeric,
              updated_by = ${actor},
              updated_at = NOW()
          WHERE wallet_id = ${txRow.wallet_id}
        `);

        await tx.$executeRaw(Prisma.sql`
          UPDATE public.nestpass_booking
          SET wallet_held = 0,
              wallet_deduction_failed = ${markFailed ? Prisma.sql`true` : Prisma.sql`wallet_deduction_failed`},
              updated_by = ${actor},
              updated_at = NOW()
          WHERE booking_id = ${bookingId}
            AND status = false
        `);

        return true;
      },
      { maxWait: 10000, timeout: 15000 },
    );
  }
}
