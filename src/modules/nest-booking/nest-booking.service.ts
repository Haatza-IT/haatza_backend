import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type { NestAvailabilityQuery } from './nest-booking.schema';
import type {
  NestAvailabilityData,
  NestDateOption,
  NestDurationOption,
  NestSlotOption,
} from './nest-booking.types';

/* ------------------------------------------------------------------ */
/* Config                                                              */
/* ------------------------------------------------------------------ */
const IST_OFFSET_MS = 330 * 60 * 1000;
const SLOT_STEP_MIN = 15;
const BUFFER_MIN = 5; // expert rest time after every booking
// Booking window = today, tomorrow, day after tomorrow.
// Today still has slots  -> show today + tomorrow.
// Today is over/full     -> show tomorrow + day after tomorrow.
const MAX_DATES = 2; // dates shown to the customer
const SEARCH_DAYS = 3; // size of the booking window
const MIN_LEAD_MIN = (() => {
  const v = Number(process.env.NEST_MIN_LEAD_MINUTES ?? 15);
  return Number.isFinite(v) && v >= 0 ? v : 15;
})();
// 11:55 + 15 = 12:10 -> first slot is 12:15 (12:00 is hidden)

/**
 * Booking statuses that BLOCK an expert's time.
 * nest_bookings.status is Boolean in schema.prisma, but the business
 * statuses are Assigned / Ongoing. Casting to text handles both:
 *   text column    -> 'assigned' | 'ongoing'
 *   boolean column -> 'true'
 * Completed / cancelled / pending-payment rows never match
 * (completed rows are also excluded by completed_time IS NULL).
 * >>> Adjust this ONE list if your real status values differ. <<<
 */
const BLOCKING_STATUSES = ['assigned', 'ongoing', 'true'];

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

/** "02:00:00" | "60 mins" | "1 hr" | "90" -> minutes. null when it cannot be read. */
const parsePassMinutes = (raw: string | null): number | null => {
  if (!raw) return null;
  const text = raw.trim();
  // time format used in nestpass_booking.duration, e.g. 02:00:00 = 120 minutes
  const t = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (t) return Number(t[1]) * 60 + Number(t[2]);
  const m = text.match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[1]);
  return /h/i.test(raw) ? Math.round(n * 60) : Math.round(n);
};

@Injectable()
export class NestBookingService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /* ================================================================ */
  /* Public                                                            */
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
      // first (soonest-expiring) active pass that covers this duration
      const pass = passRows.find((p) => {
        const mins = parsePassMinutes(p.duration);
        return mins === null || mins === d.duration; // no duration on pass = all durations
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

    /* 3. experts of this society + their shifts ---------------------- */
    const expertRows = await this.prisma.$queryRaw<ExpertShiftRow[]>(Prisma.sql`
      SELECT esm.expert_id                           AS "expertId",
             to_char(esm.shift_start_time, 'HH24:MI') AS "shiftStart",
             to_char(esm.shift_end_time,   'HH24:MI') AS "shiftEnd"
      FROM expert_society_master esm
      WHERE esm.society_id = ${q.society_id}::bigint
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
      return { ...base, message: 'No experts available for this society' };
    }
    const expertIds = [...shifts.keys()];

    /* 4. leaves + bookings (bulk, whole search window) --------------- */
    const fromDate = today;
    const toDate = addDays(today, SEARCH_DAYS - 1);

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
      // Bookings are matched by expert_id ONLY (not society) so an expert that
      // works in several societies is blocked across all of them.
      // Scheduled start = started_time. End = completed_time, else start + duration
      // + extended_duration. The 5-min buffer is applied in code.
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
        WHERE b.expert_id = ANY(${expertIds}::text[])
          AND b.started_time IS NOT NULL
          AND b.completed_time IS NULL
          AND lower(b.status::text) = ANY(${BLOCKING_STATUSES}::text[])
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

    const ctx: Ctx = {
      society: { start: socStart, end: socEnd },
      shifts,
      leaves,
      bookings,
      nowEpochMin: nowIst / 60000,
      today,
    };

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
  /* Core slot engine                                                  */
  /* ================================================================ */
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
          break; // one eligible expert is enough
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

    // whole duration inside the expert's shift
    if (!expertShifts.some((sh) => s >= sh.start && e <= sh.end)) return false;

    // approved leave
    const leaveList = ctx.leaves.get(`${expertId}|${date}`);
    if (leaveList) {
      for (const l of leaveList) {
        if (l.fullDay) return false;
        if (s < l.end && e > l.start) return false;
      }
    }

    // existing bookings with 5-minute buffer (before our slot and after it)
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