import * as crypto from 'crypto';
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
import { NotificationsService } from '../notifications/notifications.service';
import { RazorpayService } from '../razorpay/razorpay.service';
import {
  fetchNestBookingDetailsRow,
  mapNestBookingDetails,
} from '../nestbooking-details/nestbooking-details.mapper';
import type { NestBookingDetails } from '../nestbooking-details/nestbooking-details.types';
import {
  BOOKING_STATUS,
  resolveBookingStatusState,
  type InitiateBookingData,
  type NestAvailabilityData,
  type NestDateOption,
  type NestDurationOption,
  type NestPassOption,
  type NestSlotOption,
  type VerifyPaymentBaseData,
  type VerifyPaymentData,
} from './nest-booking.types';
import type {
  InitiateBookingDto,
  NestAvailabilityQuery,
  VerifyPaymentDto,
} from './nest-booking.schema';
import { blockExtensionsSql } from './extension-eligibility';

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
 * Slot-blocking statuses (status_label only, lowercase).
 * Bookings with completed_time set remain in the buffer window for any status_label
 * not in NON_BUFFER_STATUSES.
 */
const BLOCKING_STATUSES: string[] = ['assigned', 'ongoing', 'reschedule', 'rescheduled', 'on the way', 'arrived'];

const NON_BUFFER_STATUSES: string[] = [
  'cancelled',
  'failed',
  'pending payment',
  'booked',
];

/**
 * Statuses that use up SOCIETY capacity when the booking has NO expert yet (expert_id IS NULL).
 * Same as BLOCKING_STATUSES plus 'booked' (paid, waiting for an expert to be assigned).
 * Used ONLY by the unassigned-bookings query. The assigned-expert blocking query still uses
 * BLOCKING_STATUSES, so experts are not blocked by 'booked' rows.
 */
const UNASSIGNED_DEMAND_STATUSES: string[] = [...BLOCKING_STATUSES, 'booked'];

/**
 * OPTIONAL (default OFF): also count fresh 'pending payment' holds (unpaid, expert_id NULL)
 * created in the last PENDING_HOLD_MINUTES minutes as used capacity.
 * OFF by default because abandoned/failed payments would block real customers for 15 minutes,
 * and one customer could block many slots by tapping "pay" and walking away.
 * Turn ON only after you decide that "never oversell" is more important than "never hide a free slot".
 */
const COUNT_PENDING_PAYMENT_HOLDS = false;
const PENDING_HOLD_MINUTES = 15;

const COMPLETED_OR_CONFIRMED_STATUSES: string[] = [
  'booked',
  'assigned',
  'ongoing',
  'reschedule',
  'rescheduled',
  'on the way',
  'arrived',
  'completed',
  'confirmed',
  'true',
];

const PENDING_PAYMENT_STATUSES: string[] = [
  BOOKING_STATUS.PENDING_PAYMENT,
  BOOKING_STATUS.PENDING,
];

const DATE_NO_LONGER_AVAILABLE_MSG =
  'Selected date is no longer available; showing the next available date';
const DATE_NO_SLOTS_MSG =
  'Selected date has no free slots; showing the next available date';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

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
  firstPrice: number | null;
  secondPrice: number | null;
  regularPrice: number | null;
  govtTax: number | null;
  expertMobilityFee: number | null;
  platformFee: number | null;
  acceptSchedule: boolean | null;
  acceptInstance: boolean | null;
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
  remainingVisits: number | null;
}
// One pass on sale (nest_pass row) for the availability "passes" section
interface PassSaleRow {
  tableId: string | null;
  passId: string; // used only to exclude passes the user already has active
  price: number | null;
  mrp: number | null;
  pricePerVisit: number | null;
  expertMobilityFee: number | null;
  platformFee: number | null;
  governmentTax: number | null;
  maximumSellingCount: number | null;
  expiryDate: Date | null; // used only to filter out expired passes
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
  lunches: Map<string, Range[]>; // absolute IST minutes, key: expertId
  bookings: Map<string, Range[]>; // absolute IST minutes, key: expertId
  unassignedBookings: Range[]; // active unassigned demand (expert_id IS NULL), absolute IST minutes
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
const shortDateLabel = (date: string): string => {
  const dt = new Date(`${date}T00:00:00Z`);
  return `${DAY_NAMES[dt.getUTCDay()]}, ${dt.getUTCDate()} ${MONTH_NAMES[dt.getUTCMonth()]}`;
};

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
const WALLET_RESERVATION_EXPIRY_MINUTES = 30;
const moneyMatches = (a: number, b: number): boolean => Math.abs(a - b) <= 0.01;

// Null-free defaults for the passes section: text -> "", number -> 0
const str = (v: string | null | undefined): string => v ?? '';
const num = (v: number | null | undefined): number =>
  v === null || v === undefined ? 0 : Number(v);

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

/** Generates a cryptographically strong 4-digit numeric OTP in range [1000, 9999]. */
export const generateFourDigitOtp = (): string => crypto.randomInt(1000, 10000).toString();

@Injectable()
export class NestBookingService {
  private readonly logger = new Logger(NestBookingService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RazorpayService) private readonly razorpayService: RazorpayService,
    @Inject(NotificationsService) private readonly notificationsService: NotificationsService,
  ) { }

  /**
   * Formats stored wall-clock date/time strings strictly without Date/timezone conversion.
   * Example: ("2026-12-25", "00:05:00") -> "25 Dec 2026 at 00:05"
   */
  private formatBookingDateTime(
    bookingDate: string | null | undefined,
    bookingTime: string | null | undefined,
  ): string {
    const dateStr = (bookingDate ?? '').trim();
    const timeStr = (bookingTime ?? '').trim();

    let formattedDate = dateStr;
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
    if (dateMatch) {
      const monthIdx = Number(dateMatch[2]) - 1;
      const monthName = MONTH_NAMES[monthIdx];
      if (monthName) {
        formattedDate = `${dateMatch[3]} ${monthName} ${dateMatch[1]}`;
      }
    }

    let formattedTime = timeStr;
    const timeMatch = /^(\d{2}):(\d{2})/.exec(timeStr);
    if (timeMatch) {
      formattedTime = `${timeMatch[1]}:${timeMatch[2]}`;
    }

    if (formattedDate && formattedTime) return `${formattedDate} at ${formattedTime}`;
    return formattedDate || formattedTime;
  }

