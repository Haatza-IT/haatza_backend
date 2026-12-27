import { Prisma } from '../../generated/prisma/client';

/** Free time the expert must have between the end of a booking and the next one. */
export const EXTENSION_BUFFER_MIN = 15;

/**
 * Statuses of a confirmed, not yet finished booking (same list as slot blocking).
 * completed_time is not used to filter: it holds the expected end once a service starts.
 */
const ACTIVE_STATUSES = ['assigned', 'ongoing', 'reschedule', 'rescheduled', 'on the way', 'arrived'];

/**
 * Recalculates accept_extended for every active booking of this expert.
 * true  = the shortest extension option (nest_duration.extend_details) fits: the booking is not
 *         already extended, the expert is active, on shift, not on leave or break, and the next
 *         booking starts at least 15 minutes after the extended end.
 * false = otherwise.
 */
export function blockExtensionsSql(expertId: string): Prisma.Sql {
    return Prisma.sql`
    WITH active AS (
      SELECT booking_id,
             locality,
             society_id,
             duration,
             is_extended,
             extended_duration,
             COALESCE(requested_at, (booking_date + booking_time) AT TIME ZONE 'Asia/Kolkata') AS start_at,
             -- Real expected end once started (completed_time), otherwise the scheduled end
             COALESCE(
               completed_time,
               COALESCE(requested_at, (booking_date + booking_time) AT TIME ZONE 'Asia/Kolkata')
                 + COALESCE(duration, interval '0') + COALESCE(extended_duration, interval '0')
             ) AS end_at
      FROM public.nest_bookings
      WHERE expert_id = ${expertId}
        AND lower(trim(COALESCE(status_label, ''))) = ANY(${ACTIVE_STATUSES}::text[])
    ),
    shortest AS (
      SELECT a.*, opt.minutes
      FROM active a
      LEFT JOIN public.society_master sm ON sm.society_id = a.society_id
      LEFT JOIN LATERAL (
        SELECT extend_details::text::jsonb AS details
        FROM public.nest_duration
        WHERE lower(trim(area_name)) = lower(trim(COALESCE(NULLIF(trim(a.locality), ''), sm.locality)))
          AND duration = round(EXTRACT(EPOCH FROM a.duration) / 60)::int
        LIMIT 1
      ) nd ON true
      LEFT JOIN LATERAL (
        SELECT min(substring(COALESCE(item->>'duration', item->>'duration_minutes') FROM '[0-9]+')::int) AS minutes
        FROM jsonb_array_elements(
               CASE WHEN jsonb_typeof(nd.details) = 'array' THEN nd.details ELSE '[]'::jsonb END
             ) AS item
        WHERE trim(COALESCE(item->>'duration', item->>'duration_minutes'))
                ~* '^0*[1-9][0-9]*[[:space:]]*(min|mins|minute|minutes)?$'
          AND trim(COALESCE(item->>'onsale', item->>'price', item->>'mrp')) ~ '^[0-9]+([.][0-9]{1,2})?$'
          AND trim(COALESCE(item->>'onsale', item->>'price', item->>'mrp'))::numeric > 0
      ) opt ON true
    ),
    slot AS (
      SELECT s.*,
             s.start_at AT TIME ZONE 'Asia/Kolkata'              AS start_ist,
             s.end_at AT TIME ZONE 'Asia/Kolkata' AS end_ist,
             (s.end_at + s.minutes * interval '1 minute') AT TIME ZONE 'Asia/Kolkata' AS new_end_ist
      FROM shortest s
    ),
    result AS (
      SELECT c.booking_id,
             COALESCE(
               c.minutes IS NOT NULL
               AND lower(trim(COALESCE(c.is_extended, ''))) NOT IN ('extended_paid', 'extended_payment_review')
               AND COALESCE(c.extended_duration, interval '0') = interval '0'
               AND EXISTS (
                 SELECT 1 FROM public.user_masters um
                 WHERE um.expert_id = ${expertId} AND um.status = true
               )
               AND EXISTS (
                 SELECT 1 FROM public.expert_society_master esm
                 WHERE esm.expert_id = ${expertId}
                   AND esm.society_id = c.society_id
                   AND esm.is_active = true
                   AND c.new_end_ist::date = c.start_ist::date
                   AND c.start_ist::time >= esm.shift_start_time
                   AND c.new_end_ist::time <= esm.shift_end_time
               )
               AND NOT EXISTS (
                 SELECT 1 FROM public.expertleave_request l
                 WHERE l.expert_id = ${expertId}
                   AND l.status = true
                   AND l.leave_date = c.start_ist::date
                   AND (
                     l.start_time IS NULL OR l.end_time IS NULL OR l.end_time <= l.start_time
                     OR (c.end_ist::time < l.end_time AND c.new_end_ist::time > l.start_time)
                   )
               )
               AND NOT EXISTS (
                 SELECT 1 FROM public.expert_attendance ea
                 WHERE ea.expert_id = ${expertId}
                   AND ea.attendance_date = c.start_ist::date
                   AND ea.break_start_time IS NOT NULL
                   AND ea.break_start_time AT TIME ZONE 'Asia/Kolkata' < c.new_end_ist
                   AND COALESCE(ea.break_end_time, ea.break_start_time + interval '40 minutes')
                         AT TIME ZONE 'Asia/Kolkata' > c.end_ist
               )
               AND NOT EXISTS (
                 SELECT 1 FROM active nxt
                 WHERE nxt.booking_id <> c.booking_id
                   AND nxt.start_at >= c.start_at
                   AND nxt.start_at < c.end_at
                                      + ((${EXTENSION_BUFFER_MIN}::int + c.minutes) * interval '1 minute')
               ),
               false
             ) AS allowed
      FROM slot c
    )
    UPDATE public.nest_bookings AS target
    SET accept_extended = result.allowed,
        updated_at = NOW()
    FROM result
    WHERE target.booking_id = result.booking_id
      AND target.accept_extended IS DISTINCT FROM result.allowed
  `;
}

/** Returns a row when the next booking starts less than 15 minutes after the extended end. */
export function bufferConflictSql(
    expertId: string,
    bookingId: string,
    startAt: Date,
    extendedEnd: Date,
): Prisma.Sql {
    return Prisma.sql`
    SELECT 1 AS conflict
    FROM public.nest_bookings
    WHERE expert_id = ${expertId}
      AND booking_id <> ${bookingId}::uuid
      AND lower(trim(COALESCE(status_label, ''))) = ANY(${ACTIVE_STATUSES}::text[])
      AND COALESCE(requested_at, (booking_date + booking_time) AT TIME ZONE 'Asia/Kolkata') >= ${startAt}::timestamptz
      AND COALESCE(requested_at, (booking_date + booking_time) AT TIME ZONE 'Asia/Kolkata')
            < ${extendedEnd}::timestamptz + (${EXTENSION_BUFFER_MIN}::int * interval '1 minute')
    LIMIT 1
  `;
}