# Actions Report (Read-Only Inspection)

Generated strictly from read-only inspection of `haatza_backend`. No code, schema, configuration, or database records were modified. No secrets, tokens, API keys, or personal data are included.

---

## 1. Full Code of Reschedule Files

### 1.1 `src/modules/nest-expert-reschedule/reschedule.service.ts`

```ts
import {
    BadRequestException,
    ConflictException,
    Inject,
    Injectable,
    Logger,
    NotFoundException,
    UnprocessableEntityException,
} from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { NotificationsService } from "../notifications/notifications.service";
import { isExpertFree, Slot } from "./reschedule.availability";

// "confirmed" and "reschedule" are kept so bookings saved by the old code can still be moved
const RESCHEDULABLE = ["booked", "assigned", "rescheduled", "schedule", "reschedule", "confirmed"];
const RESCHEDULED_LABEL = "rescheduled";

const IST_OFFSET_MS = 330 * 60 * 1000;

interface Input {
    bookingId: string;
    expertId?: string;
    societyId: bigint;
    locality?: string;
    start: Date;
}

function buildSlot(start: Date, seconds: number): Slot & { time: Date; day: string } {
    const ist = new Date(start.getTime() + IST_OFFSET_MS);
    const day = ist.toISOString().slice(0, 10);
    const date = new Date(day);
    const time = new Date(`1970-01-01T${ist.toISOString().slice(11, 19)}Z`);
    const from = ist.getUTCHours() * 60 + ist.getUTCMinutes();

    return {
        start,
        end: new Date(start.getTime() + seconds * 1000),
        date,
        day,
        time,
        from,
        to: from + Math.ceil(seconds / 60),
    };
}

function formatIstDateTime(date: Date): { bookingDate: string; bookingTime: string } {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
    }).formatToParts(date);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const hour = get("hour") === "24" ? "00" : get("hour");
    return {
        bookingDate: `${get("year")}-${get("month")}-${get("day")}`,
        bookingTime: `${hour}:${get("minute")}`,
    };
}

@Injectable()
export class RescheduleService {
    private readonly logger = new Logger(RescheduleService.name);

    constructor(
        private readonly prisma: PrismaService,
        @Inject(NotificationsService)
        private readonly notificationsService: NotificationsService,
    ) { }

    /**
     * Fetches expert_fcm_token from public.user_masters via raw SQL (not in schema.prisma).
     * Never throws so notification lookups cannot affect the reschedule flow.
     */
    private async fetchExpertFcmToken(
        client: PrismaService | Prisma.TransactionClient,
        expertId: string | null | undefined,
    ): Promise<string> {
        const id = (expertId ?? "").trim();
        if (!id) return "";
        try {
            const rows = await client.$queryRaw<{ expert_fcm_token: string | null }[]>`
                SELECT expert_fcm_token
                FROM public.user_masters
                WHERE expert_id = ${id}
                LIMIT 1`;
            return (rows[0]?.expert_fcm_token ?? "").trim();
        } catch (err) {
            const reason = err instanceof Error ? err.message : "Lookup failed";
            this.logger.warn(`Failed to fetch expert_fcm_token for expert_id=${id}: ${reason}`);
            return "";
        }
    }

    async reschedule(input: Input) {
        const { bookingId, expertId, societyId, start } = input;
        if (start <= new Date()) throw new BadRequestException("reschedule_at must be in the future");

        const txOutcome = await this.prisma.$transaction(
            async (tx) => {
                await tx.$queryRaw`SELECT 1 FROM nest_bookings WHERE booking_id = ${bookingId}::uuid FOR UPDATE`;

                const booking = await tx.nest_bookings.findUnique({ where: { booking_id: bookingId } });
                if (!booking) throw new NotFoundException("Booking not found");

                const label = (booking.status_label ?? "").trim().toLowerCase();
                if (booking.completed_time || !RESCHEDULABLE.includes(label))
                    throw new ConflictException("This booking cannot be rescheduled");
                if (booking.started_time) throw new ConflictException("Service has already started");
                if (booking.society_id !== null && booking.society_id !== societyId)
                    throw new BadRequestException("society_id does not match the booking");
                if (expertId && booking.expert_id && expertId !== booking.expert_id)
                    throw new BadRequestException("expert_id does not match the booking");

                // Prisma can't read interval columns, so use raw SQL
                const [row] = await tx.$queryRaw<{ seconds: number }[]>`
          SELECT (EXTRACT(EPOCH FROM duration)
                + COALESCE(EXTRACT(EPOCH FROM extended_duration), 0))::int AS seconds
          FROM nest_bookings WHERE booking_id = ${bookingId}::uuid`;
                if (!row?.seconds) throw new UnprocessableEntityException("Booking has no duration");

                const slot = buildSlot(start, row.seconds);

                // Same lock key as initiate booking
                const lockKey = `society_slot|${societyId}|${slot.day}`;
                await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;

                const others = await tx.expert_society_master.findMany({
                    where: { society_id: societyId, is_active: true },
                    select: { expert_id: true },
                    orderBy: { expert_id: "asc" },
                });
                const ids = others.map((o) => o.expert_id);

                // Lock these experts in every society so no one else can take them meanwhile
                await tx.$queryRaw`
          SELECT id FROM expert_society_master
          WHERE expert_id = ANY(${ids}::text[])
          ORDER BY expert_id ASC, id ASC
          FOR UPDATE`;

                // Same expert first, then others in the society
                const candidates = new Set<string>();
                if (booking.expert_id) candidates.add(booking.expert_id);
                ids.forEach((id) => candidates.add(id));

                const free: string[] = [];
                for (const id of candidates) {
                    if (await isExpertFree(tx, id, societyId, bookingId, slot)) free.push(id);
                }

                // Paid bookings still waiting for an expert also need someone
                const [demand] = await tx.$queryRaw<{ total: number }[]>`
          SELECT count(*)::int AS total FROM nest_bookings
          WHERE society_id = ${societyId}
            AND booking_id <> ${bookingId}::uuid
            AND (expert_id IS NULL OR trim(expert_id) = '')
            AND completed_time IS NULL
            AND lower(trim(COALESCE(status_label, ''))) IN ('booked', 'assigned', 'ongoing', 'rescheduled', 'schedule', 'reschedule', 'on the way', 'arrived')
            AND requested_at < ${slot.end}::timestamptz + interval '5 minutes'
            AND requested_at + COALESCE(duration, interval '0') + COALESCE(extended_duration, interval '0')
                + interval '5 minutes' > ${slot.start}::timestamptz`;

                if (free.length <= (demand?.total ?? 0))
                    throw new ConflictException("No expert available at this time");

                const chosen = free[0];
                const oldExpertId = (booking.expert_id ?? "").trim();
                const expertChanged = chosen !== booking.expert_id;

                // Capture old expert's FCM token BEFORE updating the assignment
                const oldExpertFcmToken = await this.fetchExpertFcmToken(tx, oldExpertId);

                // Name and photo only (not used to decide availability)
                const [expert] = expertChanged
                    ? await tx.$queryRaw<{ name: string | null; photo: string | null }[]>`
              SELECT name, expert_photo AS photo FROM user_masters WHERE expert_id = ${chosen} LIMIT 1`
                    : [];

                const updated = await tx.nest_bookings.update({
                    where: { booking_id: bookingId },
                    data: {
                        requested_at: start,
                        rescheduled_at: start,
                        booking_date: slot.date,
                        booking_time: slot.time,
                        reschedule: true,
                        status: true,
                        status_label: RESCHEDULED_LABEL,
                        updated_at: new Date(),
                        ...(expertChanged && {
                            expert_id: chosen,
                            expert_name: expert?.name ?? null,
                            expert_photo: expert?.photo ?? null,
                        }),
                    },
                });

                return {
                    response: {
                        booking_id: updated.booking_id,
                        reschedule_at: updated.rescheduled_at,
                        expert_id: updated.expert_id,
                        expert_name: updated.expert_name,
                        expert_photo: updated.expert_photo,
                        expert_changed: expertChanged,
                    },
                    notification: {
                        bookingId: updated.booking_id,
                        oldExpertId,
                        newExpertId: (updated.expert_id ?? chosen ?? "").trim(),
                        oldExpertFcmToken,
                        expertChanged,
                        rescheduledAt: updated.rescheduled_at ?? start,
                    },
                };
            },
            { timeout: 15000 },
        );

        // Send FCM notifications strictly AFTER the reschedule transaction has committed.
        // Any missing token or Firebase failure is logged and never fails/rolls back the reschedule.
        try {
            const { bookingDate, bookingTime } = formatIstDateTime(txOutcome.notification.rescheduledAt);
            const {
                bookingId: notifiedBookingId,
                oldExpertId,
                newExpertId,
                oldExpertFcmToken,
                expertChanged,
            } = txOutcome.notification;

            if (!expertChanged) {
                if (oldExpertId && oldExpertFcmToken) {
                    await this.notificationsService.sendToToken({
                        token: oldExpertFcmToken,
                        title: "Booking Rescheduled",
                        body: `Your booking has been rescheduled to ${bookingDate} at ${bookingTime}. Please check your updated schedule.`,
                        data: {
                            type: "BOOKING_RESCHEDULED",
                            booking_id: notifiedBookingId,
                            expert_id: oldExpertId,
                            booking_date: bookingDate,
                            booking_time: bookingTime,
                        },
                    });
                }
            } else {
                const newExpertFcmToken = await this.fetchExpertFcmToken(this.prisma, newExpertId);

                if (oldExpertId && oldExpertFcmToken) {
                    await this.notificationsService.sendToToken({
                        token: oldExpertFcmToken,
                        title: "Booking Reassigned",
                        body: "Your previously assigned booking has been reassigned to another expert due to a scheduling conflict.",
                        data: {
                            type: "BOOKING_REASSIGNED",
                            booking_id: notifiedBookingId,
                            expert_id: oldExpertId,
                        },
                    });
                }

                if (newExpertId && newExpertFcmToken && newExpertId !== oldExpertId) {
                    await this.notificationsService.sendToToken({
                        token: newExpertFcmToken,
                        title: "New Booking Assigned",
                        body: `You have received a new booking for ${bookingDate} at ${bookingTime}. Please check your schedule.`,
                        data: {
                            type: "NEW_BOOKING_ASSIGNED",
                            booking_id: notifiedBookingId,
                            expert_id: newExpertId,
                            booking_date: bookingDate,
                            booking_time: bookingTime,
                        },
                    });
                }
            }
        } catch (err) {
            const reason = err instanceof Error ? err.message : "Notification error";
            this.logger.warn(`Post-reschedule FCM dispatch failed for booking=${bookingId}: ${reason}`);
        }

        return txOutcome.response;
    }
}
```

