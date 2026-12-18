import * as crypto from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RazorpayService } from '../razorpay/razorpay.service';
import {
  BOOKING_STATUS,
  type InitiateBookingData,
  type NestAvailabilityData,
  type NestDateOption,
  type NestDurationOption,
  type NestSlotOption,
  type VerifyPaymentData,
} from './nest-booking.types';
import type {
  InitiateBookingDto,
  NestAvailabilityQuery,
  VerifyPaymentDto,
} from './nest-booking.schema';

/* ------------------------------------------------------------------ */
/* Config                                                              */
/* ------------------------------------------------------------------ */
const IST_OFFSET_MS = 330 * 60 * 1000;
const SLOT_STEP_MIN = 15;
const BUFFER_MIN = 5; // expert rest time after every booking
const MAX_DATES = 2; // dates shown to the customer
const SEARCH_DAYS = 3; // size of the booking window
const MIN_LEAD_MIN = (() => {
  const v = Number(process.env.NEST_MIN_LEAD_MINUTES ?? 15);
  return Number.isFinite(v) && v >= 0 ? v : 15;
})();

/**
 * Permanent slot-blocking statuses.
 * 'pending' also blocks, but ONLY if created within the last 15 minutes.
 * 'failed' and 'cancelled' never block slots.
 */
const BLOCKING_STATUSES: string[] = [
  'booked',
  'assigned',
  'ongoing',
  'completed',
  'confirmed',
  'true',
];

const COMPLETED_OR_CONFIRMED_STATUSES: string[] = [
  'booked',
  'assigned',
  'ongoing',
  'completed',
  'confirmed',
  'true',
];

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/* ------------------------------------------------------------------ */
/* Row / internal types                                                */
/* ------------------------------------------------------------------ */
interface SocietyRow {
  societyId: string;
  name: string;
  locality: string;
  isActive: boolean;
  acceptBooking: boolean;
  shiftStart: string | null;
  shiftEnd: string | null;
}
interface ExpertShiftRow {
  expertId: string;
  shiftStart: string | null;
  shiftEnd: string | null;
}
interface LeaveRow {
  expertId: string;
  leaveDate: string;
  startTime: string | null;
  endTime: string | null;
}
interface BookingRow {
  expertId: string;
  startMin: number;
  endMin: number;
}
interface DurationRow {
  duration: number;
  displayTime: string | null;
  badge: string | null;
  sequence: number | null;
  price: number;
}
interface FullDurationRow {
  duration: number;
  price: number;
  firstPrice: number | null;
  secondPrice: number | null;
  regularPrice: number | null;
  govtTax: number | null;
  expertMobilityFee: number | null;
  platformFee: number | null;
  acceptSchedule: boolean | null;
  acceptInstance: boolean | null;
}
interface PassRow {
  passId: string;
  passBookingId: string;
  duration: string | null;
}
interface SlotState {
  start: number; // minute of day
  available: boolean;
}
interface Range {
  start: number;
  end: number;
}
interface LeaveBlock {
  fullDay: boolean;
  start: number;
  end: number;
}
interface Ctx {
  society: Range;
  shifts: Map<string, Range[]>;
  leaves: Map<string, LeaveBlock[]>; // key: expertId|date
  bookings: Map<string, Range[]>; // absolute IST minutes, key: expertId
  nowEpochMin: number; // IST "wall clock" minutes since epoch (fractional)
  today: string;
}

