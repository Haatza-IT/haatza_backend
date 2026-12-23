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