### 1.2 `src/modules/nest-expert-reschedule/reschedule.availability.ts`

```ts
import type { Prisma } from "../../generated/prisma/client";

export interface Slot {
    start: Date;
    end: Date;
    date: Date; // IST date
    from: number; // minutes from midnight, IST
    to: number;
}

// @db.Time values come back as 1970-01-01 in UTC
const minutes = (t: Date) => t.getUTCHours() * 60 + t.getUTCMinutes();

export async function isExpertFree(
    tx: Prisma.TransactionClient,
    expertId: string,
    societyId: bigint,
    bookingId: string,
    slot: Slot,
): Promise<boolean> {
    // 1. Whole booking fits inside an active shift in this society
    const shifts = await tx.expert_society_master.findMany({
        where: { expert_id: expertId, society_id: societyId, is_active: true },
    });
    const inShift = shifts.some(
        (s) => slot.from >= minutes(s.shift_start_time) && slot.to <= minutes(s.shift_end_time),
    );
    if (!inShift) return false;

    // 2. No approved leave (missing or invalid times = full day)
    const leaves = await tx.expertleave_request.findMany({
        where: { expert_id: expertId, leave_date: slot.date, status: true },
    });
    const onLeave = leaves.some((l) => {
        if (!l.start_time || !l.end_time) return true;
        const from = minutes(l.start_time);
        const to = minutes(l.end_time);
        if (to <= from) return true;
        return slot.from < to && slot.to > from;
    });
    if (onLeave) return false;

    // 3. No clash in ANY society, keeping a 5-minute gap
    const clashes = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM nest_bookings
    WHERE expert_id = ${expertId}
      AND booking_id <> ${bookingId}::uuid
      AND (
        (completed_time IS NULL
          AND lower(trim(COALESCE(status_label, ''))) IN ('assigned', 'ongoing', 'rescheduled', 'schedule', 'reschedule', 'on the way', 'arrived'))
        OR (completed_time IS NOT NULL
          AND lower(trim(COALESCE(status_label, ''))) NOT IN ('cancelled', 'failed', 'pending payment', 'booked'))
      )
      AND requested_at < ${slot.end}::timestamptz + interval '5 minutes'
      AND COALESCE(
            completed_time,
            requested_at + COALESCE(duration, interval '0') + COALESCE(extended_duration, interval '0')
          ) + interval '5 minutes' > ${slot.start}::timestamptz
    LIMIT 1`;

    return clashes.length === 0;
}
```

### 1.3 `src/modules/nest-expert-reschedule/reschedule.module.ts`

```ts
import { Module } from "@nestjs/common";
import { PrismaModule } from "../../database/prisma.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { RescheduleController } from "./reschedule.controller";
import { RescheduleService } from "./reschedule.service";