  /**
   * Fire-and-forget push notification sent to the newly assigned expert after DB commit.
   * Never throws and never prints device tokens.
   */
  private async notifyExpertNewBooking(
    bookingId: string,
    expertId: string,
    bookingDate: string | null | undefined,
    bookingTime: string | null | undefined,
  ): Promise<void> {
    const trimmedExpertId = (expertId ?? '').trim();
    if (!trimmedExpertId) return;

    try {
      const rows = await this.prisma.$queryRaw<{ expert_fcm_token: string | null }[]>(Prisma.sql`
        SELECT expert_fcm_token
        FROM public.user_masters
        WHERE expert_id = ${trimmedExpertId}
        LIMIT 1
      `);
      const token = (rows[0]?.expert_fcm_token ?? '').trim();
      if (!token) {
        this.logger.warn(
          `Skipping NEW_BOOKING_ASSIGNED push for booking=${bookingId}: expert=${trimmedExpertId} has no expert_fcm_token`,
        );
        return;
      }

      const body = this.formatBookingDateTime(bookingDate, bookingTime);
      await this.notificationsService.sendToToken({
        token,
        title: 'New booking',
        body,
        data: {
          bookingId: String(bookingId),
          type: 'NEW_BOOKING_ASSIGNED',
        },
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Notification error';
      this.logger.warn(
        `NEW_BOOKING_ASSIGNED push failed for booking=${bookingId}: ${reason}`,
      );
    }
  }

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
      passes: [],
      userType: 'first',
      dates: [],
      durations: [],
      selectedDate: null,
      selectedDuration: null,
      slots: [],
      // New OPTIONAL fields (old clients can ignore them)
      serverDateIst: today,
      requestedDate: q.date ?? null,
      dateAdjusted: false,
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

    /* 2. booking count + durations (by society locality) + active pass + passes on sale */
    const [bookingCountRows, durationRows, passRows, passSaleRows] = await Promise.all([
      this.prisma.$queryRaw<{ total: number }[]>(Prisma.sql`
        SELECT count(*)::int AS total
        FROM nest_bookings
        WHERE user_id = ${q.user_id}
          AND (
            ((status_label IS NULL OR trim(status_label) = '') AND status = true)
            OR lower(COALESCE(status_label, '')) = ANY(${COMPLETED_OR_CONFIRMED_STATUSES}::text[])
          )
      `),
      this.prisma.$queryRaw<DurationRow[]>(Prisma.sql`
        SELECT duration,
               display_time                   AS "displayTime",
               badge,
               sequence,
               price::float8                  AS price,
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
          AND status = true
        ORDER BY sequence ASC NULLS LAST, duration ASC
      `),
      this.prisma.$queryRaw<PassRow[]>(Prisma.sql`
        SELECT npb.pass_id                        AS "passId",
               npb.booking_id                     AS "passBookingId",
               npb.remaining_visits               AS "remainingVisits",
               COALESCE(npb.duration, np.duration) AS duration
        FROM nestpass_booking npb
        LEFT JOIN nest_pass np ON np.pass_id = npb.pass_id
        WHERE npb.user_id = ${q.user_id}
          AND npb.status = true
          AND (npb.expired_on IS NULL OR npb.expired_on > now())
          AND (npb.remaining_visits IS NULL OR npb.remaining_visits > 0)
        ORDER BY npb.expired_on ASC NULLS LAST
      `),
      // Passes on sale in this society's locality (same query as the NEST Dashboard passes section)
      this.prisma.$queryRaw<PassSaleRow[]>(Prisma.sql`
        SELECT table_id::text                AS "tableId",
               pass_id                       AS "passId",
               price::float8                 AS price,
               mrp::float8                   AS mrp,
               price_per_visit::float8       AS "pricePerVisit",
               expert_mobility_fee::float8   AS "expertMobilityFee",
               platform_fee::float8          AS "platformFee",
               government_tax::float8        AS "governmentTax",
               maximum_selling_count         AS "maximumSellingCount",
               expiry_date                   AS "expiryDate"
        FROM nest_pass
        WHERE lower(trim(area_name)) = lower(trim(${society.locality}))
          AND lower(status::text) = 'true'
        ORDER BY sequence ASC NULLS LAST, pass_id ASC
      `),
    ]);

    const bookingCount = bookingCountRows[0]?.total ?? 0;
    const userType = bookingCount === 0 ? 'first' : bookingCount <= 10 ? 'second' : 'regular';
    base.userType = userType;
    base.hasActivePass = passRows.length > 0;

    // Passes the user can still buy: not expired, and not already active for this user.
    // No null values: text -> "", numbers -> 0.
    const activePassIds = new Set(passRows.map((p) => p.passId));
    const nowMs = Date.now();
    base.passes = passSaleRows
      .filter((p) => !p.expiryDate || p.expiryDate.getTime() > nowMs)
      .filter((p) => !activePassIds.has(p.passId))
      .map(
        (p): NestPassOption => ({
          table_id: str(p.tableId),
          price: num(p.price),
          mrp: num(p.mrp),
          price_per_visit: num(p.pricePerVisit),
          expert_mobility_fee: num(p.expertMobilityFee),
          platform_fee: num(p.platformFee),
          government_tax: num(p.governmentTax),
          maximum_selling_count: num(p.maximumSellingCount),
        }),
      );

    base.durations = durationRows.map((d): NestDurationOption => {
      const pass = passRows.find((p) => {
        const mins = parsePassMinutes(p.duration);
        return mins !== null && mins === d.duration;
      });
      const tierPrice =
        userType === 'first'
          ? (d.firstPrice ?? d.price)
          : userType === 'second'
            ? (d.secondPrice ?? d.price)
            : (d.regularPrice ?? d.price);
      return {
        duration: d.duration,
        displayTime: d.displayTime ?? `${d.duration} mins`,
        badge: d.badge ?? '',
        sequence: d.sequence ?? 0,
        originalPrice: d.price,
        price: pass ? 0 : tierPrice,
        govtTax: d.govtTax ?? 0,
        expertMobilityFee: d.expertMobilityFee ?? 0,
        platformFee: d.platformFee ?? 0,
        acceptSchedule: d.acceptSchedule === true,
        acceptInstant: d.acceptInstance === true,
        isPassApplied: pass !== undefined,
        passId: pass?.passId ?? '',
        passBookingId: pass?.passBookingId ?? '',
        remainingVisits: pass ? (pass.remainingVisits ?? 0) : 0,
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

    // NOTE: a stale / out-of-window date no longer throws 400.
    // The backend falls back to the first available date further below.
    const lastDay = addDays(today, SEARCH_DAYS - 1);
    const requestedInWindow = q.date !== undefined && q.date >= today && q.date <= lastDay;

    /* 3 & 4. experts, shifts, leaves, and blocking bookings ----------- */
    const fromDate = today;
    const toDate = lastDay;
    const ctx = await this.loadAvailabilityContext(
      q.society_id,
      socStart,
      socEnd,
      today,
      nowIst,
      fromDate,
      toDate,
      undefined,
      undefined,
      q.user_id,
    );

    if (ctx.shifts.size === 0) {
      return { ...base, message: 'No experts available for this society' };
    }

    /* 5. dates (max 2; skip days with no slot) ----------------------- */
    const selectedDurationOption =
      selectedDuration !== null
        ? base.durations.find((d) => d.duration === selectedDuration)
        : undefined;
    const scheduleDurations = base.durations.filter((d) => d.acceptSchedule);
    const probeDuration =
      selectedDuration !== null
        ? selectedDuration
        : scheduleDurations.length > 0
          ? Math.min(...scheduleDurations.map((d) => d.duration))
          : null;
    const dates: NestDateOption[] = [];
    if (probeDuration !== null) {
      for (let i = 0; i < SEARCH_DAYS && dates.length < MAX_DATES; i++) {
        const date = addDays(today, i);
        if (!this.computeSlots(ctx, date, probeDuration).some((s) => s.available)) continue;
        dates.push({
          date,
          label:
            date === today
              ? 'Today'
              : date === addDays(today, 1)
                ? 'Tomorrow'
                : shortDateLabel(date),
          dayName: dayName(date),
        });
      }
    }
    base.dates = dates;
    base.selectedDuration = selectedDuration;

    // Duration exists but scheduled booking is switched off for it: show all slots as unavailable.
    if (
      selectedDuration !== null &&
      selectedDurationOption &&
      !selectedDurationOption.acceptSchedule
    ) {
      const dur: number = selectedDuration;
      const shownDate: string =
        q.date !== undefined && requestedInWindow ? q.date : (dates[0]?.date ?? today);
      base.selectedDate = shownDate;
      base.dateAdjusted = q.date !== undefined && !requestedInWindow;
      base.slots = this.computeSlots(ctx, shownDate, dur).map((s) => ({
        startTime: min24(s.start),
        endTime: min24(s.start + dur),
        label: min12(s.start),
        available: false,
      }));
      base.message = 'Scheduled booking is not enabled for this duration';
      return base;
    }

    if (dates.length === 0) {
      return { ...base, message: 'No slots available' };
    }

    /* 6. slots for chosen date + duration ----------------------------- */
    if (selectedDuration !== null) {
      const dur: number = selectedDuration;
      let chosenDate: string = dates[0].date; // default: first available date
      let adjustedMessage: string | null = null;

      if (q.date !== undefined) {
        const requested = q.date;
        if (dates.some((d) => d.date === requested)) {
          chosenDate = requested;
        } else {
          base.dateAdjusted = true;
          adjustedMessage = requestedInWindow ? DATE_NO_SLOTS_MSG : DATE_NO_LONGER_AVAILABLE_MSG;
        }
      }

      base.selectedDate = chosenDate;
      const slots: NestSlotOption[] = this.computeSlots(ctx, chosenDate, dur).map((s) => ({
        startTime: min24(s.start),
        endTime: min24(s.start + dur),
        label: min12(s.start),
        available: s.available,
      }));
      base.slots = slots;
      if (!slots.some((s) => s.available)) {
        base.message = 'No slots available for the selected date';
      } else if (adjustedMessage) {
        base.message = adjustedMessage;
      }
    }

    return base;
  }

  /* ================================================================ */
  /* Public: POST /initiatebooking                                     */
  /* ================================================================ */
  async initiateBooking(authUserId: string, dto: InitiateBookingDto): Promise<InitiateBookingData> {
    if (dto.is_pass_booking && (dto.is_wallet_used || dto.wallet_usage > 0)) {
      throw new BadRequestException({
        success: false,
        message: 'Wallet payment is not supported for pass bookings',
        errors: [{ field: 'wallet_usage', message: 'Wallet payment is not supported for pass bookings' }],
      });
    }

    if (!dto.is_wallet_used && dto.wallet_usage > 0) {
      throw new BadRequestException({
        success: false,
        message: 'is_wallet_used must be true when wallet_usage is greater than 0',
        errors: [{ field: 'wallet_usage', message: 'Set is_wallet_used to true to use wallet balance' }],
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

    // Validate date window & future lead time (STRICT: a booking is never silently moved)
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
      // Expert lookup: expert_society_master + user_masters (expert name AND photo).
      // user_masters.expert_id links an expert user to expert_society_master.expert_id.
      // Only ACTIVE rows are read, so an expert with one inactive row and one active row is still found.
      dto.is_expert_booking
        ? this.prisma.$queryRaw<{ expertId: string; name: string; photo: string; status: boolean; isNestExpert: boolean }[]>(Prisma.sql`
            SELECT esm.expert_id                                   AS "expertId",
                   COALESCE(NULLIF(trim(um.name), ''), '')         AS name,
                   COALESCE(NULLIF(trim(um.expert_photo), ''), '') AS photo,
                   esm.is_active                                   AS status,
                   true                                            AS "isNestExpert"
            FROM expert_society_master esm
            LEFT JOIN user_masters um
              ON um.expert_id = esm.expert_id
            WHERE esm.expert_id = ${chosenExpertId}
              AND esm.society_id = ${dto.society_id}::bigint
              AND esm.is_active = true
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

    // Expert availability is checked AFTER booking creation (pass) or payment verification (normal).
    // Here we only validate the explicitly requested expert exists and is active, if provided.
    let dbExpertId: string | null = null;
    let resolvedExpertName: string | null = null;
    let resolvedExpertPhoto: string | null = null;

    if (dto.is_expert_booking) {
      const expert = expertRows[0];
      if (!expert || !expert.status || !expert.isNestExpert) {
        throw new BadRequestException({
          success: false,
          message: 'Selected expert does not exist or is inactive',
          errors: [],
        });
      }
      dbExpertId = expert.expertId;
      // Name and photo always come from the database (user_masters), never from the client.
      resolvedExpertName = expert.name || null;
      resolvedExpertPhoto = expert.photo || null;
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
    const expectedMobilityFee = dto.is_pass_booking ? 0 : round2(durationRow.expertMobilityFee ?? 0);
    const expectedPlatformFee = dto.is_pass_booking ? 0 : round2(durationRow.platformFee ?? 0);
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

    // Wallet validation (keyed by user_id; deducted atomically inside the booking transaction below)
    const walletUsagePaise = dto.is_wallet_used ? toPaise(dto.wallet_usage) : 0;
    if (walletUsagePaise < 0) {
      throw new BadRequestException({
        success: false,
        message: 'wallet_usage cannot be negative',
        errors: [{ field: 'wallet_usage', message: 'wallet_usage cannot be negative' }],
      });
    }
    if (dto.is_wallet_used && walletUsagePaise > 0) {
      if (walletUsagePaise > afterCouponPaise) {
        throw new BadRequestException({
          success: false,
          message: 'wallet_usage cannot exceed payable order amount',
          errors: [{ field: 'wallet_usage', message: 'Exceeds payable amount' }],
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

    // Require Razorpay credentials only when a Razorpay payment is actually needed
    if (!dto.is_pass_booking && payablePaise > 0) {
      this.razorpayService.assertConfigured();
    }

    // 4. Transactional duplicate check & capacity-locked booking insert
    const startedTimeIso = `${dto.booking_date}T${normalizedTime}+05:30`;
    const societyDateLockKey = `society_slot|${dto.society_id}|${dto.booking_date}`;
    const totalAmountRupees = payablePaise / 100;
    const walletUsageRupees = walletUsagePaise / 100;
    const resolvedLocality = dto.locality ?? society.locality;
    // 4-digit OTP saved in nest_bookings.otp as part of the same INSERT (no SMS / no logging).
    // If a duplicate pending booking is found below, the INSERT is skipped and this value is unused.
    const bookingOtp = generateFourDigitOtp();

    const txResult = await this.prisma.$transaction(async (tx) => {
      // Lock society+date so simultaneous customers cannot exceed available expert capacity
      await tx.$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${societyDateLockKey}, 0))`,
      );

      // Pass bookings: always save a new booking.
      // Normal bookings: reuse an unpaid booking from the last 15 minutes.
      const existingRows = dto.is_pass_booking
        ? []
        : await tx.$queryRaw<{
          bookingId: string;
          societyId: string;
          passId: string;
          nestPassBookingId: string;
          expertId: string;
          expertName: string;
          expertPhoto: string;
          totalAmount: number;
          razorpayOrderId: string | null;
          walletDeducted: boolean;
        }[]>(Prisma.sql`
            SELECT booking_id::text                   AS "bookingId",
                   society_id::text                   AS "societyId",
                   COALESCE(pass_id, '')              AS "passId",
                   COALESCE(nest_pass_booking_id, '') AS "nestPassBookingId",
                   COALESCE(expert_id, '')            AS "expertId",
                   COALESCE(expert_name, '')          AS "expertName",
                   COALESCE(expert_photo, '')         AS "expertPhoto",
                   total_amount::float8               AS "totalAmount",
                   razorpay_order_id                  AS "razorpayOrderId",
                   COALESCE(wallet_deducted, false)   AS "walletDeducted"
            FROM nest_bookings
            WHERE user_id = ${authUserId}
              AND society_id = ${dto.society_id}::bigint
              AND booking_date = ${dto.booking_date}::date
              AND booking_time = ${normalizedTime}::time
              AND duration = (${dto.duration}::int * interval '1 minute')
              AND COALESCE(is_wallet_used, false) = ${dto.is_wallet_used}
              AND COALESCE(wallet_usage, 0) = ${walletUsageRupees}::numeric
              AND status = false
              AND lower(COALESCE(status_label, '')) = ANY(${PENDING_PAYMENT_STATUSES}::text[])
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
          existingOrderId: dto.is_pass_booking ? null : existing.razorpayOrderId,
          amountPaise: dto.is_pass_booking ? 0 : toPaise(existing.totalAmount),
          isNew: false,
          shouldNotifyExpert: false,
          walletDeducted: existing.walletDeducted,
        };
      }

      const initialStatus = resolveBookingStatusState(BOOKING_STATUS.PENDING_PAYMENT);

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
          user_address_id,
          otp,
          requested_at
        ) VALUES (
          ${initialStatus.status},
          ${initialStatus.statusLabel},
          ${totalAmountRupees}::numeric,
          ${walletUsageRupees}::numeric,
          ${dbExpertId},
          ${dto.user_address},
          ${resolvedLocality},
          NULL,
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
          ${resolvedExpertPhoto},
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
          ${dto.user_address_id}::uuid,
          ${bookingOtp},
          ${startedTimeIso}::timestamptz
        )
                RETURNING booking_id::text                   AS "bookingId",
                  COALESCE(pass_id, '')              AS "passId",
                  COALESCE(nest_pass_booking_id, '') AS "nestPassBookingId",
                  COALESCE(expert_id, '')            AS "expertId",
                  COALESCE(expert_name, '')          AS "expertName",
                  COALESCE(expert_photo, '')         AS "expertPhoto"
      `);

      // For pass bookings: no Razorpay verification step.
      // Lock pass, assign expert (or leave unassigned as 'booked'), deduct 1 visit atomically,
      // and update booking status inside the SAME transaction so any failure rolls back cleanly.
      if (dto.is_pass_booking) {
        const lockedPassRows = await tx.$queryRaw<{
          booking_id: string;
          remaining_visits: number | null;
          status: boolean;
          expired_on: Date | null;
        }[]>(Prisma.sql`
          SELECT booking_id, remaining_visits, status, expired_on
          FROM nestpass_booking
          WHERE booking_id = ${dto.nest_pass_booking_id!}
            AND pass_id = ${dto.pass_id!}
            AND user_id = ${authUserId}
          FOR UPDATE
          LIMIT 1
        `);
        const lockedPass = lockedPassRows[0];
        if (
          !lockedPass ||
          !lockedPass.status ||
          (lockedPass.expired_on && lockedPass.expired_on.getTime() <= Date.now()) ||
          (lockedPass.remaining_visits !== null && lockedPass.remaining_visits <= 0)
        ) {
          throw new BadRequestException({
            success: false,
            message: 'Active pass not found or has no remaining visits',
            errors: [],
          });
        }

        const assigned = await this.assignExpertAtomicallyTx(tx, {
          bookingId: inserted[0].bookingId,
          societyId: String(dto.society_id),
          preferredExpertId: inserted[0].expertId,
          bookingDate: dto.booking_date,
          bookingTime: normalizedTime,
          startedTime: new Date(startedTimeIso),
          durationMin: dto.duration,
        });

        const deductedRows = await tx.$queryRaw<{ booking_id: string }[]>(Prisma.sql`
          UPDATE nestpass_booking
          SET remaining_visits = CASE
                WHEN remaining_visits IS NULL THEN NULL
                ELSE GREATEST(0, remaining_visits - 1)
              END,
              completed_visits = completed_visits + 1,
              updated_by = ${authUserId},
              updated_at = NOW()
          WHERE booking_id = ${lockedPass.booking_id}
            AND (remaining_visits IS NULL OR remaining_visits > 0)
          RETURNING booking_id
        `);
        if (deductedRows.length === 0) {
          throw new BadRequestException({
            success: false,
            message: 'Active pass has no remaining visits',
            errors: [],
          });
        }

        const finalStatusLabel = assigned ? BOOKING_STATUS.ASSIGNED : BOOKING_STATUS.BOOKED;
        const resolvedFinal = resolveBookingStatusState(finalStatusLabel);
        const finalExpertId = assigned ? assigned.expertId : '';
        const finalExpertName = assigned ? assigned.expertName : '';
        const finalExpertPhoto = assigned ? assigned.expertPhoto : '';

        await tx.$executeRaw(Prisma.sql`
          UPDATE nest_bookings
          SET status = ${resolvedFinal.status},
              status_label = ${resolvedFinal.statusLabel},
              confirmed_at = COALESCE(confirmed_at, NOW()),
              pass_updated = true,
              expert_id = ${finalExpertId || null},
              expert_name = ${finalExpertName || null},
              expert_photo = ${finalExpertPhoto || null},
              updated_by = ${authUserId},
              updated_at = NOW()
          WHERE booking_id = ${inserted[0].bookingId}::uuid
        `);

        return {
          bookingId: inserted[0].bookingId,
          passId: inserted[0].passId,
          nestPassBookingId: inserted[0].nestPassBookingId,
          expertId: finalExpertId,
          expertName: finalExpertName,
          expertPhoto: finalExpertPhoto,
          existingOrderId: null as string | null,
          amountPaise: 0,
          isNew: true,
          shouldNotifyExpert: Boolean(finalExpertId),
          walletDeducted: false,
        };
      }

      // Reserve wallet balance atomically inside the same transaction as booking creation
      let walletDeducted = false;
      if (dto.is_wallet_used && walletUsagePaise > 0) {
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
            'initiated',
            ${inserted[0].bookingId},
            'Booking payment',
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

        await tx.$executeRaw(Prisma.sql`
          UPDATE nest_bookings
          SET wallet_deducted = true,
              updated_by = ${authUserId},
              updated_at = NOW()
          WHERE booking_id = ${inserted[0].bookingId}::uuid
        `);

        walletDeducted = true;
      }

      return {
        bookingId: inserted[0].bookingId,
        passId: inserted[0].passId,
        nestPassBookingId: inserted[0].nestPassBookingId,
        expertId: inserted[0].expertId,
        expertName: inserted[0].expertName,
        expertPhoto: inserted[0].expertPhoto,
        existingOrderId: null as string | null,
        amountPaise: payablePaise,
        isNew: true,
        shouldNotifyExpert: false,
        walletDeducted,
      };
    }, { maxWait: 10000, timeout: 15000 });

    // 8. Payable amount is 0
    if (txResult.amountPaise === 0) {
      if (dto.is_pass_booking) {
        await this.refreshExtensionEligibility(txResult.expertId, txResult.bookingId);
      }
      // Normal booking with ₹0 payable (e.g. 100% coupon or full wallet payment): no Razorpay.
      // Check expert availability now: assigned if available, booked if not.
      // (Pass bookings were already finalised inside the transaction above.)
      if (!dto.is_pass_booking) {
        try {
          await this.confirmPaymentAndAssignExpert({
            bookingId: txResult.bookingId,
            orderId: '',
            paymentId: '',
            actor: authUserId,
          });
        } catch (err) {
          if (txResult.walletDeducted) {
            await this.releaseWalletReservation(txResult.bookingId, authUserId, true).catch(
              (releaseErr) => {
                this.logger.error(
                  `Failed to release wallet reservation for booking ${txResult.bookingId}: ${releaseErr instanceof Error ? releaseErr.message : String(releaseErr)}`,
                );
              },
            );
          }
          throw err;
        }
      } else if (txResult.shouldNotifyExpert && txResult.expertId) {
        // Non-blocking pushes strictly after pass booking transaction commits
        void this.notifyExpertNewBooking(
          txResult.bookingId,
          txResult.expertId,
          dto.booking_date,
          normalizedTime,
        );
        const passSlotText = this.formatBookingDateTime(dto.booking_date, normalizedTime);
        void this.notificationsService.sendToCustomer(
          authUserId,
          {
            title: 'Booking Confirmed',
            body: passSlotText
              ? `Your booking for ${passSlotText} has been confirmed and an expert has been assigned.`
              : 'Your booking has been confirmed and an expert has been assigned.',
            data: {
              type: 'BOOKING_CONFIRMED',
              bookingId: txResult.bookingId,
              booking_id: txResult.bookingId,
              expert_id: txResult.expertId,
              screen: 'booking_details',
            },
          },
          { key: `booking_confirmed:customer:${txResult.bookingId}`, ttlSeconds: 7 * 24 * 60 * 60 },
        );
      }
      const details = await this.getBookingDetailsSnapshot(txResult.bookingId);
      return {
        ...details,
        table_id: txResult.bookingId,
        payment_required: false,
        amount: 0,
        currency: 'INR',
      };
    }

    // Retry returning existing Razorpay order if duplicate pending booking already has one
    if (txResult.existingOrderId) {
      const details = await this.getBookingDetailsSnapshot(txResult.bookingId);
      return {
        ...details,
        table_id: txResult.bookingId,
        payment_required: true,
        razorpay_order_id: txResult.existingOrderId,
        razorpay_key_id: this.razorpayService.getKeyId(),
        amount: txResult.amountPaise,
        currency: 'INR',
      };
    }

    // 5. Re-check if another concurrent request already saved a Razorpay order ID for this booking
    const preOrderRows = await this.prisma.$queryRaw<{ orderId: string | null }[]>(Prisma.sql`
      SELECT NULLIF(trim(COALESCE(razorpay_order_id, '')), '') AS "orderId"
      FROM nest_bookings
      WHERE booking_id = ${txResult.bookingId}::uuid
      LIMIT 1
    `);
    const existingOrderBeforeCreate = preOrderRows[0]?.orderId ?? null;
    if (existingOrderBeforeCreate) {
      const details = await this.getBookingDetailsSnapshot(txResult.bookingId);
      return {
        ...details,
        table_id: txResult.bookingId,
        payment_required: true,
        razorpay_order_id: existingOrderBeforeCreate,
        razorpay_key_id: this.razorpayService.getKeyId(),
        amount: txResult.amountPaise,
        currency: 'INR',
      };
    }

    // Create Razorpay order OUTSIDE the DB transaction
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
      // 7. Only release/fail if no other concurrent request saved a valid Razorpay order ID (or payment)
      try {
        const latestRows = await this.prisma.$queryRaw<{
          orderId: string | null;
          paymentStatus: boolean;
        }[]>(Prisma.sql`
          SELECT NULLIF(trim(COALESCE(razorpay_order_id, '')), '') AS "orderId",
                 COALESCE(payment_status, false)                    AS "paymentStatus"
          FROM nest_bookings
          WHERE booking_id = ${txResult.bookingId}::uuid
          LIMIT 1
        `);
        const latest = latestRows[0];
        if (latest?.orderId) {
          this.logger.warn(
            `createOrder failed for booking ${txResult.bookingId}, but another request already saved order ${latest.orderId}; reusing existing order`,
          );
          const details = await this.getBookingDetailsSnapshot(txResult.bookingId);
          return {
            ...details,
            table_id: txResult.bookingId,
            payment_required: true,
            razorpay_order_id: latest.orderId,
            razorpay_key_id: this.razorpayService.getKeyId(),
            amount: txResult.amountPaise,
            currency: 'INR',
          };
        }
        if (!latest?.paymentStatus) {
          if (txResult.walletDeducted) {
            await this.releaseWalletReservation(txResult.bookingId, authUserId, true, true);
          } else {
            await this.prisma.$executeRaw(Prisma.sql`
              UPDATE nest_bookings
              SET status = false,
                  status_label = ${BOOKING_STATUS.FAILED},
                  payment_status = false,
                  updated_by = ${authUserId},
                  updated_at = NOW()
              WHERE booking_id = ${txResult.bookingId}::uuid
                AND (razorpay_order_id IS NULL OR trim(razorpay_order_id) = '')
                AND COALESCE(payment_status, false) = false
            `);
          }
        }
      } catch (updateErr) {
        this.logger.error(
          `Failed to mark booking ${txResult.bookingId} as failed: ${updateErr instanceof Error ? updateErr.message : String(updateErr)
          }`,
        );
      }
      throw err;
    }

    // 6. Atomically save razorpay_order_id on nest_bookings and wallet_transactions inside ONE transaction
    // Only writes when razorpay_order_id IS NULL so concurrent requests never overwrite an existing order ID.
    const persistedOrderId = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ orderId: string | null }[]>(Prisma.sql`
        SELECT NULLIF(trim(COALESCE(razorpay_order_id, '')), '') AS "orderId"
        FROM nest_bookings
        WHERE booking_id = ${txResult.bookingId}::uuid
        FOR UPDATE
      `);

      const currentOrderId = locked[0]?.orderId ?? null;
      if (currentOrderId) {
        return currentOrderId;
      }

      await tx.$executeRaw(Prisma.sql`
        UPDATE nest_bookings
        SET razorpay_order_id = ${orderResult.orderId},
            updated_by = ${authUserId},
            updated_at = NOW()
        WHERE booking_id = ${txResult.bookingId}::uuid
          AND (razorpay_order_id IS NULL OR trim(razorpay_order_id) = '')
      `);

      if (txResult.walletDeducted) {
        await tx.$executeRaw(Prisma.sql`
          UPDATE public.wallet_transactions
          SET razorpay_order_id = ${orderResult.orderId},
              updated_by = ${authUserId},
              updated_at = NOW()
          WHERE id = (
            SELECT id
            FROM public.wallet_transactions
            WHERE reference_id = ${txResult.bookingId}
              AND type = 'debit'
              AND status = 'initiated'
            ORDER BY created_at DESC
            LIMIT 1
          )
        `);
      }

      return orderResult.orderId;
    }, { maxWait: 10000, timeout: 15000 });

    const details = await this.getBookingDetailsSnapshot(txResult.bookingId);
    return {
      ...details,
      table_id: txResult.bookingId,
      payment_required: true,
      razorpay_order_id: persistedOrderId,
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
               COALESCE(NULLIF(status_label, ''), CASE WHEN status THEN 'assigned' ELSE 'pending payment' END) AS "statusLabel",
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
        const details = await this.getBookingDetailsSnapshot(booking.bookingId);
        return {
          ...details,
          table_id: booking.bookingId,
          status: details.status_label || booking.statusLabel,
          razorpay_order_id: booking.razorpayOrderId,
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

    const result = await this.confirmPaymentAndAssignExpert({
      bookingId: booking.bookingId,
      orderId: dto.razorpay_order_id,
      paymentId: dto.razorpay_payment_id,
      actor: authUserId,
    });
    const details = await this.getBookingDetailsSnapshot(result.booking_id);
    return {
      ...details,
      table_id: result.table_id,
      status: details.status_label || result.status,
      razorpay_order_id: result.razorpay_order_id,
    };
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

      if (!paymentId || rzStatus !== 'captured' || Number.isNaN(rzAmountPaise) || !rzCurrency) {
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
  /**
   * Loads the latest 48-field booking details snapshot after DB commit using
   * the shared nestbooking-details mapper (no nulls, original data types preserved).
   */
  private async getBookingDetailsSnapshot(bookingId: string): Promise<NestBookingDetails> {
    const row = await fetchNestBookingDetailsRow(this.prisma, bookingId);
    if (!row) {
      throw new NotFoundException({
        success: false,
        message: 'Booking not found',
        errors: [],
      });
    }
    return mapNestBookingDetails(row);
  }
  /**
 * Used by the payment reconcile job only.
 * The caller must already have verified with Razorpay that the payment
 * is captured, in INR, and that the amount matches the booking.
 */
  async confirmCapturedPaymentFromJob(
    bookingId: string,
    orderId: string,
    paymentId: string,
  ): Promise<VerifyPaymentBaseData & { duplicateWebhook?: boolean }> {
    return this.confirmPaymentAndAssignExpert({
      bookingId,
      orderId,
      paymentId,
      actor: 'payment_reconcile_job',
    });
  }

  /**
   * Lists unpaid bookings that still have a reserved wallet debit older than expiryMinutes.
   * Intentionally does NOT require razorpay_order_id so crashes before saving order_id are also recovered.
   */
  async listExpiredWalletReservations(
    expiryMinutes = WALLET_RESERVATION_EXPIRY_MINUTES,
    limit = 50,
    offset = 0,
  ): Promise<{ bookingId: string; orderId: string | null; createdAt: Date }[]> {
    return this.prisma.$queryRaw<{ bookingId: string; orderId: string | null; createdAt: Date }[]>(Prisma.sql`
      SELECT booking_id::text                                  AS "bookingId",
             NULLIF(trim(COALESCE(razorpay_order_id, '')), '') AS "orderId",
             created_at                                        AS "createdAt"
      FROM nest_bookings
      WHERE status = false
        AND COALESCE(payment_status, false) = false
        AND COALESCE(is_pass_booking, false) = false
        AND COALESCE(wallet_deducted, false) = true
        AND lower(trim(COALESCE(status_label, ''))) IN ('pending payment', 'pending', 'failed')
        AND created_at < NOW() - (${expiryMinutes}::int * interval '1 minute')
      ORDER BY created_at ASC, booking_id ASC
      LIMIT ${limit}
      OFFSET ${offset}
    `);
  }

  /**
   * Safely restores a single reserved wallet debit (status = 'initiated' -> 'reversed') for an unpaid booking.
   * Idempotent: never restores the same transaction twice, never restores multiple rows for one amount,
   * never restores paid bookings, and (when requireMissingOrderId is true) never reverses if a Razorpay
   * order ID is already attached.
   */
  async releaseWalletReservation(
    bookingId: string,
    actor: string,
    markBookingFailed: boolean,
    requireMissingOrderId = false,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const bookingRows = await tx.$queryRaw<{
        paymentStatus: boolean;
        walletDeducted: boolean;
        orderId: string | null;
      }[]>(Prisma.sql`
        SELECT COALESCE(payment_status, false)                   AS "paymentStatus",
               COALESCE(wallet_deducted, false)                  AS "walletDeducted",
               NULLIF(trim(COALESCE(razorpay_order_id, '')), '') AS "orderId"
        FROM nest_bookings
        WHERE booking_id = ${bookingId}::uuid
        FOR UPDATE
      `);

      const booking = bookingRows[0];
      if (!booking || booking.paymentStatus || !booking.walletDeducted) {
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

      if (markBookingFailed) {
        await tx.$executeRaw(Prisma.sql`
          UPDATE nest_bookings
          SET wallet_deducted = false,
              status = false,
              status_label = ${BOOKING_STATUS.FAILED},
              payment_status = false,
              updated_by = ${actor},
              updated_at = NOW()
          WHERE booking_id = ${bookingId}::uuid
        `);
      } else {
        await tx.$executeRaw(Prisma.sql`
          UPDATE nest_bookings
          SET wallet_deducted = false,
              updated_by = ${actor},
              updated_at = NOW()
          WHERE booking_id = ${bookingId}::uuid
        `);
      }

      return true;
    }, { maxWait: 10000, timeout: 15000 });
  }

  private async refreshExtensionEligibility(expertId: string, bookingId: string): Promise<void> {
    if (!expertId) return;
    try {
      await this.prisma.$executeRaw(blockExtensionsSql(expertId));
    } catch (err) {
      this.logger.error(
        `accept_extended update failed for booking ${bookingId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async confirmPaymentAndAssignExpert(input: {
    bookingId: string;
    orderId: string;
    paymentId: string;
    actor: string;
    webhookEventId?: string;
    webhookEventType?: string;
  }): Promise<VerifyPaymentBaseData & { duplicateWebhook?: boolean }> {
    const { bookingId, orderId, paymentId, actor, webhookEventId, webhookEventType } = input;

    const txOutcome = await this.prisma.$transaction(async (tx) => {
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
          isWalletUsed: boolean;
          walletUsage: number;
          walletDeducted: boolean;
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
               COALESCE(NULLIF(status_label, ''), CASE WHEN status THEN 'assigned' ELSE 'pending payment' END) AS "statusLabel",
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
               COALESCE(is_wallet_used, false)                                                AS "isWalletUsed",
               COALESCE(wallet_usage, 0)::float8                                              AS "walletUsage",
               COALESCE(wallet_deducted, false)                                               AS "walletDeducted",
               COALESCE(is_pass_booking, false)                                               AS "isPassBooking",
               pass_id                                                                        AS "passId",
               nest_pass_booking_id                                                           AS "nestPassBookingId",
               COALESCE(pass_updated, false)                                                  AS "passUpdated",
               coupon_code                                                                    AS "couponCode",
               payment_method                                                                 AS "paymentMethod",
               requested_at                                                                   AS "startedTime",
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
          response: {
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
          },
          notify: null,
          notifyCustomerPayment: null,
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
          response: {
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
          },
          notify: null,
          notifyCustomerPayment: null,
        };
      }

      // First-time payment confirmation writes (pass decrement, wallet tx confirmation & coupon usage)
      let passUpdated = b.passUpdated;
      let walletDeducted = b.walletDeducted;
      if (!b.paymentStatus) {
        if (b.isWalletUsed && toPaise(b.walletUsage) > 0) {
          const walletTxRows = await tx.$queryRaw<{ id: string; status: string }[]>(Prisma.sql`
            SELECT id::text AS id, status
            FROM public.wallet_transactions
            WHERE reference_id = ${b.bookingId}
              AND type = 'debit'
            ORDER BY created_at DESC
            LIMIT 1
            FOR UPDATE
          `);
          const walletTx = walletTxRows[0];
          if (!walletTx) {
            this.logger.error(
              `Missing wallet debit transaction for wallet booking=${b.bookingId} orderId=${orderId} paymentId=${paymentId}`,
            );
            throw new ConflictException({
              success: false,
              message: 'Wallet reservation not found for this booking. Please contact support.',
              errors: [],
            });
          }

          if (walletTx.status === 'reversed') {
            this.logger.error(
              `Late payment received after wallet reservation reversal: booking=${b.bookingId} orderId=${orderId} paymentId=${paymentId} walletUsage=${b.walletUsage}`,
            );
            throw new ConflictException({
              success: false,
              message:
                'Wallet reservation for this booking has already been reversed. Payment requires manual review.',
              errors: [],
            });
          }

          if (walletTx.status === 'initiated') {
            await tx.$executeRaw(Prisma.sql`
              UPDATE public.wallet_transactions
              SET status = 'paid',
                  razorpay_order_id = COALESCE(${b.razorpayOrderId || orderId || null}, razorpay_order_id),
                  payment_id = ${paymentId ? paymentId.slice(0, 30) : null},
                  updated_by = ${actor},
                  updated_at = NOW()
              WHERE id = ${walletTx.id}::uuid
                AND status = 'initiated'
            `);
          }
          walletDeducted = true;
        }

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
                AND (remaining_visits IS NULL OR remaining_visits > 0)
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
      const resolvedStatus = resolveBookingStatusState(finalStatusLabel);
      const finalExpertId = assigned ? assigned.expertId : '';
      const finalExpertName = assigned ? assigned.expertName : '';
      const finalExpertPhoto = assigned ? assigned.expertPhoto : '';

      // Update payment & assignment details using validated status mapping (keeps payment_status independent)
      // payment_id is saved as NULL when empty (0 rupee booking: no Razorpay payment happened)
      await tx.$executeRaw(Prisma.sql`
        UPDATE nest_bookings
        SET status = ${resolvedStatus.status},
            status_label = ${resolvedStatus.statusLabel},
            payment_id = ${paymentId || null},
            payment_status = true,
            confirmed_at = COALESCE(confirmed_at, NOW()),
            wallet_deducted = ${walletDeducted},
            pass_updated = ${passUpdated},
            expert_id = ${finalExpertId || null},
            expert_name = ${finalExpertName || null},
            expert_photo = ${finalExpertPhoto || null},
            updated_by = ${actor},
            updated_at = NOW()
        WHERE booking_id = ${b.bookingId}::uuid
      `);

      const wasConfirmedWithExpert = b.paymentStatus && Boolean(b.expertId);
      const shouldNotifyExpert =
        !wasConfirmedWithExpert &&
        resolvedStatus.statusLabel === BOOKING_STATUS.ASSIGNED &&
        Boolean(finalExpertId);
      const shouldNotifyCustomerPayment = !b.paymentStatus && Boolean(paymentId);

      return {
        response: {
          booking_id: b.bookingId,
          table_id: b.bookingId,
          society_id: Number(b.societyId),
          status: resolvedStatus.statusLabel,
          status_label: resolvedStatus.statusLabel,
          payment_status: true,
          payment_id: paymentId,
          razorpay_order_id: b.razorpayOrderId ?? orderId,
          expert_id: finalExpertId,
          expert_name: finalExpertName,
          expert_photo: finalExpertPhoto,
        },
        notify: shouldNotifyExpert
          ? {
            bookingId: b.bookingId,
            expertId: finalExpertId,
            customerUserId: b.userId,
            bookingDate: b.bookingDate,
            bookingTime: b.bookingTime,
          }
          : null,
        notifyCustomerPayment: shouldNotifyCustomerPayment
          ? {
            bookingId: b.bookingId,
            customerUserId: b.userId,
            paymentId,
          }
          : null,
      };
    }, { maxWait: 10000, timeout: 15000 });

    await this.refreshExtensionEligibility(txOutcome.response.expert_id, bookingId);

    // Non-blocking pushes strictly after DB commit so slow Firebase calls never delay booking/webhook responses
    if (txOutcome.notifyCustomerPayment) {
      void this.notificationsService.sendToCustomer(
        txOutcome.notifyCustomerPayment.customerUserId,
        {
          title: 'Payment Confirmation',
          body: 'Your payment for the booking has been verified successfully.',
          data: {
            type: 'PAYMENT_CONFIRMED',
            bookingId: txOutcome.notifyCustomerPayment.bookingId,
            booking_id: txOutcome.notifyCustomerPayment.bookingId,
            payment_id: txOutcome.notifyCustomerPayment.paymentId,
            screen: 'booking_details',
          },
        },
        {
          key: `payment_confirmed:customer:${txOutcome.notifyCustomerPayment.bookingId}:${txOutcome.notifyCustomerPayment.paymentId}`,
          ttlSeconds: 7 * 24 * 60 * 60,
        },
      );
    }

    if (txOutcome.notify) {
      void this.notifyExpertNewBooking(
        txOutcome.notify.bookingId,
        txOutcome.notify.expertId,
        txOutcome.notify.bookingDate,
        txOutcome.notify.bookingTime,
      );
      const slotText = this.formatBookingDateTime(
        txOutcome.notify.bookingDate,
        txOutcome.notify.bookingTime,
      );
      void this.notificationsService.sendToCustomer(
        txOutcome.notify.customerUserId,
        {
          title: 'Booking Confirmed',
          body: slotText
            ? `Your booking for ${slotText} has been confirmed and an expert has been assigned.`
            : 'Your booking has been confirmed and an expert has been assigned.',
          data: {
            type: 'BOOKING_CONFIRMED',
            bookingId: txOutcome.notify.bookingId,
            booking_id: txOutcome.notify.bookingId,
            expert_id: txOutcome.notify.expertId,
            screen: 'booking_details',
          },
        },
        { key: `booking_confirmed:customer:${txOutcome.notify.bookingId}`, ttlSeconds: 7 * 24 * 60 * 60 },
      );
    }

    return txOutcome.response;
  }

  /**
   * Reusable lifecycle status updater validating status_label -> status boolean mapping in a transaction.
   * Sets completed_time = NOW() when transitioning to 'completed'.
   * Preserves payment_status independently of status.
   */
  async updateBookingStatus(
    bookingId: string,
    statusLabel: string,
    actor: string,
    externalTx?: Prisma.TransactionClient,
  ): Promise<{ booking_id: string; status: boolean; status_label: string }> {
    const resolved = resolveBookingStatusState(statusLabel);
    const isCompleted = resolved.statusLabel === BOOKING_STATUS.COMPLETED;

    const applyUpdate = async (tx: Prisma.TransactionClient) => {
      const currentRows = await tx.$queryRaw<{
        booking_id: string;
        user_id: string | null;
        status_label: string;
        is_pass_booking: boolean;
        nest_pass_booking_id: string | null;
        pass_updated: boolean;
      }[]>(Prisma.sql`
        SELECT booking_id::text                   AS booking_id,
               user_id,
               COALESCE(status_label, '')         AS status_label,
               COALESCE(is_pass_booking, false)   AS is_pass_booking,
               nest_pass_booking_id,
               COALESCE(pass_updated, false)      AS pass_updated
        FROM nest_bookings
        WHERE booking_id = ${bookingId}::uuid
        FOR UPDATE
      `);

      const current = currentRows[0];
      if (!current) {
        throw new NotFoundException({
          success: false,
          message: 'Booking not found',
          errors: [],
        });
      }

      const shouldRestorePassVisit =
        resolved.statusLabel === BOOKING_STATUS.CANCELLED &&
        current.status_label.trim().toLowerCase() !== BOOKING_STATUS.CANCELLED &&
        current.is_pass_booking === true &&
        Boolean(current.nest_pass_booking_id) &&
        current.pass_updated === true &&
        Boolean(current.user_id);

      let nextPassUpdated = current.pass_updated;
      if (shouldRestorePassVisit) {
        await tx.$queryRaw(Prisma.sql`
          SELECT booking_id
          FROM nestpass_booking
          WHERE booking_id = ${current.nest_pass_booking_id!}
            AND user_id = ${current.user_id!}
          FOR UPDATE
          LIMIT 1
        `);

        const restored = await tx.$executeRaw(Prisma.sql`
          UPDATE nestpass_booking
          SET remaining_visits = CASE
                WHEN remaining_visits IS NULL THEN NULL
                ELSE remaining_visits + 1
              END,
              completed_visits = GREATEST(0, completed_visits - 1),
              updated_by = ${actor},
              updated_at = NOW()
          WHERE booking_id = ${current.nest_pass_booking_id!}
            AND user_id = ${current.user_id!}
        `);
        if (restored > 0) {
          nextPassUpdated = false;
        }
      }

      const updated = await tx.$queryRaw<{ booking_id: string; status: boolean; status_label: string }[]>(
        Prisma.sql`
          UPDATE nest_bookings
          SET status = ${resolved.status},
              status_label = ${resolved.statusLabel},
              completed_time = ${isCompleted && current.status_label.trim().toLowerCase() !== BOOKING_STATUS.COMPLETED ? Prisma.sql`NOW()` : Prisma.sql`completed_time`},
              pass_updated = ${nextPassUpdated},
              updated_by = ${actor},
              updated_at = NOW()
          WHERE booking_id = ${bookingId}::uuid
          RETURNING booking_id::text AS booking_id, status, status_label
        `,
      );
      return updated[0];
    };

    if (externalTx) {
      return applyUpdate(externalTx);
    }
    return this.prisma.$transaction(applyUpdate);
  }

  /**
   * Transactional booking reschedule helper.
   * Synchronizes booking_date, booking_time, started_time (+05:30 IST), reschedule, rescheduled_at,
   * status = true, and status_label = 'reschedule' after validating working hours, active experts,
   * shifts, leaves, lunch breaks, assigned overlaps, unassigned capacity, and 5-min buffer.
   * Rolls back atomically on any validation error without altering payment_status.
   * The date is validated STRICTLY (a reschedule is never silently moved to another date).
   */
  async rescheduleBooking(input: {
    bookingId: string;
    bookingDate: string;
    bookingTime: string;
    actor: string;
    expertId?: string;
  }): Promise<{
    booking_id: string;
    status: boolean;
    status_label: string;
    booking_date: string;
    booking_time: string;
    started_time: Date;
    expert_id: string;
  }> {
    const dateTrim = (input.bookingDate ?? '').trim();
    const timeTrim = (input.bookingTime ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateTrim)) {
      throw new BadRequestException({
        success: false,
        message: 'booking_date must be YYYY-MM-DD',
        errors: [{ field: 'booking_date', message: 'Invalid booking_date format' }],
      });
    }
    const parsedCheck = new Date(`${dateTrim}T00:00:00Z`);
    if (Number.isNaN(parsedCheck.getTime()) || parsedCheck.toISOString().slice(0, 10) !== dateTrim) {
      throw new BadRequestException({
        success: false,
        message: 'booking_date is not a valid calendar date',
        errors: [{ field: 'booking_date', message: 'Invalid calendar date' }],
      });
    }
    const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(timeTrim);
    if (!timeMatch) {
      throw new BadRequestException({
        success: false,
        message: 'booking_time must be a valid 24h time (HH:mm or HH:mm:ss)',
        errors: [{ field: 'booking_time', message: 'Invalid booking_time format' }],
      });
    }
    const normalizedTime = `${timeMatch[1]}:${timeMatch[2]}:${timeMatch[3] ?? '00'}`;
    const startMin = Number(timeMatch[1]) * 60 + Number(timeMatch[2]);

    const nowIst = Date.now() + IST_OFFSET_MS;
    const today = new Date(nowIst).toISOString().slice(0, 10);
    const nowEpochMin = nowIst / 60000;
    // Same booking window as availability / initiateBooking
    const lastDay = addDays(today, SEARCH_DAYS - 1);

    if (dateTrim < today || dateTrim > lastDay) {
      throw new BadRequestException({
        success: false,
        message: 'Selected booking_date is outside the booking window',
        errors: [{ field: 'booking_date', message: `Must be between ${today} and ${lastDay}` }],
      });
    }
    const bookingDayBase = dayBaseMin(dateTrim);
    const bookingEpochMin = bookingDayBase + startMin;
    if (dateTrim === today && bookingEpochMin < nowEpochMin + MIN_LEAD_MIN) {
      throw new BadRequestException({
        success: false,
        message: 'Selected reschedule time must be in the future',
        errors: [{ field: 'booking_time', message: 'Time slot has already passed' }],
      });
    }

    const reschedStatus = resolveBookingStatusState(BOOKING_STATUS.RESCHEDULE);
    const startedTimeIso = `${dateTrim}T${normalizedTime}+05:30`;

    return this.prisma.$transaction(async (tx) => {
      const bookingRows = await tx.$queryRaw<
        {
          bookingId: string;
          societyId: string | null;
          expertId: string;
          statusLabel: string;
          durationMin: number | null;
        }[]
      >(Prisma.sql`
        SELECT booking_id::text                   AS "bookingId",
               society_id::text                   AS "societyId",
               COALESCE(expert_id, '')            AS "expertId",
               lower(COALESCE(status_label, ''))  AS "statusLabel",
               (EXTRACT(EPOCH FROM duration) / 60)::int AS "durationMin"
        FROM nest_bookings
        WHERE booking_id = ${input.bookingId}::uuid
        FOR UPDATE
      `);

      const current = bookingRows[0];
      if (!current) {
        throw new NotFoundException({
          success: false,
          message: 'Booking not found',
          errors: [],
        });
      }
      if (current.statusLabel === 'cancelled' || current.statusLabel === 'completed') {
        throw new BadRequestException({
          success: false,
          message: `Cannot reschedule a ${current.statusLabel} booking`,
          errors: [],
        });
      }
      if (!current.societyId || !current.durationMin || current.durationMin <= 0) {
        throw new BadRequestException({
          success: false,
          message: 'Booking is missing society or duration information',
          errors: [],
        });
      }

      const societyRows = await tx.$queryRaw<SocietyRow[]>(Prisma.sql`
        SELECT society_id::text                      AS "societyId",
               name,
               locality,
               is_active                             AS "isActive",
               accept_booking                        AS "acceptBooking",
               to_char(shift_start_time, 'HH24:MI')  AS "shiftStart",
               to_char(shift_end_time,   'HH24:MI')  AS "shiftEnd"
        FROM society_master
        WHERE society_id = ${current.societyId}::bigint
        LIMIT 1
      `);
      const society = societyRows[0];
      if (!society || !society.isActive || !society.acceptBooking) {
        throw new BadRequestException({
          success: false,
          message: 'Service is not available in this society right now',
          errors: [],
        });
      }

      const socStart = hhmmToMin(society.shiftStart);
      const socEnd = hhmmToMin(society.shiftEnd);
      if (socStart === null || socEnd === null || startMin < socStart || startMin + current.durationMin > socEnd) {
        throw new BadRequestException({
          success: false,
          message: 'Selected time slot is outside society working hours',
          errors: [],
        });
      }

      const societyDateLockKey = `society_slot|${current.societyId}|${dateTrim}`;
      await tx.$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${societyDateLockKey}, 0))`,
      );

      const ctx = await this.loadAvailabilityContext(
        current.societyId,
        socStart,
        socEnd,
        today,
        nowIst,
        dateTrim,
        dateTrim,
        current.bookingId,
        tx,
      );

      if (ctx.shifts.size === 0) {
        throw new BadRequestException({
          success: false,
          message: 'No active experts available for this society',
          errors: [],
        });
      }

      const targetExpertId = (input.expertId ?? current.expertId).trim();
      if (targetExpertId) {
        const expertShifts = ctx.shifts.get(targetExpertId);
        if (
          !expertShifts ||
          !this.isExpertFree(
            ctx,
            targetExpertId,
            expertShifts,
            dateTrim,
            bookingDayBase,
            startMin,
            current.durationMin,
          ) ||
          !this.hasSlotCapacity(ctx, dateTrim, bookingDayBase, startMin, current.durationMin)
        ) {
          throw new BadRequestException({
            success: false,
            message: 'Selected expert is not available for the rescheduled date and time',
            errors: [],
          });
        }
      } else if (!this.hasSlotCapacity(ctx, dateTrim, bookingDayBase, startMin, current.durationMin)) {
        throw new BadRequestException({
          success: false,
          message: 'No expert is available for the rescheduled date and time',
          errors: [],
        });
      }

      const updatedRows = await tx.$queryRaw<
        {
          booking_id: string;
          status: boolean;
          status_label: string;
          booking_date: string;
          booking_time: string;
          started_time: Date;
          expert_id: string;
        }[]
      >(Prisma.sql`
        UPDATE nest_bookings
        SET booking_date = ${dateTrim}::date,
            booking_time = ${normalizedTime}::time,
            requested_at = ${startedTimeIso}::timestamptz,
            reschedule = true,
            rescheduled_at = NOW(),
            status = ${reschedStatus.status},
            status_label = ${reschedStatus.statusLabel},
            expert_id = ${targetExpertId || null},
            updated_by = ${input.actor},
            updated_at = NOW()
        WHERE booking_id = ${current.bookingId}::uuid
                RETURNING booking_id::text                   AS booking_id,
                  status,
                  status_label,
                  to_char(booking_date, 'YYYY-MM-DD') AS booking_date,
                  to_char(booking_time, 'HH24:MI:SS') AS booking_time,
                  requested_at AS started_time,
                  COALESCE(expert_id, '')             AS expert_id
      `);

      return updatedRows[0];
    }, { maxWait: 10000, timeout: 15000 });
  }

  /**
   * Selects and locks the best available expert for the requested slot inside the caller's transaction.
   * Experts come from expert_society_master; the expert NAME and PHOTO come from user_masters
   * (user_masters.expert_id = expert_society_master.expert_id). No expert_live_tracking / expert_masters.
   * Priority:
   * 1. Pre-chosen expert if still free under lock,
   * 2. Online first (no live-tracking table, so onlineStatus is always false),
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

    // Fetch experts actively mapped to this society (expert_society_master + user_masters for name and photo)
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
      SELECT esm.expert_id                                   AS "expertId",
             COALESCE(NULLIF(trim(um.name), ''), '')         AS "expertName",
             COALESCE(NULLIF(trim(um.expert_photo), ''), '') AS "expertPhoto",
             false                                           AS "onlineStatus",
             to_char(esm.shift_start_time, 'HH24:MI')        AS "shiftStart",
             to_char(esm.shift_end_time,   'HH24:MI')        AS "shiftEnd"
      FROM expert_society_master esm
      LEFT JOIN user_masters um
        ON um.expert_id = esm.expert_id
      WHERE esm.society_id = ${args.societyId}::bigint
        AND esm.is_active = true
        AND esm.expert_id IS NOT NULL
        AND esm.expert_id <> ''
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

    // Lock candidate expert rows in deterministic ascending expert_id order so concurrent payments cannot double-assign
    await tx.$queryRaw(Prisma.sql`
      SELECT id
      FROM expert_society_master
      WHERE society_id = ${args.societyId}::bigint
        AND expert_id = ANY(${candidateIds}::text[])
      ORDER BY expert_id ASC, id ASC
      FOR UPDATE
    `);

    const slotEnd = new Date(args.startedTime.getTime() + args.durationMin * 60000);

    const [leaveRows, lunchRows, overlappingRows, dailyCountRows] = await Promise.all([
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
        SELECT DISTINCT ea.expert_id AS "expertId"
        FROM expert_attendance ea
        WHERE ea.expert_id = ANY(${candidateIds}::text[])
          AND ea.attendance_date = ${args.bookingDate}::date
          AND ea.break_start_time IS NOT NULL
          AND (ea.break_start_time AT TIME ZONE 'Asia/Kolkata') < (${slotEnd}::timestamptz AT TIME ZONE 'Asia/Kolkata')
          AND (
            COALESCE(ea.break_end_time, ea.break_start_time + interval '40 minutes') AT TIME ZONE 'Asia/Kolkata'
          ) > (${args.startedTime}::timestamptz AT TIME ZONE 'Asia/Kolkata')
      `),
      tx.$queryRaw<{ expertId: string }[]>(Prisma.sql`
        SELECT DISTINCT b.expert_id AS "expertId"
        FROM nest_bookings b
        WHERE b.booking_id <> ${args.bookingId}::uuid
          AND b.expert_id = ANY(${candidateIds}::text[])
          AND b.requested_at IS NOT NULL
          AND (
            (
              b.completed_time IS NULL
              AND lower(trim(COALESCE(b.status_label, ''))) = ANY(${BLOCKING_STATUSES}::text[])
            )
            OR (
              b.completed_time IS NOT NULL
              AND lower(trim(COALESCE(b.status_label, ''))) <> ALL(${NON_BUFFER_STATUSES}::text[])
            )
          )
                    AND b.requested_at < (${slotEnd}::timestamptz + interval '5 minutes')
          AND (
            COALESCE(
              b.completed_time,
              b.requested_at + COALESCE(b.duration, interval '0') + COALESCE(b.extended_duration, interval '0')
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

    const excludedIds = new Set<string>([
      ...overlappingRows.map((r) => r.expertId),
      ...lunchRows.map((r) => r.expertId),
    ]);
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
  /**
   * ownUserId (optional) is only used when COUNT_PENDING_PAYMENT_HOLDS is ON:
   * the customer's OWN pending-payment hold is not counted against them,
   * so retrying a payment does not block the same customer.
   */
  private async loadAvailabilityContext(
    societyId: string,
    socStart: number,
    socEnd: number,
    today: string,
    nowIst: number,
    fromDate: string,
    toDate: string,
    excludeBookingId?: string,
    tx?: Prisma.TransactionClient,
    ownUserId?: string,
  ): Promise<Ctx> {
    const queryRaw = <T>(sql: Prisma.Sql): Promise<T> =>
      tx ? tx.$queryRaw<T>(sql) : this.prisma.$queryRaw<T>(sql);

    // Experts come from expert_society_master only (no user_masters dependency)
    const expertRows = await queryRaw<ExpertShiftRow[]>(Prisma.sql`
      SELECT esm.expert_id                            AS "expertId",
             to_char(esm.shift_start_time, 'HH24:MI') AS "shiftStart",
             to_char(esm.shift_end_time,   'HH24:MI') AS "shiftEnd"
      FROM expert_society_master esm
      WHERE esm.society_id = ${societyId}::bigint
        AND esm.is_active = true
        AND esm.expert_id IS NOT NULL
        AND esm.expert_id <> ''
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
        lunches: new Map(),
        bookings: new Map(),
        unassignedBookings: [],
        nowEpochMin: nowIst / 60000,
        today,
      };
    }

    const expertIds = [...shifts.keys()];
    const excludeClause = excludeBookingId
      ? Prisma.sql`AND b.booking_id <> ${excludeBookingId}::uuid`
      : Prisma.empty;

    // OPTIONAL fresh pending-payment holds (default OFF, see COUNT_PENDING_PAYMENT_HOLDS)
    const ownHoldClause = ownUserId
      ? Prisma.sql`AND b.user_id IS DISTINCT FROM ${ownUserId}`
      : Prisma.empty;
    const pendingHoldClause = COUNT_PENDING_PAYMENT_HOLDS
      ? Prisma.sql`
            OR (
              b.completed_time IS NULL
              AND b.status = false
              AND lower(trim(COALESCE(b.status_label, ''))) = ANY(${PENDING_PAYMENT_STATUSES}::text[])
              AND b.created_at >= NOW() - (${PENDING_HOLD_MINUTES}::int * interval '1 minute')
              ${ownHoldClause}
            )`
      : Prisma.empty;

    const [leaveRows, lunchRows, bookingRows, unassignedRows] = await Promise.all([
      queryRaw<LeaveRow[]>(Prisma.sql`
        SELECT expert_id                          AS "expertId",
               to_char(leave_date, 'YYYY-MM-DD')  AS "leaveDate",
               to_char(start_time, 'HH24:MI')     AS "startTime",
               to_char(end_time,   'HH24:MI')     AS "endTime"
        FROM expertleave_request
        WHERE expert_id = ANY(${expertIds}::text[])
          AND status = true
          AND leave_date BETWEEN ${fromDate}::date AND ${toDate}::date
      `),
      queryRaw<BookingRow[]>(Prisma.sql`
        SELECT ea.expert_id AS "expertId",
               floor(extract(epoch FROM (ea.break_start_time AT TIME ZONE 'Asia/Kolkata')) / 60)::int AS "startMin",
               floor(extract(epoch FROM (
                 COALESCE(ea.break_end_time, ea.break_start_time + interval '40 minutes') AT TIME ZONE 'Asia/Kolkata'
               )) / 60)::int AS "endMin"
        FROM expert_attendance ea
        WHERE ea.expert_id = ANY(${expertIds}::text[])
          AND ea.attendance_date BETWEEN ${fromDate}::date AND ${toDate}::date
          AND ea.break_start_time IS NOT NULL
      `),
      // Assigned bookings across all societies block that specific expert (+ 5-min buffer).
      // Uses BLOCKING_STATUSES only: 'booked' rows have no expert, so they never block a named expert here.
      queryRaw<BookingRow[]>(Prisma.sql`
        SELECT b.expert_id AS "expertId",
               floor(extract(epoch FROM (b.requested_at AT TIME ZONE 'Asia/Kolkata')) / 60)::int AS "startMin",
               floor(extract(epoch FROM (
                 COALESCE(
                   b.completed_time,
                   b.requested_at + COALESCE(b.duration, interval '0') + COALESCE(b.extended_duration, interval '0')
                 ) AT TIME ZONE 'Asia/Kolkata'
               )) / 60)::int AS "endMin"
        FROM nest_bookings b
        WHERE b.expert_id IS NOT NULL
          AND b.expert_id <> ''
          AND b.expert_id = ANY(${expertIds}::text[])
          AND b.requested_at IS NOT NULL
          ${excludeClause}
          AND (
            (
              b.completed_time IS NULL
              AND lower(trim(COALESCE(b.status_label, ''))) = ANY(${BLOCKING_STATUSES}::text[])
            )
            OR (
              b.completed_time IS NOT NULL
              AND lower(trim(COALESCE(b.status_label, ''))) <> ALL(${NON_BUFFER_STATUSES}::text[])
            )
          )
          AND (b.requested_at AT TIME ZONE 'Asia/Kolkata') >= ${fromDate}::date - interval '1 day'
          AND (b.requested_at AT TIME ZONE 'Asia/Kolkata') <  ${toDate}::date + interval '2 days'
      `),
      // Unassigned active bookings (expert_id IS NULL) consume society-level expert capacity.
      // Uses UNASSIGNED_DEMAND_STATUSES = blocking statuses + 'booked' (paid, waiting for an expert).
      queryRaw<{ startMin: number; endMin: number }[]>(Prisma.sql`
        SELECT floor(extract(epoch FROM (b.requested_at AT TIME ZONE 'Asia/Kolkata')) / 60)::int AS "startMin",
               floor(extract(epoch FROM (
                 COALESCE(
                   b.completed_time,
                   b.requested_at + COALESCE(b.duration, interval '0') + COALESCE(b.extended_duration, interval '0')
                 ) AT TIME ZONE 'Asia/Kolkata'
               )) / 60)::int AS "endMin"
        FROM nest_bookings b
        WHERE b.society_id = ${societyId}::bigint
          AND (b.expert_id IS NULL OR trim(b.expert_id) = '')
          AND b.requested_at IS NOT NULL
          ${excludeClause}
          AND (
            (
              b.completed_time IS NULL
              AND lower(trim(COALESCE(b.status_label, ''))) = ANY(${UNASSIGNED_DEMAND_STATUSES}::text[])
            )
            OR (
              b.completed_time IS NOT NULL
              AND lower(trim(COALESCE(b.status_label, ''))) <> ALL(${NON_BUFFER_STATUSES}::text[])
            )
            ${pendingHoldClause}
          )
          AND (b.requested_at AT TIME ZONE 'Asia/Kolkata') >= ${fromDate}::date - interval '1 day'
          AND (b.requested_at AT TIME ZONE 'Asia/Kolkata') <  ${toDate}::date + interval '2 days'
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

    const lunches = new Map<string, Range[]>();
    for (const lr of lunchRows) {
      if (lr.endMin <= lr.startMin) continue;
      const list = lunches.get(lr.expertId) ?? [];
      list.push({ start: lr.startMin, end: lr.endMin });
      lunches.set(lr.expertId, list);
    }

    const bookings = new Map<string, Range[]>();
    for (const b of bookingRows) {
      const list = bookings.get(b.expertId) ?? [];
      list.push({ start: b.startMin, end: b.endMin });
      bookings.set(b.expertId, list);
    }

    const unassignedBookings: Range[] = unassignedRows.map((u) => ({
      start: u.startMin,
      end: u.endMin,
    }));

    return {
      society: { start: socStart, end: socEnd },
      shifts,
      leaves,
      lunches,
      bookings,
      unassignedBookings,
      nowEpochMin: nowIst / 60000,
      today,
    };
  }

  /**
   * Computes remaining society expert capacity for slot [s, s + dur] on `date`:
   * remainingCapacity = freeActiveExperts - overlappingUnassignedBookings.
   */
  private hasSlotCapacity(
    ctx: Ctx,
    date: string,
    dayBase: number,
    s: number,
    dur: number,
  ): boolean {
    let freeExperts = 0;
    for (const [expertId, expertShifts] of ctx.shifts) {
      if (this.isExpertFree(ctx, expertId, expertShifts, date, dayBase, s, dur)) {
        freeExperts += 1;
      }
    }
    if (freeExperts === 0) return false;

    const absS = dayBase + s;
    const absE = dayBase + s + dur;
    let unassignedDemand = 0;
    for (const ub of ctx.unassignedBookings) {
      if (absS < ub.end + BUFFER_MIN && absE + BUFFER_MIN > ub.start) {
        unassignedDemand += 1;
      }
    }
    return freeExperts - unassignedDemand > 0;
  }

  /**
   * Every 15-minute slot of the day from society start time to closing minus duration,
   * each flagged available true/false (past slots or slots within MIN_LEAD_MIN are kept as false).
   * available = slot starts >= earliest lead time && (free active experts - overlapping unassigned demand) > 0.
   */
  private computeSlots(ctx: Ctx, date: string, durationMin: number): SlotState[] {
    const base = dayBaseMin(date);
    const earliest = date === ctx.today ? ctx.nowEpochMin - base + MIN_LEAD_MIN : -Infinity;
    const first = Math.ceil(ctx.society.start / SLOT_STEP_MIN) * SLOT_STEP_MIN;

    const result: SlotState[] = [];
    for (let s = first; s + durationMin <= ctx.society.end; s += SLOT_STEP_MIN) {
      result.push({
        start: s,
        available: s >= earliest && this.hasSlotCapacity(ctx, date, base, s, durationMin),
      });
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

    const lunchList = ctx.lunches.get(expertId);
    if (lunchList) {
      for (const lunch of lunchList) {
        if (absS < lunch.end && absE > lunch.start) return false;
      }
    }

    const list = ctx.bookings.get(expertId);
    if (list) {
      for (const b of list) {
        if (absS < b.end + BUFFER_MIN && absE + BUFFER_MIN > b.start) return false;
      }
    }
    return true;
  }
}