import { Prisma } from '../../generated/prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import type {
    NestBookingDetails,
    NestBookingDetailsRow,
} from './nestbooking-details.types';

/** Fixed contact number returned as "call". Not stored in or fetched from the database. */
const BOOKING_CALL_NUMBER = '+919110814188';

const asString = (value: unknown): string =>
    typeof value === 'string' ? value : value == null ? '' : String(value);

const asNumber = (value: unknown): number => {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
};

const asBoolean = (value: unknown): boolean => value === true;

/**
 * extended_details is a JSON object of the nest_duration "extend*" columns.
 * When the only matching column is literally called extended_details, its value is returned directly.
 * Never null: falls back to an empty object.
 */
const asExtendedDetails = (value: unknown): unknown => {
    if (value === null || value === undefined) return {};
    if (typeof value === 'object' && !Array.isArray(value)) {
        const obj = value as Record<string, unknown>;
        const keys = Object.keys(obj);
        if (keys.length === 1 && keys[0] === 'extended_details') {
            return obj.extended_details ?? {};
        }
    }
    return value;
};

/**
 * Fetches a single booking row from public.nest_bookings by booking_id (table_id).
 * Uses unique-key LEFT JOINs on public.user_masters (expert_id) and
 * public.society_master (society_id) so at most one row is ever returned.
 * The same user_masters join supplies the expert's average_rating and total_jobs.
 * A LEFT JOIN LATERAL on public.nest_duration (area_name = booking locality,
 * duration = booking duration in minutes) adds the extended details as a single JSON value,
 * so it never produces more than one row.
 */
export async function fetchNestBookingDetailsRow(
    prisma: PrismaService,
    bookingId: string,
): Promise<NestBookingDetailsRow | null> {
    const rows = await prisma.$queryRaw<NestBookingDetailsRow[]>(Prisma.sql`
        SELECT
            COALESCE(nb.user_id, '')                                  AS owner_id,

            -- A. Booking Information
            COALESCE(nb.status_label, '')                             AS status_label,
            COALESCE(nb.accept_extended, false)                       AS accept_extended,
            nb.booking_id::text                                       AS booking_id,
            COALESCE(to_char(nb.requested_at AT TIME ZONE 'UTC',
                'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), '')                 AS requested_at,
            COALESCE(to_char(nb.started_time AT TIME ZONE 'UTC',
                'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), '')                 AS started_time,
            COALESCE(to_char(nb.completed_time AT TIME ZONE 'UTC',
                'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), '')                 AS completed_time,
            COALESCE(nb.duration::text, '')                           AS duration,
            COALESCE(nb.booking_type, '')                             AS booking_type,
            COALESCE(to_char(nb.booking_date, 'YYYY-MM-DD'), '')      AS booking_date,
            COALESCE(to_char(nb.booking_time, 'HH24:MI:SS'), '')      AS booking_time,
            COALESCE(to_char(nb.confirmed_at AT TIME ZONE 'UTC',
                'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), '')                 AS confirmed_at,
            COALESCE(nb.reschedule, false)                            AS reschedule,
            COALESCE(to_char(nb.rescheduled_at AT TIME ZONE 'UTC',
                'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), '')                 AS rescheduled_at,

            -- B. Customer Information
            COALESCE(nb.user_address, '')                             AS user_address,
            COALESCE(nb.user_name, '')                                AS username,
            COALESCE(nb.user_phone_number, '')                        AS user_phone_number,
            COALESCE(nb.user_email_id, '')                            AS user_email_id,
            COALESCE(nb."flat_no/floor_no", '')                       AS flat_no_floor_no,
            COALESCE(nb."building/tower_name", '')                    AS building_tower_name,

            -- C. Expert Information (user_masters via expert_id: name, average_rating, total_jobs; no photo col on user_masters)
            COALESCE(nb.expert_id, '')                                AS expert_id,
            COALESCE(NULLIF(nb.expert_name, ''), em.name, '')         AS expert_name,
            COALESCE(nb.expert_photo, '')                             AS expert_photo,
            COALESCE(nb.rating, 0)::float8                            AS rating,
            COALESCE(nb.review, '')                                   AS review,
            COALESCE(em.average_rating, 0)::float8                    AS average_rating,
            COALESCE(em.total_jobs, 0)::int                           AS total_jobs,

            -- D. Society Information (society_master via PK society_id FK)
            COALESCE(nb.society_id, 0)::float8                        AS society_id,
            COALESCE(NULLIF(sm.name, ''), nb.society_name, '')        AS society_name,

            -- E. Payment Information
            COALESCE(nb.total_amount, 0)::float8                      AS total_amount,
            COALESCE(nb.payment_status, false)                        AS payment_status,
            COALESCE(nb.payment_method, '')                           AS payment_method,
            COALESCE(nb.payment_id, '')                               AS payment_id,
            COALESCE(nb.extended_payment_id, '')                      AS extended_payment_id,
            COALESCE(nb.refund_status, false)                         AS refund_status,
            COALESCE(nb.refund_initiated, false)                      AS refund_initiated,

            -- F. Pricing Information
            COALESCE(nb.mrp, 0)::float8                               AS mrp,
            COALESCE(nb.selling_price, 0)::float8                     AS selling_price,
            COALESCE(nb.expert_mobility_fee, 0)::float8               AS expert_mobility_fee,
            COALESCE(nb.tips, 0)::float8                              AS tips,
            COALESCE(nb.extended_amount, 0)::float8                   AS extended_amount,
            COALESCE(nb.extended_duration::text, '')                  AS extended_duration,
            COALESCE(nb.coupon_code, '')                              AS coupon_code,

            -- G. NEST Pass Information
            COALESCE(nb.pass_id, '')                                  AS pass_id,
            COALESCE(nb.is_pass_booking, false)                       AS is_pass_booking,
            COALESCE(nb.nest_pass_booking_id, '')                     AS nest_pass_booking_id,

            -- H. Wallet and Tax Information
            COALESCE(nb.wallet_deducted, false)                       AS wallet_debited,
            COALESCE(nb.confirmation_done, false)                     AS confirmation_done,
            COALESCE(nb.is_wallet_used, false)                        AS is_wallet_used,
            COALESCE(nb.cgst, 0)::float8                              AS cgst,
            COALESCE(nb.sgst, 0)::float8                              AS sgst,
            COALESCE(nb.igst, 0)::float8                              AS igst,

            -- I. OTP and Extended Details
            COALESCE(nb.otp, '')                                      AS otp,
            nd.extended_details                                       AS extended_details,
            COALESCE(to_jsonb(nb)->>'invoice_url', '')                AS invoice_url
        FROM public.nest_bookings nb
        LEFT JOIN public.user_masters em ON em.expert_id = nb.expert_id
        LEFT JOIN public.society_master sm ON sm.society_id = nb.society_id
        -- nest_duration row for this booking: area_name = booking locality (falls back to the society locality
        -- when the booking has none), duration = booking duration in minutes. (duration, area_name) is the
        -- primary key, so at most one row matches.
        -- Every column of that row whose name contains "extend" (extended_price, extended_duration, ...)
        -- is returned as one JSON object, so no column name has to be guessed. {} when nothing matches.
        LEFT JOIN LATERAL (
            SELECT COALESCE(
                       jsonb_object_agg(kv.key, kv.value) FILTER (WHERE kv.key ILIKE '%extend%'),
                       '{}'::jsonb
                   ) AS extended_details
            FROM public.nest_duration d
            CROSS JOIN LATERAL jsonb_each(to_jsonb(d)) AS kv
            WHERE lower(trim(d.area_name)) =
                      lower(trim(COALESCE(NULLIF(trim(nb.locality), ''), sm.locality)))
              AND d.duration = (EXTRACT(EPOCH FROM nb.duration) / 60)::int
        ) nd ON true
        WHERE nb.booking_id = ${bookingId}::uuid
        LIMIT 1
    `);

    return rows[0] ?? null;
}