@Module({
    imports: [PrismaModule, NotificationsModule],
    controllers: [RescheduleController],
    providers: [RescheduleService],
})
export class RescheduleModule { }
```

---

## 2. `updateBookingStatus()`, `assignExpertAtomicallyTx()`, and `nest-booking.module.ts`

### 2.1 `updateBookingStatus()` (`src/modules/nest-booking/nest-booking.service.ts`, lines 2332–2425)

```ts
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
              completed_time = ${isCompleted ? Prisma.sql`COALESCE(completed_time, NOW())` : Prisma.sql`completed_time`},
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
```

### 2.2 `assignExpertAtomicallyTx()` (`src/modules/nest-booking/nest-booking.service.ts`, lines 2680–2875)

```ts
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
```

### 2.3 `src/modules/nest-booking/nest-booking.module.ts`

```ts
import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { RazorpayModule } from '../razorpay/razorpay.module';
import { NestBookingController } from './nest-booking.controller';
import { NestBookingService } from './nest-booking.service';
import { NestBookingPaymentReconcileJob } from './nest-booking-payment-reconcile.job';

// PrismaModule and AuthModule are @Global().
@Module({
  imports: [RazorpayModule, NotificationsModule],
  controllers: [NestBookingController],
  providers: [NestBookingService, NestBookingPaymentReconcileJob],
  exports: [NestBookingService],
})
export class NestBookingModule { }
```

**Exports:** `[NestBookingService]`

*(Note: `updateBookingStatus()` currently has **no callers** in `src/`. `assignExpertAtomicallyTx()` is `private` and is called only inside `nest-booking.service.ts` at lines `1383` and `2247`.)*

---

## 3. Is `POST /reschedule` Called by Any App or Code Visible Here?

**No callers found in this repository.**

- There is no frontend or mobile app source code in this repository, so external client calls cannot be confirmed from here.
- Within `src/` and `docs/`, `RescheduleModule` is only imported/registered in `src/app.module.ts:42,115`.
- `RescheduleService` is only referenced inside `src/modules/nest-expert-reschedule/` (`reschedule.controller.ts` and `reschedule.module.ts`).
- `POST /reschedule` (`src/modules/nest-expert-reschedule/reschedule.controller.ts:5-22`) currently has **no authentication guard** (it contains the comment `// add your auth guard here`).