/* ------------------------------------------------------------------ */
/* Pure helpers                                                        */
/* ------------------------------------------------------------------ */
const hhmmToMin = (v: string | null | undefined): number | null => {
  if (!v) return null;
  const [h, m] = v.split(':');
  const hh = Number(h);
  const mm = Number(m);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return hh * 60 + mm;
};
const pad = (n: number): string => String(n).padStart(2, '0');
const min24 = (m: number): string => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
const min12 = (m: number): string => {
  const h = Math.floor(m / 60) % 24;
  const ap = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${pad(m % 60)} ${ap}`;
};
const dayBaseMin = (date: string): number => Date.parse(`${date}T00:00:00Z`) / 60000;
const addDays = (date: string, n: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const dayName = (date: string): string => DAY_NAMES[new Date(`${date}T00:00:00Z`).getUTCDay()];

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const toPaise = (rupees: number): number => Math.round((rupees + Number.EPSILON) * 100);
const moneyMatches = (a: number, b: number): boolean => Math.abs(a - b) <= 0.01;

/** "02:00:00" | "60 mins" | "1 hr" | "90" -> minutes. null when it cannot be read. */
const parsePassMinutes = (raw: string | null): number | null => {
  if (!raw) return null;
  const text = raw.trim();
  const t = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (t) return Number(t[1]) * 60 + Number(t[2]);
  const m = text.match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[1]);
  return /h/i.test(raw) ? Math.round(n * 60) : Math.round(n);
};

@Injectable()
export class NestBookingService {
  private readonly logger = new Logger(NestBookingService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RazorpayService) private readonly razorpayService: RazorpayService,
  ) {}

  /* ================================================================ */
  /* Public: GET /nest-booking/availability                            */
  /* ================================================================ */
  async getAvailability(q: NestAvailabilityQuery): Promise<NestAvailabilityData> {
    const nowIst = Date.now() + IST_OFFSET_MS;
    const today = new Date(nowIst).toISOString().slice(0, 10);

    /* 1. user + society validation ---------------------------------- */
    const userRows = await this.prisma.$queryRaw<{ ok: number }[]>(
      Prisma.sql`SELECT 1 AS ok FROM user_masters WHERE "userId" = ${q.user_id} LIMIT 1`,
    );
    if (userRows.length === 0) {
      throw new NotFoundException({ success: false, message: 'User not found', errors: [] });
    }

    const societyRows = await this.prisma.$queryRaw<SocietyRow[]>(Prisma.sql`
      SELECT society_id::text                      AS "societyId",
             name,
             locality,
             is_active                             AS "isActive",
             accept_booking                        AS "acceptBooking",
             to_char(shift_start_time, 'HH24:MI')  AS "shiftStart",
             to_char(shift_end_time,   'HH24:MI')  AS "shiftEnd"
      FROM society_master
      WHERE society_id = ${q.society_id}::bigint
      LIMIT 1
    `);
    const society = societyRows[0];
    if (!society) {
      throw new NotFoundException({ success: false, message: 'Society not found', errors: [] });
    }

    const base: NestAvailabilityData = {
      serviceAvailable: false,
      societyId: society.societyId,
      societyName: society.name,
      workingHours: null,
      hasActivePass: false,
      dates: [],
      durations: [],
      selectedDate: null,
      selectedDuration: null,
      slots: [],
    };

    const socStart = hhmmToMin(society.shiftStart);
    const socEnd = hhmmToMin(society.shiftEnd);
    if (!society.isActive || !society.acceptBooking) {
      return { ...base, message: 'Service is not available in this society right now' };
    }
    if (socStart === null || socEnd === null || socEnd <= socStart) {
      return { ...base, message: 'Service timings are not configured for this society' };
    }
    base.serviceAvailable = true;
    base.workingHours = { start: min12(socStart), end: min12(socEnd) };

    /* 2. durations (by society locality) + active pass --------------- */
    const [durationRows, passRows] = await Promise.all([
      this.prisma.$queryRaw<DurationRow[]>(Prisma.sql`
        SELECT duration,
               display_time     AS "displayTime",
               badge,
               sequence,
               price::float8    AS price
        FROM nest_duration
        WHERE lower(trim(area_name)) = lower(trim(${society.locality}))
          AND status = true
        ORDER BY sequence ASC NULLS LAST, duration ASC
      `),
      this.prisma.$queryRaw<PassRow[]>(Prisma.sql`
        SELECT npb.pass_id    AS "passId",
               npb.booking_id AS "passBookingId",
               COALESCE(npb.duration, np.duration) AS duration
        FROM nestpass_booking npb
        LEFT JOIN nest_pass np ON np.pass_id = npb.pass_id
        WHERE npb.user_id = ${q.user_id}
          AND npb.status = true
          AND (npb.expired_on IS NULL OR npb.expired_on > now())
          AND (npb.remaining_visits IS NULL OR npb.remaining_visits > 0)
        ORDER BY npb.expired_on ASC NULLS LAST
      `),
    ]);

    base.hasActivePass = passRows.length > 0;
    base.durations = durationRows.map((d): NestDurationOption => {
      const pass = passRows.find((p) => {
        const mins = parsePassMinutes(p.duration);
        return mins === null || mins === d.duration;
      });
      return {
        duration: d.duration,
        displayTime: d.displayTime ?? `${d.duration} mins`,
        badge: d.badge ?? '',
        sequence: d.sequence ?? 0,
        originalPrice: d.price,
        price: pass ? 0 : d.price,
        isPassApplied: pass !== undefined,
        passId: pass?.passId ?? '',
        passBookingId: pass?.passBookingId ?? '',
      };
    });

    if (base.durations.length === 0) {
      return { ...base, message: 'No durations available for this society' };
    }

    let selectedDuration: number | null = null;
    if (q.duration !== undefined) {
      if (!base.durations.some((d) => d.duration === q.duration)) {
        throw new BadRequestException({
          success: false,
          message: 'Selected duration is not available for this society',
          errors: [],
        });
      }
      selectedDuration = q.duration;
    }

    if (q.date !== undefined) {
      const lastDay = addDays(today, SEARCH_DAYS - 1);
      if (q.date < today || q.date > lastDay) {
        throw new BadRequestException({
          success: false,
          message: 'Selected date is outside the booking window',
          errors: [],
        });
      }
    }

    /* 3 & 4. experts, shifts, leaves, and blocking bookings ----------- */
    const fromDate = today;
    const toDate = addDays(today, SEARCH_DAYS - 1);
    const ctx = await this.loadAvailabilityContext(
      q.society_id,
      socStart,
      socEnd,
      today,
      nowIst,
      fromDate,
      toDate,
    );

    if (ctx.shifts.size === 0) {
      return { ...base, message: 'No experts available for this society' };
    }

    /* 5. dates (max 3; skip days with no slot) ----------------------- */
    const probeDuration = selectedDuration ?? Math.min(...base.durations.map((d) => d.duration));
    const dates: NestDateOption[] = [];
    for (let i = 0; i < SEARCH_DAYS && dates.length < MAX_DATES; i++) {
      const date = addDays(today, i);
      if (!this.computeSlots(ctx, date, probeDuration).some((s) => s.available)) continue;
      dates.push({
        date,
        label: date === today ? 'Today' : date === addDays(today, 1) ? 'Tomorrow' : dayName(date),
        dayName: dayName(date),
      });
    }
    base.dates = dates;
    base.selectedDuration = selectedDuration;

    if (dates.length === 0) {
      return { ...base, message: 'No slots available' };
    }

    /* 6. slots for chosen date + duration ----------------------------- */
    if (q.date !== undefined && selectedDuration !== null) {
      base.selectedDate = q.date;
      if (!dates.some((d) => d.date === q.date)) {
        return { ...base, message: 'Selected date is not available' };
      }
      const slots: NestSlotOption[] = this.computeSlots(ctx, q.date, selectedDuration).map((s) => ({
        startTime: min24(s.start),
        endTime: min24(s.start + selectedDuration),
        label: min12(s.start),
        available: s.available,
      }));
      base.slots = slots;
      if (!slots.some((s) => s.available)) {
        base.message = 'No slots available for the selected date';
      }
    }

    return base;
  }

  /* ================================================================ */
  /* Public: POST /initiatebooking                                     */
  /* ================================================================ */
  async initiateBooking(authUserId: string, dto: InitiateBookingDto): Promise<InitiateBookingData> {
    // 1. Fail early if Razorpay credentials are missing (before any DB write)
    this.razorpayService.assertConfigured();

    if (dto.is_wallet_used || dto.wallet_usage > 0) {
      throw new BadRequestException({
        success: false,
        message: 'Wallet payment is not available yet',
        errors: [{ field: 'wallet_usage', message: 'Wallet payment is not available yet' }],
      });
    }

    const nowIst = Date.now() + IST_OFFSET_MS;
    const today = new Date(nowIst).toISOString().slice(0, 10);
    const nowEpochMin = nowIst / 60000;

    // Normalize booking_time to HH:mm:ss
    const [rawH, rawM, rawS = '00'] = dto.booking_time.split(':');
    const normalizedTime = `${pad(Number(rawH))}:${pad(Number(rawM))}:${pad(Number(rawS))}`;
    const startMin = Number(rawH) * 60 + Number(rawM);

    // 2a. Validate user, society, and address in parallel
    const [userRows, societyRows, addressRows] = await Promise.all([
      this.prisma.$queryRaw<{ userId: string; email: string; status: boolean }[]>(
        Prisma.sql`SELECT "userId", email, status FROM user_masters WHERE "userId" = ${authUserId} LIMIT 1`,
      ),
      this.prisma.$queryRaw<SocietyRow[]>(Prisma.sql`
        SELECT society_id::text                      AS "societyId",
               name,
               locality,
               is_active                             AS "isActive",
               accept_booking                        AS "acceptBooking",
               to_char(shift_start_time, 'HH24:MI')  AS "shiftStart",
               to_char(shift_end_time,   'HH24:MI')  AS "shiftEnd"
        FROM society_master
        WHERE society_id = ${dto.society_id}::bigint
        LIMIT 1
      `),
      this.prisma.$queryRaw<{
        tableId: string;
        userId: string;
        societyId: string | null;
        latitude: number | null;
        longitude: number | null;
      }[]>(Prisma.sql`
        SELECT table_id::text        AS "tableId",
               user_id               AS "userId",
               society_id            AS "societyId",
               latitude::float8      AS latitude,
               longitude::float8     AS longitude
        FROM user_address
        WHERE table_id = ${dto.user_address_id}::uuid
        LIMIT 1
      `),
    ]);

    const user = userRows[0];
    if (!user) {
      throw new NotFoundException({ success: false, message: 'User not found', errors: [] });
    }
    if (!user.status) {
      throw new ForbiddenException({
        success: false,
        message: 'User account is inactive',
        errors: [],
      });
    }

    const society = societyRows[0];
    if (!society) {
      throw new NotFoundException({ success: false, message: 'Society not found', errors: [] });
    }
    if (!society.isActive || !society.acceptBooking) {
      throw new BadRequestException({
        success: false,
        message: 'Service is not available in this society right now',
        errors: [],
      });
    }

    const socStart = hhmmToMin(society.shiftStart);
    const socEnd = hhmmToMin(society.shiftEnd);
    if (socStart === null || socEnd === null || socEnd <= socStart) {
      throw new BadRequestException({
        success: false,
        message: 'Service timings are not configured for this society',
        errors: [],
      });
    }

    const address = addressRows[0];
    if (!address) {
      throw new NotFoundException({ success: false, message: 'User address not found', errors: [] });
    }
    if (address.userId !== authUserId) {
      throw new ForbiddenException({
        success: false,
        message: 'User address does not belong to the authenticated user',
        errors: [],
      });
    }
    if (String(address.societyId ?? '').trim() !== String(dto.society_id)) {
      throw new BadRequestException({
        success: false,
        message: 'Selected address does not belong to the selected society',
        errors: [],
      });
    }

    // Validate date window & future lead time
    const lastDay = addDays(today, SEARCH_DAYS - 1);
    if (dto.booking_date < today || dto.booking_date > lastDay) {
      throw new BadRequestException({
        success: false,
        message: 'Selected booking_date is outside the booking window',
        errors: [],
      });
    }

    const bookingEpochMin = dayBaseMin(dto.booking_date) + startMin;
    if (bookingEpochMin < nowEpochMin + MIN_LEAD_MIN) {
      throw new BadRequestException({
        success: false,
        message: `Booking time must be at least ${MIN_LEAD_MIN} minutes in the future`,
        errors: [],
      });
    }

    if (startMin < socStart || startMin + dto.duration > socEnd) {
      throw new BadRequestException({
        success: false,
        message: 'Selected time slot is outside society working hours',
        errors: [],
      });
    }

    // 2b. Load pricing, user booking count, pass, expert, coupon, wallet, and availability in parallel
    const chosenExpertId = dto.expert_id?.trim() ?? '';
    if (dto.is_expert_booking && !chosenExpertId) {
      throw new BadRequestException({
        success: false,
        message: 'expert_id is required when is_expert_booking is true',
        errors: [],
      });
    }
    if (dto.is_pass_booking && (!dto.pass_id || !dto.nest_pass_booking_id)) {
      throw new BadRequestException({
        success: false,
        message: 'pass_id and nest_pass_booking_id are required for pass bookings',
        errors: [],
      });
    }

    const couponCode = dto.coupon_code?.trim() ?? '';

    const [
      bookingCountRows,
      durationRows,
      passRows,
      expertRows,
      couponRows,
      walletRows,
      availabilityCtx,
    ] = await Promise.all([
      this.prisma.$queryRaw<{ total: number }[]>(Prisma.sql`
        SELECT count(*)::int AS total
        FROM nest_bookings
        WHERE user_id = ${authUserId}
          AND (
            ((status_label IS NULL OR trim(status_label) = '') AND status = true)
            OR lower(COALESCE(status_label, '')) = ANY(${COMPLETED_OR_CONFIRMED_STATUSES}::text[])
          )
      `),
      this.prisma.$queryRaw<FullDurationRow[]>(Prisma.sql`
        SELECT duration,
               price::float8               AS price,
               first_time_user_price::float8  AS "firstPrice",
               second_time_user_price::float8 AS "secondPrice",
               regular_user_price::float8     AS "regularPrice",
               govt_tax::float8               AS "govtTax",
               expert_mobility_fee::float8    AS "expertMobilityFee",
               platform_fee::float8           AS "platformFee",
               accept_schedule                AS "acceptSchedule",
               accept_instance                AS "acceptInstance"
        FROM nest_duration
        WHERE lower(trim(area_name)) = lower(trim(${society.locality}))
          AND duration = ${dto.duration}
          AND status = true
        LIMIT 1
      `),
      dto.is_pass_booking
        ? this.prisma.$queryRaw<{ passId: string; passBookingId: string; duration: string | null }[]>(
            Prisma.sql`
              SELECT npb.pass_id    AS "passId",
                     npb.booking_id AS "passBookingId",
                     COALESCE(npb.duration, np.duration) AS duration
              FROM nestpass_booking npb
              LEFT JOIN nest_pass np ON np.pass_id = npb.pass_id
              WHERE npb.booking_id = ${dto.nest_pass_booking_id!}
                AND npb.pass_id = ${dto.pass_id!}
                AND npb.user_id = ${authUserId}
                AND npb.status = true
                AND (npb.expired_on IS NULL OR npb.expired_on > now())
                AND (npb.remaining_visits IS NULL OR npb.remaining_visits > 0)
              LIMIT 1
            `,
          )
        : Promise.resolve([]),
      dto.is_expert_booking
        ? this.prisma.$queryRaw<{ expertId: string; name: string; status: boolean }[]>(Prisma.sql`
            SELECT expert_id AS "expertId", name, status
            FROM user_masters
            WHERE expert_id = ${chosenExpertId}
            LIMIT 1
          `)
        : Promise.resolve([]),
      couponCode
        ? this.prisma.$queryRaw<{
            id: string;
            code: string;
            discount_type: string;
            discount_value: number;
            maximum_discount_amount: number | null;
            minimum_order_value: number;
            valid_from: Date | null;
            valid_to: Date | null;
            total_usage_limit: number | null;
            per_user_limit: number | null;
            used_count: number;
          }[]>(Prisma.sql`
            SELECT id, code, discount_type,
                   discount_value::float8          AS discount_value,
                   maximum_discount_amount::float8 AS maximum_discount_amount,
                   minimum_order_value::float8     AS minimum_order_value,
                   valid_from, valid_to, total_usage_limit, per_user_limit, used_count
            FROM coupons
            WHERE lower(code) = lower(${couponCode})
              AND status = true
              AND deleted_at IS NULL
            LIMIT 1
          `)
        : Promise.resolve([]),
      dto.is_wallet_used
        ? this.prisma.$queryRaw<{ wallet_id: string; balance: number }[]>(Prisma.sql`
            SELECT wallet_id, balance::float8 AS balance
            FROM wallet
            WHERE lower(user_email_id) = lower(${user.email})
              AND status = true
            LIMIT 1
          `)
        : Promise.resolve([]),
      this.loadAvailabilityContext(
        String(dto.society_id),
        socStart,
        socEnd,
        today,
        nowIst,
        dto.booking_date,
        dto.booking_date,
      ),
    ]);

    const durationRow = durationRows[0];
    if (!durationRow) {
      throw new BadRequestException({
        success: false,
        message: 'Selected duration is not available for this society',
        errors: [],
      });
    }

    const bookingTypeLower = dto.booking_type.trim().toLowerCase();
    if (
      (bookingTypeLower === 'instant' || bookingTypeLower === 'instance') &&
      durationRow.acceptInstance === false
    ) {
      throw new BadRequestException({
        success: false,
        message: 'Instant booking is not enabled for this duration',
        errors: [],
      });
    }
    if (
      (bookingTypeLower === 'schedule' || bookingTypeLower === 'scheduled') &&
      durationRow.acceptSchedule === false
    ) {
      throw new BadRequestException({
        success: false,
        message: 'Scheduled booking is not enabled for this duration',
        errors: [],
      });
    }

    if (dto.is_pass_booking) {
      const passRow = passRows[0];
      if (!passRow) {
        throw new BadRequestException({
          success: false,
          message: 'Active pass not found or has no remaining visits',
          errors: [],
        });
      }
      const passMinutes = parsePassMinutes(passRow.duration);
      if (passMinutes !== null && passMinutes !== dto.duration) {
        throw new BadRequestException({
          success: false,
          message: 'Selected pass does not cover this duration',
          errors: [],
        });
      }
    }

    // Validate slot/expert availability using getAvailability engine
    if (availabilityCtx.shifts.size === 0) {
      throw new BadRequestException({
        success: false,
        message: 'No experts available for this society',
        errors: [],
      });
    }

    const bookingDayBase = dayBaseMin(dto.booking_date);
    let dbExpertId: string | null = null;
    let resolvedExpertName: string | null = null;

    if (dto.is_expert_booking) {
      const expert = expertRows[0];
      if (!expert || !expert.status) {
        throw new BadRequestException({
          success: false,
          message: 'Selected expert does not exist or is inactive',
          errors: [],
        });
      }
      const expertShifts = availabilityCtx.shifts.get(chosenExpertId);
      if (
        !expertShifts ||
        !this.isExpertFree(
          availabilityCtx,
          chosenExpertId,
          expertShifts,
          dto.booking_date,
          bookingDayBase,
          startMin,
          dto.duration,
        )
      ) {
        throw new BadRequestException({
          success: false,
          message: 'Selected expert is not available for the chosen date and time',
          errors: [],
        });
      }
      dbExpertId = expert.expertId;
      resolvedExpertName = dto.expert_name ?? expert.name ?? null;
    } else {
      let anyExpertFree = false;
      for (const [expId, expShifts] of availabilityCtx.shifts) {
        if (
          this.isExpertFree(
            availabilityCtx,
            expId,
            expShifts,
            dto.booking_date,
            bookingDayBase,
            startMin,
            dto.duration,
          )
        ) {
          anyExpertFree = true;
          break;
        }
      }
      if (!anyExpertFree) {
        throw new BadRequestException({
          success: false,
          message: 'No expert is available for the selected date and time',
          errors: [],
        });
      }
      // Option A: save NULL when no expert is chosen, never auto-pick an expert
      dbExpertId = null;
      resolvedExpertName = null;
    }

    // 3. Backend price, fee, GST, coupon & wallet verification (integer paise math)
    const bookingCount = bookingCountRows[0]?.total ?? 0;
    const userType = bookingCount === 0 ? 'first' : bookingCount <= 10 ? 'second' : 'regular';
    const rawTierPrice =
      userType === 'first'
        ? (durationRow.firstPrice ?? durationRow.price)
        : userType === 'second'
          ? (durationRow.secondPrice ?? durationRow.price)
          : (durationRow.regularPrice ?? durationRow.price);

    const expectedMrp = round2(durationRow.price);
    const expectedSellingPrice = dto.is_pass_booking ? 0 : round2(rawTierPrice);
    const expectedMobilityFee = round2(durationRow.expertMobilityFee ?? 0);
    const expectedPlatformFee = round2(durationRow.platformFee ?? 0);
    const halfTaxRate = (Number(durationRow.govtTax ?? 5) / 2) / 100;
    const expectedCgst = round2(expectedSellingPrice * halfTaxRate);
    const expectedSgst = round2(expectedSellingPrice * halfTaxRate);

    if (!moneyMatches(dto.mrp, expectedMrp)) {
      throw new BadRequestException({
        success: false,
        message: `Invalid mrp: expected ${expectedMrp}`,
        errors: [{ field: 'mrp', message: `Expected ${expectedMrp}` }],
      });
    }
    if (!moneyMatches(dto.selling_price, expectedSellingPrice)) {
      throw new BadRequestException({
        success: false,
        message: `Invalid selling_price: expected ${expectedSellingPrice}`,
        errors: [{ field: 'selling_price', message: `Expected ${expectedSellingPrice}` }],
      });
    }
    if (!moneyMatches(dto.expert_mobility_fee, expectedMobilityFee)) {
      throw new BadRequestException({
        success: false,
        message: `Invalid expert_mobility_fee: expected ${expectedMobilityFee}`,
        errors: [{ field: 'expert_mobility_fee', message: `Expected ${expectedMobilityFee}` }],
      });
    }
    if (!moneyMatches(dto.platform_fee, expectedPlatformFee)) {
      throw new BadRequestException({
        success: false,
        message: `Invalid platform_fee: expected ${expectedPlatformFee}`,
        errors: [{ field: 'platform_fee', message: `Expected ${expectedPlatformFee}` }],
      });
    }
    if (!moneyMatches(dto.cgst, expectedCgst)) {
      throw new BadRequestException({
        success: false,
        message: `Invalid cgst: expected ${expectedCgst}`,
        errors: [{ field: 'cgst', message: `Expected ${expectedCgst}` }],
      });
    }
    if (!moneyMatches(dto.sgst, expectedSgst)) {
      throw new BadRequestException({
        success: false,
        message: `Invalid sgst: expected ${expectedSgst}`,
        errors: [{ field: 'sgst', message: `Expected ${expectedSgst}` }],
      });
    }

    const grossPaise =
      toPaise(expectedSellingPrice) +
      toPaise(expectedMobilityFee) +
      toPaise(expectedPlatformFee) +
      toPaise(expectedCgst) +
      toPaise(expectedSgst);

    // Coupon discount validation
    let couponDiscountPaise = 0;
    if (couponCode) {
      const coupon = couponRows[0];
      if (!coupon) {
        throw new BadRequestException({
          success: false,
          message: 'Invalid or inactive coupon_code',
          errors: [{ field: 'coupon_code', message: 'Coupon not found or inactive' }],
        });
      }
      const nowMs = Date.now();
      if (
        (coupon.valid_from && coupon.valid_from.getTime() > nowMs) ||
        (coupon.valid_to && coupon.valid_to.getTime() < nowMs)
      ) {
        throw new BadRequestException({
          success: false,
          message: 'Coupon has expired or is not active yet',
          errors: [],
        });
      }
      if (coupon.total_usage_limit !== null && coupon.used_count >= coupon.total_usage_limit) {
        throw new BadRequestException({
          success: false,
          message: 'Coupon usage limit reached',
          errors: [],
        });
      }
      if (coupon.per_user_limit !== null) {
        const usageRes = await this.prisma.$queryRaw<{ used: number }[]>(Prisma.sql`
          SELECT count(*)::int AS used
          FROM coupon_usages
          WHERE coupon_id = ${coupon.id}
            AND user_id = ${authUserId}
            AND status = 'used'
        `);
        if ((usageRes[0]?.used ?? 0) >= coupon.per_user_limit) {
          throw new BadRequestException({
            success: false,
            message: 'Per-user coupon usage limit reached',
            errors: [],
          });
        }
      }

      const grossRupees = grossPaise / 100;
      if (grossRupees < Number(coupon.minimum_order_value ?? 0)) {
        throw new BadRequestException({
          success: false,
          message: `Order total must be at least ₹${coupon.minimum_order_value} to use this coupon`,
          errors: [],
        });
      }

      const isPercent = coupon.discount_type.toLowerCase().includes('percent');
      const rawDiscountPaise = isPercent
        ? Math.round((grossPaise * Number(coupon.discount_value)) / 100)
        : toPaise(Number(coupon.discount_value));
      const maxCapPaise =
        coupon.maximum_discount_amount !== null
          ? toPaise(Number(coupon.maximum_discount_amount))
          : rawDiscountPaise;
      couponDiscountPaise = Math.max(0, Math.min(grossPaise, rawDiscountPaise, maxCapPaise));
    }

    const afterCouponPaise = Math.max(0, grossPaise - couponDiscountPaise);

    // Wallet validation (keyed by user_email_id; never deducted in initiatebooking)
    const walletUsagePaise = dto.is_wallet_used ? toPaise(dto.wallet_usage) : 0;
    if (dto.is_wallet_used && walletUsagePaise > 0) {
      const walletRow = walletRows[0];
      if (!walletRow || toPaise(walletRow.balance) < walletUsagePaise) {
        throw new BadRequestException({
          success: false,
          message: 'Insufficient wallet balance',
          errors: [{ field: 'wallet_usage', message: 'Insufficient wallet balance' }],
        });
      }
      if (walletUsagePaise > afterCouponPaise) {
        throw new BadRequestException({
          success: false,
          message: 'wallet_usage cannot exceed payable order amount',
          errors: [{ field: 'wallet_usage', message: 'Exceeds payable amount' }],
        });
      }
    }

    const payablePaise = Math.max(0, afterCouponPaise - walletUsagePaise);

    if (Math.abs(toPaise(dto.total_amount) - payablePaise) > 1) {
      const expectedTotal = round2(payablePaise / 100);
      throw new BadRequestException({
        success: false,
        message: `Invalid total_amount: expected ${expectedTotal}`,
        errors: [{ field: 'total_amount', message: `Expected ${expectedTotal}` }],
      });
    }

    if (payablePaise >= 1 && payablePaise <= 99) {
      throw new BadRequestException({
        success: false,
        message: 'Payable amount must be ₹0 or at least ₹1.00 (100 paise) for Razorpay',
        errors: [],
      });
    }

    // 4. Transactional duplicate check & pending booking insert with advisory lock
    const startedTimeIso = `${dto.booking_date}T${normalizedTime}+05:30`;
    const lockKey = `${authUserId}|${dto.society_id}|${dto.booking_date}|${normalizedTime}`;
    const totalAmountRupees = payablePaise / 100;
    const walletUsageRupees = walletUsagePaise / 100;
    const resolvedLocality = dto.locality ?? society.locality;

    const txResult = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);

      const existingRows = await tx.$queryRaw<{
        bookingId: string;
        societyId: string;
        passId: string;
        nestPassBookingId: string;
        expertId: string;
        expertName: string;
        expertPhoto: string;
        totalAmount: number;
        razorpayOrderId: string | null;
      }[]>(Prisma.sql`
        SELECT booking_id::text                   AS "bookingId",
               society_id::text                   AS "societyId",
               COALESCE(pass_id, '')              AS "passId",
               COALESCE(nest_pass_booking_id, '') AS "nestPassBookingId",
               COALESCE(expert_id, '')            AS "expertId",
               COALESCE(expert_name, '')          AS "expertName",
               COALESCE(expert_photo, '')         AS "expertPhoto",
               total_amount::float8               AS "totalAmount",
               razorpay_order_id                  AS "razorpayOrderId"
        FROM nest_bookings
        WHERE user_id = ${authUserId}
          AND society_id = ${dto.society_id}::bigint
          AND booking_date = ${dto.booking_date}::date
          AND booking_time = ${normalizedTime}::time
          AND status = false
          AND lower(COALESCE(status_label, '')) = ${BOOKING_STATUS.PENDING}
          AND created_at >= NOW() - interval '15 minutes'
        ORDER BY created_at DESC
        LIMIT 1
      `);

      if (existingRows.length > 0) {
        const existing = existingRows[0];
        return {
          bookingId: existing.bookingId,
          passId: existing.passId,
          nestPassBookingId: existing.nestPassBookingId,
          expertId: existing.expertId,
          expertName: existing.expertName,
          expertPhoto: existing.expertPhoto,
          existingOrderId: existing.razorpayOrderId,
          amountPaise: toPaise(existing.totalAmount),
        };
      }

      const inserted = await tx.$queryRaw<{
        bookingId: string;
        passId: string;
        nestPassBookingId: string;
        expertId: string;
        expertName: string;
        expertPhoto: string;
      }[]>(Prisma.sql`
        INSERT INTO nest_bookings (
          status,
          status_label,
          total_amount,
          wallet_usage,
          expert_id,
          user_address,
          locality,
          started_time,
          duration,
          user_name,
          booking_type,
          payment_status,
          user_phone_number,
          payment_method,
          user_email_id,
          expert_name,
          surge_fee,
          platform_fee,
          latitude,
          longitude,
          society_name,
          otp_verification,
          mrp,
          expert_photo,
          coupon_code,
          pass_id,
          is_pass_booking,
          nest_pass_booking_id,
          wallet_deducted,
          created_by,
          updated_by,
          user_id,
          society_id,
          selling_price,
          expert_mobility_fee,
          "flat_no/floor_no",
          "building/tower_name",
          booking_date,
          booking_time,
          is_wallet_used,
          cgst,
          sgst,
          igst,
          user_address_id
        ) VALUES (
          false,
          ${BOOKING_STATUS.PENDING},
          ${totalAmountRupees}::numeric,
          ${walletUsageRupees}::numeric,
          ${dbExpertId},
          ${dto.user_address},
          ${resolvedLocality},
          ${startedTimeIso}::timestamptz,
          (${dto.duration}::int * interval '1 minute'),
          ${dto.user_name},
          ${dto.booking_type},
          false,
          ${dto.user_phone_number},
          ${dto.payment_method ?? (payablePaise === 0 ? 'free' : 'razorpay')},
          ${dto.user_email_id ?? user.email},
          ${resolvedExpertName},
          0,
          ${expectedPlatformFee}::numeric,
          ${address.latitude},
          ${address.longitude},
          ${society.name},
          false,
          ${expectedMrp}::numeric,
          ${dto.is_expert_booking ? (dto.expert_photo ?? null) : null},
          ${couponCode || null},
          ${dto.is_pass_booking ? dto.pass_id! : null},
          ${dto.is_pass_booking},
          ${dto.is_pass_booking ? dto.nest_pass_booking_id! : null},
          false,
          ${authUserId},
          ${authUserId},
          ${authUserId},
          ${dto.society_id}::bigint,
          ${expectedSellingPrice}::numeric,
          ${expectedMobilityFee}::numeric,
          ${dto['flat_no/floor_no'] ?? null},
          ${dto['building/tower_name'] ?? null},
          ${dto.booking_date}::date,
          ${normalizedTime}::time,
          ${dto.is_wallet_used},
          ${expectedCgst}::numeric,
          ${expectedSgst}::numeric,
          0,
          ${dto.user_address_id}::uuid
        )
        RETURNING booking_id::text                   AS "bookingId",
                  COALESCE(pass_id, '')              AS "passId",
                  COALESCE(nest_pass_booking_id, '') AS "nestPassBookingId",
                  COALESCE(expert_id, '')            AS "expertId",
                  COALESCE(expert_name, '')          AS "expertName",
                  COALESCE(expert_photo, '')         AS "expertPhoto"
      `);

      return {
        bookingId: inserted[0].bookingId,
        passId: inserted[0].passId,
        nestPassBookingId: inserted[0].nestPassBookingId,
        expertId: inserted[0].expertId,
        expertName: inserted[0].expertName,
        expertPhoto: inserted[0].expertPhoto,
        existingOrderId: null as string | null,
        amountPaise: payablePaise,
      };
    });

    // 8. If payable amount is 0 (pass or wallet covers everything), skip Razorpay
    if (txResult.amountPaise === 0) {
      return {
        booking_id: txResult.bookingId,
        table_id: txResult.bookingId,
        society_id: dto.society_id,
        pass_id: txResult.passId,
        nest_pass_booking_id: txResult.nestPassBookingId,
        expert_id: txResult.expertId,
        expert_name: txResult.expertName,
        expert_photo: txResult.expertPhoto,
        payment_required: false,
        amount: 0,
        currency: 'INR',
      };
    }

    // Retry returning existing Razorpay order if duplicate pending booking already has one
    if (txResult.existingOrderId) {
      return {
        booking_id: txResult.bookingId,
        table_id: txResult.bookingId,
        society_id: dto.society_id,
        pass_id: txResult.passId,
        nest_pass_booking_id: txResult.nestPassBookingId,
        expert_id: txResult.expertId,
        expert_name: txResult.expertName,
        expert_photo: txResult.expertPhoto,
        payment_required: true,
        razorpay_order_id: txResult.existingOrderId,
        razorpay_key_id: this.razorpayService.getKeyId(),
        amount: txResult.amountPaise,
        currency: 'INR',
      };
    }

    // 5. Create Razorpay order OUTSIDE the DB transaction
    const receipt = `nb_${txResult.bookingId.replace(/-/g, '').slice(0, 32)}`;
    let orderResult: { orderId: string; amount: number; currency: string };
    try {
      orderResult = await this.razorpayService.createOrder({
        amountPaise: txResult.amountPaise,
        currency: 'INR',
        receipt,
        notes: { booking_id: txResult.bookingId },
      });
    } catch (err) {
      // 7. Mark booking failed on Razorpay order error (never paid, never confirmed)
      try {
        await this.prisma.$executeRaw(Prisma.sql`
          UPDATE nest_bookings
          SET status = false,
              status_label = ${BOOKING_STATUS.FAILED},
              payment_status = false,
              updated_by = ${authUserId},
              updated_at = NOW()
          WHERE booking_id = ${txResult.bookingId}::uuid
        `);
      } catch (updateErr) {
        this.logger.error(
          `Failed to mark booking ${txResult.bookingId} as failed: ${
            updateErr instanceof Error ? updateErr.message : String(updateErr)
          }`,
        );
      }
      throw err;
    }

    // 6. Save Razorpay order ID in nest_bookings.razorpay_order_id
    await this.prisma.$executeRaw(Prisma.sql`
      UPDATE nest_bookings
      SET razorpay_order_id = ${orderResult.orderId},
          updated_by = ${authUserId},
          updated_at = NOW()
      WHERE booking_id = ${txResult.bookingId}::uuid
    `);

    return {
      booking_id: txResult.bookingId,
      table_id: txResult.bookingId,
      society_id: dto.society_id,
      pass_id: txResult.passId,
      nest_pass_booking_id: txResult.nestPassBookingId,
      expert_id: txResult.expertId,
      expert_name: txResult.expertName,
      expert_photo: txResult.expertPhoto,
      payment_required: true,
      razorpay_order_id: orderResult.orderId,
      razorpay_key_id: this.razorpayService.getKeyId(),
      amount: txResult.amountPaise,
      currency: 'INR',
    };
  }

  /* ================================================================ */
  /* POST /verifypayment                                               */
  /* ================================================================ */
  async verifyPayment(authUserId: string, dto: VerifyPaymentDto): Promise<VerifyPaymentData> {
    const [rows, paymentOwnerRows] = await Promise.all([
      this.prisma.$queryRaw<
        {
          bookingId: string;
          societyId: string;
          userId: string;
          expertId: string;
          expertName: string;
          expertPhoto: string;
          statusLabel: string;
          paymentStatus: boolean;
          paymentId: string;
          razorpayOrderId: string | null;
          totalAmount: number;
        }[]
      >(Prisma.sql`
        SELECT booking_id::text                                                               AS "bookingId",
               society_id::text                                                               AS "societyId",
               user_id                                                                        AS "userId",
               COALESCE(expert_id, '')                                                        AS "expertId",
               COALESCE(expert_name, '')                                                      AS "expertName",
               COALESCE(expert_photo, '')                                                     AS "expertPhoto",
               COALESCE(NULLIF(status_label, ''), CASE WHEN status THEN 'assigned' ELSE 'pending' END) AS "statusLabel",
               COALESCE(payment_status, false)                                                AS "paymentStatus",
               COALESCE(payment_id, '')                                                       AS "paymentId",
               razorpay_order_id                                                              AS "razorpayOrderId",
               COALESCE(total_amount, 0)::float8                                              AS "totalAmount"
        FROM nest_bookings
        WHERE booking_id = ${dto.booking_id}::uuid
        LIMIT 1
      `),
      this.prisma.$queryRaw<{ bookingId: string }[]>(Prisma.sql`
        SELECT booking_id::text AS "bookingId"
        FROM nest_bookings
        WHERE payment_id = ${dto.razorpay_payment_id}
          AND booking_id <> ${dto.booking_id}::uuid
        LIMIT 1
      `),
    ]);

    const booking = rows[0];
    if (!booking) {
      throw new NotFoundException({
        success: false,
        message: 'Booking not found',
        errors: [],
      });
    }

    if (booking.userId !== authUserId) {
      throw new ForbiddenException({
        success: false,
        message: 'Booking does not belong to authenticated user',
        errors: [{ field: 'booking_id', message: 'Forbidden for this booking' }],
      });
    }

    if (!booking.razorpayOrderId || booking.razorpayOrderId !== dto.razorpay_order_id) {
      throw new BadRequestException({
        success: false,
        message: 'razorpay_order_id does not match booking',
        errors: [{ field: 'razorpay_order_id', message: 'Order ID mismatch' }],
      });
    }

    if (paymentOwnerRows.length > 0) {
      throw new BadRequestException({
        success: false,
        message: 'Payment ID is already associated with another booking',
        errors: [{ field: 'razorpay_payment_id', message: 'Duplicate payment_id' }],
      });
    }

    const isValidSignature = this.razorpayService.verifySignature(
      dto.razorpay_order_id,
      dto.razorpay_payment_id,
      dto.razorpay_signature,
    );
    if (!isValidSignature) {
      this.logger.warn(`Invalid Razorpay signature on verifypayment for booking ${booking.bookingId}`);
      throw new BadRequestException({
        success: false,
        message: 'Invalid payment signature',
        errors: [{ field: 'razorpay_signature', message: 'Signature verification failed' }],
      });
    }

    // Already paid bookings: prevent overwriting with a different payment_id; return idempotently if already processed
    if (booking.paymentStatus) {
      if (booking.paymentId && booking.paymentId !== dto.razorpay_payment_id) {
        throw new BadRequestException({
          success: false,
          message: 'Booking is already paid with a different payment ID',
          errors: [{ field: 'razorpay_payment_id', message: 'Payment ID mismatch' }],
        });
      }

      if (booking.expertId || booking.statusLabel.toLowerCase() !== 'booked') {
        return {
          booking_id: booking.bookingId,
          table_id: booking.bookingId,
          society_id: Number(booking.societyId),
          status: booking.statusLabel,
          status_label: booking.statusLabel,
          payment_status: true,
          payment_id: booking.paymentId || dto.razorpay_payment_id,
          razorpay_order_id: booking.razorpayOrderId,
          expert_id: booking.expertId,
          expert_name: booking.expertName,
          expert_photo: booking.expertPhoto,
        };
      }
    } else {
      // Verify live payment state, order match, currency, and amount directly with Razorpay
      const rzPayment = await this.razorpayService.fetchPayment(dto.razorpay_payment_id);

      if (rzPayment.orderId !== booking.razorpayOrderId) {
        throw new BadRequestException({
          success: false,
          message: 'Payment does not belong to this booking order',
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

      if (rzPayment.amountPaise !== toPaise(booking.totalAmount)) {
        throw new BadRequestException({
          success: false,
          message: 'Payment amount does not match booking amount',
          errors: [{ field: 'razorpay_payment_id', message: 'Amount mismatch' }],
        });
      }

      if (rzPayment.status === 'authorized') {
        throw new BadRequestException({
          success: false,
          message:
            'Payment is authorized but not captured yet. Once captured, your booking will be confirmed automatically.',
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
    }

    return this.confirmPaymentAndAssignExpert({
      bookingId: booking.bookingId,
      orderId: dto.razorpay_order_id,
      paymentId: dto.razorpay_payment_id,
      actor: authUserId,
    });
  }

  /* ================================================================ */
  /* POST /razorpay/webhook & POST /webhook/razorpay                   */
  /* ================================================================ */
  async handleRazorpayWebhook(
    rawBody: Buffer,
    signature: string,
    eventId?: string,
  ): Promise<{ success: boolean; message: string }> {
    const isValid = this.razorpayService.verifyWebhookSignature(rawBody, signature);
    if (!isValid) {
      this.logger.warn(
        `Invalid Razorpay webhook signature rejected (eventId=${eventId ?? 'none'})`,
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
            amount?: unknown;
            amount_paid?: unknown;
            currency?: unknown;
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
    let paymentId =
      typeof paymentEntity?.id === 'string' ? paymentEntity.id.trim() : '';

    if (eventName === 'payment.captured' || eventName === 'order.paid') {
      if (!orderId) {
        this.logger.warn(
          `Razorpay ${eventName} webhook missing order_id (eventId=${trimmedEventId ?? 'none'})`,
        );
        await this.recordWebhookEventIfNew(trimmedEventId, eventName, null, paymentId || null);
        return { success: true, message: 'Webhook acknowledged' };
      }

      const bookingRows = await this.prisma.$queryRaw<
        { bookingId: string; totalAmount: number }[]
      >(Prisma.sql`
        SELECT booking_id::text                   AS "bookingId",
               COALESCE(total_amount, 0)::float8  AS "totalAmount"
        FROM nest_bookings
        WHERE razorpay_order_id = ${orderId}
        LIMIT 1
      `);
      const booking = bookingRows[0];
      if (!booking) {
        this.logger.warn(
          `No nest_bookings row found for webhook order_id=${orderId} (eventId=${trimmedEventId ?? 'none'})`,
        );
        await this.recordWebhookEventIfNew(trimmedEventId, eventName, orderId, paymentId || null);
        return { success: true, message: 'Webhook acknowledged' };
      }

      let rzStatus =
        typeof paymentEntity?.status === 'string' ? paymentEntity.status.toLowerCase() : '';
      let rzAmountPaise =
        paymentEntity?.amount !== undefined ? Number(paymentEntity.amount) : Number.NaN;
      let rzCurrency =
        typeof paymentEntity?.currency === 'string'
          ? paymentEntity.currency.toUpperCase()
          : '';

      if (!paymentId || rzStatus !== 'captured' || Number.isNaN(rzAmountPaise)) {
        if (paymentId) {
          const fetched = await this.razorpayService.fetchPayment(paymentId);
          if (fetched.orderId !== orderId) {
            this.logger.warn(
              `Webhook payment/order mismatch for booking ${booking.bookingId} (eventId=${trimmedEventId ?? 'none'})`,
            );
            return { success: true, message: 'Webhook acknowledged' };
          }
          rzStatus = fetched.status.toLowerCase();
          rzAmountPaise = fetched.amountPaise;
          rzCurrency = fetched.currency.toUpperCase();
        } else {
          const orderPayments = await this.razorpayService.fetchOrderPayments(orderId);
          const capturedPayment = orderPayments.find((p) => p.status.toLowerCase() === 'captured');
          if (capturedPayment) {
            paymentId = capturedPayment.id;
            rzStatus = capturedPayment.status.toLowerCase();
            rzAmountPaise = capturedPayment.amountPaise;
            rzCurrency = capturedPayment.currency.toUpperCase();
          }
        }
      }

      if (!paymentId || rzStatus !== 'captured') {
        this.logger.warn(
          `Webhook ${eventName} skipped for booking ${booking.bookingId}: payment not captured`,
        );
        return { success: true, message: 'Webhook acknowledged' };
      }

      if (rzCurrency !== 'INR' || rzAmountPaise !== toPaise(booking.totalAmount)) {
        this.logger.warn(
          `Webhook amount/currency mismatch for booking ${booking.bookingId}; confirmation skipped`,
        );
        return { success: true, message: 'Webhook acknowledged' };
      }

      const duplicatePaymentOwner = await this.prisma.$queryRaw<{ bookingId: string }[]>(Prisma.sql`
        SELECT booking_id::text AS "bookingId"
        FROM nest_bookings
        WHERE payment_id = ${paymentId}
          AND booking_id <> ${booking.bookingId}::uuid
        LIMIT 1
      `);
      if (duplicatePaymentOwner.length > 0) {
        this.logger.warn(
          `Webhook payment_id already belongs to another booking; skipping ${booking.bookingId}`,
        );
        return { success: true, message: 'Webhook acknowledged' };
      }

      const result = await this.confirmPaymentAndAssignExpert({
        bookingId: booking.bookingId,
        orderId,
        paymentId,
        actor: 'razorpay_webhook',
        webhookEventId: trimmedEventId,
        webhookEventType: eventName,
      });

      return {
        success: true,
        message: result.duplicateWebhook ? 'Duplicate webhook event ignored' : 'Webhook processed',
      };
    }

    if (eventName === 'payment.failed') {
      const inserted = await this.recordWebhookEventIfNew(
        trimmedEventId,
        eventName,
        orderId || null,
        paymentId || null,
      );
      if (!inserted) {
        return { success: true, message: 'Duplicate webhook event ignored' };
      }
      this.logger.warn(
        `Razorpay payment.failed webhook received for order_id=${orderId || 'unknown'} (eventId=${trimmedEventId ?? 'none'}); booking remains unpaid`,
      );
      return { success: true, message: 'Webhook acknowledged' };
    }

    await this.recordWebhookEventIfNew(
      trimmedEventId,
      eventName || 'unknown',
      orderId || null,
      paymentId || null,
    );
    return { success: true, message: 'Webhook acknowledged' };
  }

  private async recordWebhookEventIfNew(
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

  /* ================================================================ */
  /* Reusable atomic confirmation + expert assignment transaction      */
  /* ================================================================ */
  private async confirmPaymentAndAssignExpert(input: {
    bookingId: string;
    orderId: string;
    paymentId: string;
    actor: string;
    webhookEventId?: string;
    webhookEventType?: string;
  }): Promise<VerifyPaymentData & { duplicateWebhook?: boolean }> {
    const { bookingId, orderId, paymentId, actor, webhookEventId, webhookEventType } = input;

    return this.prisma.$transaction(async (tx) => {
      let duplicateWebhook = false;

      if (webhookEventId) {
        const insertedEvent = await tx.$queryRaw<{ event_id: string }[]>(Prisma.sql`
          INSERT INTO razorpay_webhook_events (
            event_id, event_type, razorpay_order_id, payment_id, status, processed_at
          )
          VALUES (
            ${webhookEventId},
            ${(webhookEventType ?? 'webhook').slice(0, 50)},
            ${orderId},
            ${paymentId},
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

      const lockedRows = await tx.$queryRaw<
        {
          bookingId: string;
          societyId: string;
          userId: string;
          expertId: string;
          expertName: string;
          expertPhoto: string;
          statusLabel: string;
          paymentStatus: boolean;
          paymentId: string;
          razorpayOrderId: string | null;
          totalAmount: number;
          sellingPrice: number;
          expertMobilityFee: number;
          platformFee: number;
          surgeFee: number;
          cgst: number;
          sgst: number;
          walletUsage: number;
          isPassBooking: boolean;
          passId: string | null;
          nestPassBookingId: string | null;
          passUpdated: boolean;
          couponCode: string | null;
          paymentMethod: string | null;
          startedTime: Date | null;
          durationMin: number | null;
          bookingDate: string | null;
          bookingTime: string | null;
        }[]
      >(Prisma.sql`
        SELECT booking_id::text                                                               AS "bookingId",
               society_id::text                                                               AS "societyId",
               user_id                                                                        AS "userId",
               COALESCE(expert_id, '')                                                        AS "expertId",
               COALESCE(expert_name, '')                                                      AS "expertName",
               COALESCE(expert_photo, '')                                                     AS "expertPhoto",
               COALESCE(NULLIF(status_label, ''), CASE WHEN status THEN 'assigned' ELSE 'pending' END) AS "statusLabel",
               COALESCE(payment_status, false)                                                AS "paymentStatus",
               COALESCE(payment_id, '')                                                       AS "paymentId",
               razorpay_order_id                                                              AS "razorpayOrderId",
               COALESCE(total_amount, 0)::float8                                              AS "totalAmount",
               COALESCE(selling_price, 0)::float8                                             AS "sellingPrice",
               COALESCE(expert_mobility_fee, 0)::float8                                       AS "expertMobilityFee",
               COALESCE(platform_fee, 0)::float8                                              AS "platformFee",
               COALESCE(surge_fee, 0)::float8                                                 AS "surgeFee",
               COALESCE(cgst, 0)::float8                                                      AS cgst,
               COALESCE(sgst, 0)::float8                                                      AS sgst,
               COALESCE(wallet_usage, 0)::float8                                              AS "walletUsage",
               COALESCE(is_pass_booking, false)                                               AS "isPassBooking",
               pass_id                                                                        AS "passId",
               nest_pass_booking_id                                                           AS "nestPassBookingId",
               COALESCE(pass_updated, false)                                                  AS "passUpdated",
               coupon_code                                                                    AS "couponCode",
               payment_method                                                                 AS "paymentMethod",
               started_time                                                                   AS "startedTime",
               (EXTRACT(EPOCH FROM duration) / 60)::int                                       AS "durationMin",
               to_char(booking_date, 'YYYY-MM-DD')                                            AS "bookingDate",
               to_char(booking_time, 'HH24:MI')                                               AS "bookingTime"
        FROM nest_bookings
        WHERE booking_id = ${bookingId}::uuid
        FOR UPDATE
      `);

      const b = lockedRows[0];
      if (!b) {
        throw new NotFoundException({
          success: false,
          message: 'Booking not found',
          errors: [],
        });
      }

      if (duplicateWebhook) {
        return {
          booking_id: b.bookingId,
          table_id: b.bookingId,
          society_id: Number(b.societyId),
          status: b.statusLabel,
          status_label: b.statusLabel,
          payment_status: b.paymentStatus,
          payment_id: b.paymentId || paymentId,
          razorpay_order_id: b.razorpayOrderId ?? orderId,
          expert_id: b.expertId,
          expert_name: b.expertName,
          expert_photo: b.expertPhoto,
          duplicateWebhook: true,
        };
      }

      if (b.paymentStatus && b.paymentId && b.paymentId !== paymentId) {
        throw new BadRequestException({
          success: false,
          message: 'Booking is already paid with a different payment ID',
          errors: [{ field: 'razorpay_payment_id', message: 'Payment ID mismatch' }],
        });
      }

      // Already confirmed & assigned (or no longer waiting assignment): return idempotently without modifying anything
      if (b.paymentStatus && (b.expertId || b.statusLabel.toLowerCase() !== 'booked')) {
        return {
          booking_id: b.bookingId,
          table_id: b.bookingId,
          society_id: Number(b.societyId),
          status: b.statusLabel,
          status_label: b.statusLabel,
          payment_status: true,
          payment_id: b.paymentId || paymentId,
          razorpay_order_id: b.razorpayOrderId ?? orderId,
          expert_id: b.expertId,
          expert_name: b.expertName,
          expert_photo: b.expertPhoto,
        };
      }

      // First-time payment confirmation writes (pass decrement & coupon usage; wallet deduction intentionally disabled)
      let passUpdated = b.passUpdated;
      if (!b.paymentStatus) {
        if (b.isPassBooking && b.nestPassBookingId && !b.passUpdated) {
          const passRows = await tx.$queryRaw<
            { booking_id: string; remaining_visits: number | null }[]
          >(Prisma.sql`
            SELECT booking_id, remaining_visits
            FROM nestpass_booking
            WHERE booking_id = ${b.nestPassBookingId}
              AND user_id = ${b.userId}
            FOR UPDATE
            LIMIT 1
          `);
          const passRow = passRows[0];
          if (passRow && (passRow.remaining_visits === null || passRow.remaining_visits > 0)) {
            await tx.$executeRaw(Prisma.sql`
              UPDATE nestpass_booking
              SET remaining_visits = CASE
                    WHEN remaining_visits IS NULL THEN NULL
                    ELSE GREATEST(0, remaining_visits - 1)
                  END,
                  completed_visits = completed_visits + 1,
                  updated_by = ${actor},
                  updated_at = NOW()
              WHERE booking_id = ${passRow.booking_id}
            `);
            passUpdated = true;
          } else {
            this.logger.warn(
              `Pass update skipped for booking ${b.bookingId}: pass not found or no remaining visits`,
            );
          }
        }

        const couponCode = b.couponCode?.trim() ?? '';
        if (couponCode) {
          const grossPaise =
            toPaise(b.sellingPrice) +
            toPaise(b.expertMobilityFee) +
            toPaise(b.platformFee) +
            toPaise(b.surgeFee) +
            toPaise(b.cgst) +
            toPaise(b.sgst);
          const discountPaise =
            grossPaise - toPaise(b.totalAmount) - toPaise(b.walletUsage);

          if (discountPaise > 0) {
            const couponRows = await tx.$queryRaw<
              { id: string; code: string; discountType: string }[]
            >(Prisma.sql`
              SELECT id, code, discount_type AS "discountType"
              FROM coupons
              WHERE lower(code) = lower(${couponCode})
              FOR UPDATE
              LIMIT 1
            `);
            const couponRow = couponRows[0];
            if (couponRow) {
              const existingUsage = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
                SELECT id
                FROM coupon_usages
                WHERE coupon_id = ${couponRow.id}
                  AND order_id = ${b.bookingId}
                LIMIT 1
              `);
              if (existingUsage.length === 0) {
                const cuId = `CU_${crypto.randomBytes(12).toString('hex')}`;
                const mappedDiscountType = couponRow.discountType
                  .toLowerCase()
                  .startsWith('percent')
                  ? 'percentage'
                  : 'flat';
                const discountRupees = round2(discountPaise / 100);
                const orderAmountRupees = round2(b.totalAmount);

                await tx.$executeRaw(Prisma.sql`
                  INSERT INTO coupon_usages (
                    id, coupon_id, coupon_code, user_id, order_id,
                    discount_amount, order_amount, status, used_at,
                    discount_type, applied_to, payment_mode,
                    created_by, updated_by
                  )
                  VALUES (
                    ${cuId}, ${couponRow.id}, ${couponRow.code}, ${b.userId}, ${b.bookingId},
                    ${discountRupees}::numeric, ${orderAmountRupees}::numeric, 'used', NOW(),
                    ${mappedDiscountType}, 'nest_booking', ${b.paymentMethod ?? 'razorpay'},
                    ${actor}, ${actor}
                  )
                `);

                await tx.$executeRaw(Prisma.sql`
                  UPDATE coupons
                  SET used_count = used_count + 1,
                      updated_by = ${actor},
                      updated_at = NOW()
                  WHERE id = ${couponRow.id}
                `);
              }
            } else {
              this.logger.warn(
                `Coupon usage skipped for booking ${b.bookingId}: coupon code not found`,
              );
            }
          }
        }
      }

      // Automatic expert assignment (or verification of pre-chosen expert) with concurrency locks
      const assigned = await this.assignExpertAtomicallyTx(tx, {
        bookingId: b.bookingId,
        societyId: b.societyId,
        preferredExpertId: b.expertId,
        bookingDate: b.bookingDate,
        bookingTime: b.bookingTime,
        startedTime: b.startedTime,
        durationMin: b.durationMin,
      });

      const finalStatusLabel = assigned ? BOOKING_STATUS.ASSIGNED : BOOKING_STATUS.BOOKED;
      const finalExpertId = assigned ? assigned.expertId : '';
      const finalExpertName = assigned ? assigned.expertName : '';
      const finalExpertPhoto = assigned ? assigned.expertPhoto : '';

      // Update payment & assignment details (set status = true for both booked and assigned)
      await tx.$executeRaw(Prisma.sql`
        UPDATE nest_bookings
        SET status = true,
            status_label = ${finalStatusLabel},
            payment_id = ${paymentId},
            payment_status = true,
            confirmed_at = COALESCE(confirmed_at, NOW()),
            confirmation_done = true,
            wallet_deducted = false,
            pass_updated = ${passUpdated},
            expert_id = ${finalExpertId || null},
            expert_name = ${finalExpertName || null},
            expert_photo = ${finalExpertPhoto || null},
            updated_by = ${actor},
            updated_at = NOW()
        WHERE booking_id = ${b.bookingId}::uuid
      `);

      return {
        booking_id: b.bookingId,
        table_id: b.bookingId,
        society_id: Number(b.societyId),
        status: finalStatusLabel,
        status_label: finalStatusLabel,
        payment_status: true,
        payment_id: paymentId,
        razorpay_order_id: b.razorpayOrderId ?? orderId,
        expert_id: finalExpertId,
        expert_name: finalExpertName,
        expert_photo: finalExpertPhoto,
      };
    }, { maxWait: 10000, timeout: 15000 });
  }

  /**
   * Selects and locks the best available expert for the requested slot inside the caller's transaction.
   * Priority:
   * 1. Pre-chosen expert if still free under lock,
   * 2. Online first (expert_live_tracking.online_status = true),
   * 3. Fewest blocking bookings on bookingDate,
   * 4. Deterministic expert_id ASC.
   */
  private async assignExpertAtomicallyTx(
    tx: Prisma.TransactionClient,
    args: {
      bookingId: string;
      societyId: string;
      preferredExpertId: string;
      bookingDate: string | null;
      bookingTime: string | null;
      startedTime: Date | null;
      durationMin: number | null;
    },
  ): Promise<{ expertId: string; expertName: string; expertPhoto: string } | null> {
    if (!args.bookingDate || !args.bookingTime || !args.startedTime || !args.durationMin || args.durationMin <= 0) {
      return null;
    }

    const bookingStartMin = hhmmToMin(args.bookingTime);
    if (bookingStartMin === null) return null;
    const bookingEndMin = bookingStartMin + args.durationMin;

    // Fetch experts actively mapped to this society and verified as active NEST experts in user_masters
    const mappedExperts = await tx.$queryRaw<
      {
        expertId: string;
        expertName: string;
        expertPhoto: string;
        onlineStatus: boolean;
        shiftStart: string | null;
        shiftEnd: string | null;
      }[]
    >(Prisma.sql`
      SELECT esm.expert_id                           AS "expertId",
             COALESCE(um.name, '')                   AS "expertName",
             COALESCE(elt.expert_image, '')          AS "expertPhoto",
             COALESCE(elt.online_status, false)      AS "onlineStatus",
             to_char(esm.shift_start_time, 'HH24:MI') AS "shiftStart",
             to_char(esm.shift_end_time,   'HH24:MI') AS "shiftEnd"
      FROM expert_society_master esm
      INNER JOIN user_masters um
        ON um.expert_id = esm.expert_id
      LEFT JOIN expert_live_tracking elt
        ON elt.expert_id = esm.expert_id
      WHERE esm.society_id = ${args.societyId}::bigint
        AND esm.is_active = true
        AND um."isNestExpert" = true
        AND um.status = true
        AND um.expert_id IS NOT NULL
        AND um.expert_id <> ''
    `);

    const eligibleMap = new Map<
      string,
      { expertId: string; expertName: string; expertPhoto: string; onlineStatus: boolean }
    >();
    for (const row of mappedExperts) {
      const s = hhmmToMin(row.shiftStart);
      const e = hhmmToMin(row.shiftEnd);
      if (s === null || e === null || e <= s) continue;
      if (bookingStartMin >= s && bookingEndMin <= e && !eligibleMap.has(row.expertId)) {
        eligibleMap.set(row.expertId, {
          expertId: row.expertId,
          expertName: row.expertName,
          expertPhoto: row.expertPhoto,
          onlineStatus: row.onlineStatus,
        });
      }
    }

    if (eligibleMap.size === 0) {
      return null;
    }

    const candidateIds = [...eligibleMap.keys()].sort();

    // Lock candidate experts in deterministic ascending expert_id order so concurrent payments cannot double-assign
    await tx.$queryRaw(Prisma.sql`
      SELECT "userId"
      FROM user_masters
      WHERE expert_id = ANY(${candidateIds}::text[])
      ORDER BY expert_id ASC
      FOR UPDATE
    `);

    const slotEnd = new Date(args.startedTime.getTime() + args.durationMin * 60000);

    const [leaveRows, overlappingRows, dailyCountRows] = await Promise.all([
      tx.$queryRaw<{ expertId: string; startTime: string | null; endTime: string | null }[]>(
        Prisma.sql`
          SELECT expert_id                      AS "expertId",
                 to_char(start_time, 'HH24:MI') AS "startTime",
                 to_char(end_time,   'HH24:MI') AS "endTime"
          FROM expertleave_request
          WHERE expert_id = ANY(${candidateIds}::text[])
            AND status = true
            AND leave_date = ${args.bookingDate}::date
        `,
      ),
      tx.$queryRaw<{ expertId: string }[]>(Prisma.sql`
        SELECT DISTINCT b.expert_id AS "expertId"
        FROM nest_bookings b
        WHERE b.booking_id <> ${args.bookingId}::uuid
          AND b.expert_id = ANY(${candidateIds}::text[])
          AND b.started_time IS NOT NULL
          AND (
            ((b.status_label IS NULL OR trim(b.status_label) = '') AND b.status = true)
            OR lower(COALESCE(b.status_label, '')) = ANY(${BLOCKING_STATUSES}::text[])
            OR (
              lower(COALESCE(b.status_label, '')) = ${BOOKING_STATUS.PENDING}
              AND b.created_at >= NOW() - interval '15 minutes'
            )
          )
          AND b.started_time < (${slotEnd}::timestamptz + interval '5 minutes')
          AND (
            COALESCE(
              b.completed_time,
              b.started_time + COALESCE(b.duration, interval '0') + COALESCE(b.extended_duration, interval '0')
            ) + interval '5 minutes'
          ) > ${args.startedTime}::timestamptz
      `),
      tx.$queryRaw<{ expertId: string; cnt: number }[]>(Prisma.sql`
        SELECT b.expert_id AS "expertId",
               count(*)::int AS cnt
        FROM nest_bookings b
        WHERE b.booking_id <> ${args.bookingId}::uuid
          AND b.expert_id = ANY(${candidateIds}::text[])
          AND b.booking_date = ${args.bookingDate}::date
          AND (
            ((b.status_label IS NULL OR trim(b.status_label) = '') AND b.status = true)
            OR lower(COALESCE(b.status_label, '')) = ANY(${COMPLETED_OR_CONFIRMED_STATUSES}::text[])
          )
        GROUP BY b.expert_id
      `),
    ]);

    const excludedIds = new Set<string>(overlappingRows.map((r) => r.expertId));
    for (const l of leaveRows) {
      const ls = hhmmToMin(l.startTime);
      const le = hhmmToMin(l.endTime);
      const fullDay = ls === null || le === null || le <= ls;
      if (fullDay || (bookingStartMin < le && bookingEndMin > ls)) {
        excludedIds.add(l.expertId);
      }
    }

    const dayCountByExpert = new Map<string, number>(
      dailyCountRows.map((r) => [r.expertId, r.cnt]),
    );

    const available = candidateIds
      .filter((id) => !excludedIds.has(id))
      .map((id) => eligibleMap.get(id)!);

    if (available.length === 0) {
      return null;
    }

    if (args.preferredExpertId) {
      const preferred = available.find((e) => e.expertId === args.preferredExpertId);
      if (preferred) {
        return {
          expertId: preferred.expertId,
          expertName: preferred.expertName,
          expertPhoto: preferred.expertPhoto,
        };
      }
    }

    available.sort((a, b) => {
      if (a.onlineStatus !== b.onlineStatus) return a.onlineStatus ? -1 : 1;
      const countDiff =
        (dayCountByExpert.get(a.expertId) ?? 0) - (dayCountByExpert.get(b.expertId) ?? 0);
      if (countDiff !== 0) return countDiff;
      return a.expertId.localeCompare(b.expertId);
    });

    const chosen = available[0];
    return {
      expertId: chosen.expertId,
      expertName: chosen.expertName,
      expertPhoto: chosen.expertPhoto,
    };
  }

  /* ================================================================ */
  /* Shared availability loader & core slot engine                     */
  /* ================================================================ */
  private async loadAvailabilityContext(
    societyId: string,
    socStart: number,
    socEnd: number,
    today: string,
    nowIst: number,
    fromDate: string,
    toDate: string,
  ): Promise<Ctx> {
    const expertRows = await this.prisma.$queryRaw<ExpertShiftRow[]>(Prisma.sql`
      SELECT esm.expert_id                           AS "expertId",
             to_char(esm.shift_start_time, 'HH24:MI') AS "shiftStart",
             to_char(esm.shift_end_time,   'HH24:MI') AS "shiftEnd"
      FROM expert_society_master esm
      WHERE esm.society_id = ${societyId}::bigint
        AND esm.is_active = true
    `);

    const shifts = new Map<string, Range[]>();
    for (const r of expertRows) {
      const s = hhmmToMin(r.shiftStart);
      const e = hhmmToMin(r.shiftEnd);
      if (s === null || e === null || e <= s) continue;
      const list = shifts.get(r.expertId) ?? [];
      list.push({ start: s, end: e });
      shifts.set(r.expertId, list);
    }

    if (shifts.size === 0) {
      return {
        society: { start: socStart, end: socEnd },
        shifts,
        leaves: new Map(),
        bookings: new Map(),
        nowEpochMin: nowIst / 60000,
        today,
      };
    }

    const expertIds = [...shifts.keys()];

    const [leaveRows, bookingRows] = await Promise.all([
      this.prisma.$queryRaw<LeaveRow[]>(Prisma.sql`
        SELECT expert_id                          AS "expertId",
               to_char(leave_date, 'YYYY-MM-DD')  AS "leaveDate",
               to_char(start_time, 'HH24:MI')     AS "startTime",
               to_char(end_time,   'HH24:MI')     AS "endTime"
        FROM expertleave_request
        WHERE expert_id = ANY(${expertIds}::text[])
          AND status = true
          AND leave_date BETWEEN ${fromDate}::date AND ${toDate}::date
      `),
      // NULL / empty expert_id means "no expert chosen" and never matches an expert row.
      // 'pending' blocks only when created within the last 15 minutes; 'failed'/'cancelled' never block.
      this.prisma.$queryRaw<BookingRow[]>(Prisma.sql`
        SELECT b.expert_id AS "expertId",
               floor(extract(epoch FROM (b.started_time AT TIME ZONE 'Asia/Kolkata')) / 60)::int AS "startMin",
               floor(extract(epoch FROM (
                 COALESCE(
                   b.completed_time,
                   b.started_time + COALESCE(b.duration, interval '0') + COALESCE(b.extended_duration, interval '0')
                 ) AT TIME ZONE 'Asia/Kolkata'
               )) / 60)::int AS "endMin"
        FROM nest_bookings b
        WHERE b.expert_id IS NOT NULL
          AND b.expert_id <> ''
          AND b.expert_id = ANY(${expertIds}::text[])
          AND b.started_time IS NOT NULL
          AND b.completed_time IS NULL
          AND (
            ((b.status_label IS NULL OR trim(b.status_label) = '') AND b.status = true)
            OR lower(COALESCE(b.status_label, '')) = ANY(${BLOCKING_STATUSES}::text[])
            OR (
              lower(COALESCE(b.status_label, '')) = ${BOOKING_STATUS.PENDING}
              AND b.created_at >= NOW() - interval '15 minutes'
            )
          )
          AND (b.started_time AT TIME ZONE 'Asia/Kolkata') >= ${fromDate}::date - interval '1 day'
          AND (b.started_time AT TIME ZONE 'Asia/Kolkata') <  ${toDate}::date + interval '2 days'
      `),
    ]);

    const leaves = new Map<string, LeaveBlock[]>();
    for (const l of leaveRows) {
      const s = hhmmToMin(l.startTime);
      const e = hhmmToMin(l.endTime);
      const partial = s !== null && e !== null && e > s;
      const key = `${l.expertId}|${l.leaveDate}`;
      const list = leaves.get(key) ?? [];
      list.push({ fullDay: !partial, start: s ?? 0, end: e ?? 1440 });
      leaves.set(key, list);
    }

    const bookings = new Map<string, Range[]>();
    for (const b of bookingRows) {
      const list = bookings.get(b.expertId) ?? [];
      list.push({ start: b.startMin, end: b.endMin });
      bookings.set(b.expertId, list);
    }

    return {
      society: { start: socStart, end: socEnd },
      shifts,
      leaves,
      bookings,
      nowEpochMin: nowIst / 60000,
      today,
    };
  }

  /**
   * Every 15-minute slot of the day that fits inside the society hours
   * (and is not in the past for today), each flagged available true/false.
   * available = at least one expert assigned to this society is free for the
   * WHOLE duration (shift, approved leave, bookings in ANY society + 5 min buffer).
   */
  private computeSlots(ctx: Ctx, date: string, durationMin: number): SlotState[] {
    const base = dayBaseMin(date);
    const earliest = date === ctx.today ? ctx.nowEpochMin - base + MIN_LEAD_MIN : 0;
    const first = Math.ceil(Math.max(ctx.society.start, earliest) / SLOT_STEP_MIN) * SLOT_STEP_MIN;

    const result: SlotState[] = [];
    for (let s = first; s + durationMin <= ctx.society.end; s += SLOT_STEP_MIN) {
      let available = false;
      for (const [expertId, expertShifts] of ctx.shifts) {
        if (this.isExpertFree(ctx, expertId, expertShifts, date, base, s, durationMin)) {
          available = true;
          break;
        }
      }
      result.push({ start: s, available });
    }
    return result;
  }

  private isExpertFree(
    ctx: Ctx,
    expertId: string,
    expertShifts: Range[],
    date: string,
    dayBase: number,
    s: number,
    dur: number,
  ): boolean {
    const e = s + dur;

    if (!expertShifts.some((sh) => s >= sh.start && e <= sh.end)) return false;

    const leaveList = ctx.leaves.get(`${expertId}|${date}`);
    if (leaveList) {
      for (const l of leaveList) {
        if (l.fullDay) return false;
        if (s < l.end && e > l.start) return false;
      }
    }

    const absS = dayBase + s;
    const absE = dayBase + e;
    const list = ctx.bookings.get(expertId);
    if (list) {
      for (const b of list) {
        if (absS < b.end + BUFFER_MIN && absE + BUFFER_MIN > b.start) return false;
      }
    }
    return true;
  }
}