/**
 * Maps a raw booking details row to the canonical 54-field response object
 * with strict type-aware defaults (no null or undefined values anywhere).
 * extended_details falls back to an empty object when nest_duration has no matching row or no extend* columns.
 * call is a fixed value and does not come from the row.
 */
export function mapNestBookingDetails(
    row: NestBookingDetailsRow,
): NestBookingDetails {
    return {
        status_label: asString(row.status_label),
        accept_extended: asBoolean(row.accept_extended),
        booking_id: asString(row.booking_id),
        requested_at: asString(row.requested_at),
        started_time: asString(row.started_time),
        completed_time: asString(row.completed_time),
        duration: asString(row.duration),
        booking_type: asString(row.booking_type),
        booking_date: asString(row.booking_date),
        booking_time: asString(row.booking_time),
        confirmed_at: asString(row.confirmed_at),
        reschedule: asBoolean(row.reschedule),
        rescheduled_at: asString(row.rescheduled_at),

        user_address: asString(row.user_address),
        username: asString(row.username),
        user_phone_number: asString(row.user_phone_number),
        user_email_id: asString(row.user_email_id),
        'flat_no/floor_no': asString(row.flat_no_floor_no),
        'building/tower_name': asString(row.building_tower_name),

        expert_id: asString(row.expert_id),
        expert_name: asString(row.expert_name),
        expert_photo: asString(row.expert_photo),
        rating: asNumber(row.rating),
        review: asString(row.review),
        average_rating: asNumber(row.average_rating),
        total_jobs: asNumber(row.total_jobs),

        society_id: asNumber(row.society_id),
        society_name: asString(row.society_name),

        total_amount: asNumber(row.total_amount),
        payment_status: asBoolean(row.payment_status),
        payment_method: asString(row.payment_method),
        payment_id: asString(row.payment_id),
        extended_payment_id: asString(row.extended_payment_id),
        refund_status: asBoolean(row.refund_status),
        refund_initiated: asBoolean(row.refund_initiated),

        mrp: asNumber(row.mrp),
        selling_price: asNumber(row.selling_price),
        expert_mobility_fee: asNumber(row.expert_mobility_fee),
        tips: asNumber(row.tips),
        extended_amount: asNumber(row.extended_amount),
        extended_duration: asString(row.extended_duration),
        coupon_code: asString(row.coupon_code),

        pass_id: asString(row.pass_id),
        is_pass_booking: asBoolean(row.is_pass_booking),
        nest_pass_booking_id: asString(row.nest_pass_booking_id),

        wallet_debited: asBoolean(row.wallet_debited),
        confirmation_done: asBoolean(row.confirmation_done),
        is_wallet_used: asBoolean(row.is_wallet_used),
        cgst: asNumber(row.cgst),
        sgst: asNumber(row.sgst),
        igst: asNumber(row.igst),

        otp: asString(row.otp),
        extended_details: asExtendedDetails(row.extended_details),

        call: BOOKING_CALL_NUMBER,
    };
}