---

## 4. Code for Refunds or Listing Free Experts

### 4.1 Refunds

**No refund execution code or refund API exists in this repository.**

- Searching `src/` (excluding `src/generated/`) for `refunds.` and `createRefund` returned **0 matches**.
- Only **read-only boolean flags** (`refund_status`, `refund_initiated`) are read and returned in:
  - `src/modules/getbookingdetails/getbookingdetails.service.ts:52,125-126`
  - `src/modules/nestbooking-details/nestbooking-details.mapper.ts:102-103,203-204`
  - `src/modules/nestbooking-details/nestbooking-details.types.ts:46-47,121-122`
- `docs/live-tracking-api.md:702` lists the cancel booking API (with refund rules) as not built yet.

### 4.2 Listing Free Experts

**No HTTP API exists to list free/available experts.**

- Expert-related controllers found in `src/` only cover device registration (`expert-device`), job lists (`expertjoblist`, `expertcompletedjoblist`, `expertjoblistdetails`), reviews (`expert-review`), status checks (`checkexpertstatus`), general experts (`api/haatza_nest_experts`), and society location checks (`checklocationavailable`).
- Free-expert availability checks exist only **internally** inside services:
  1. `NestBookingService.assignExpertAtomicallyTx()` (`src/modules/nest-booking/nest-booking.service.ts:2680-2875`) — picks and locks one expert during booking confirmation / pass booking (called at lines `1383` and `2247`).
  2. `NestBookingService.hasSlotCapacity()` (`src/modules/nest-booking/nest-booking.service.ts:3084-3108`) — counts `freeExperts` internally as a boolean capacity check for slots.
  3. `isExpertFree()` (`src/modules/nest-expert-reschedule/reschedule.availability.ts:14-62`) — called by `RescheduleService.reschedule()` (`reschedule.service.ts:153`) to pick `free[0]`.
  4. `getSocietyExpertAvailability()` (`src/modules/nest-dashboard/nest-dashboard.service.ts:577`) — called at line `375`, returns a `boolean`.

---

## 5. Additional Observations Noted During Inspection

- **Lunch breaks:** `reschedule.availability.ts` checks shifts, leaves, and 5-minute booking overlaps, but does **not** check `expert_attendance` lunch breaks (unlike `assignExpertAtomicallyTx()` in `nest-booking.service.ts:2772-2783`).
- **`'rescheduled'` status gap:** `RescheduleService.reschedule()` writes `status_label = 'rescheduled'` (and does not set `updated_by`), whereas `BOOKING_STATUS_BOOLEAN_MAP` in `src/modules/nest-booking/nest-booking.types.ts:20-30` contains `'reschedule'` but **not** `'rescheduled'`, so passing `'rescheduled'` to `NestBookingService.updateBookingStatus()` would fail validation.
