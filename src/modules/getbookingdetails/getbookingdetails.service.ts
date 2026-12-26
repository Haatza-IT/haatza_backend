import { Inject, Injectable, NotFoundException } from '@nestjs/common';
// Use the same two import paths that work in getbookings.service.ts
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { GetBookingsService } from '../getbookings/getbookings.service';

@Injectable()
export class GetBookingDetailsService {
    constructor(
        @Inject(PrismaService) private readonly prisma: PrismaService,
        @Inject(GetBookingsService) private readonly getBookingsService: GetBookingsService,
    ) { }

    async getDetails(bookingId: string) {
        // Same base query as the list, so status and SLA always match
        const rows = await this.prisma.$queryRaw<any[]>(Prisma.sql`
      ${this.getBookingsService.baseQuery()}
      SELECT
        s.booking_id::text AS booking_id,
        '#' || UPPER(LEFT(s.booking_id::text, 8)) AS display_id,
        s.table_id::text AS table_id,
        s.screen_status,
        LOWER(TRIM(s.status_label)) AS raw_status,
        INITCAP(s.service_type) AS service_type,
        s.service_date::text AS scheduled_date,
        s.service_time::text AS scheduled_time,
        s.duration_minutes,
        COALESCE(EXTRACT(EPOCH FROM s.extended_duration) / 60, 0)::int AS extended_minutes,
        s.customer_notes,
        s.user_id, s.user_name, s.user_phone_number, s.user_email_id,
        s.user_address,
        s."flat_no/floor_no" AS flat_floor,
        s."building/tower_name" AS building_tower,
        s.latitude::float8 AS latitude,
        s.longitude::float8 AS longitude,
        s.society_id::text AS society_id, s.society_name, s.locality,
        s.expert_id, s.expert_name, s.expert_photo,
        (SELECT u."phoneNumber" FROM user_masters u
          WHERE u.expert_id = s.expert_id LIMIT 1) AS expert_phone,
        s.payment_status, s.payment_method, s.payment_id, s.extended_payment_id,
        s.total_amount::float8 AS total_amount,
        s.mrp::float8 AS mrp,
        s.selling_price::float8 AS selling_price,
        s.surge_fee::float8 AS surge_fee,
        s.platform_fee::float8 AS platform_fee,
        s.expert_mobility_fee::float8 AS expert_mobility_fee,
        s.cgst::float8 AS cgst, s.sgst::float8 AS sgst, s.igst::float8 AS igst,
        s.tips::float8 AS tips,
        s.extended_amount::float8 AS extended_amount,
        s.wallet_usage::float8 AS wallet_usage,
        s.coupon_code,
        s.refund_initiated, s.refund_status,
        s.rating::float8 AS rating, s.review,
        s.expert_visit_selfie, s.job_completed_by,
        s.is_pass_booking, s.pass_id, s.nest_pass_booking_id,
        s.created_at, s.requested_at, s.confirmed_at, s.assigned_time,
        s.travel_started_at, s.arrived_at, s.started_time, s.completed_time,
        s.sla_applies, s.sla_limit_minutes, s.sla_elapsed_seconds,
        s.sla_alert, s.sla_status
      FROM sla s
      WHERE s.booking_id = ${bookingId}::uuid
    `);

        const b = rows[0];
        if (!b) {
            throw new NotFoundException({ success: false, message: 'Booking not found', errors: [] });
        }

        const passes = await this.getPasses(b.user_id, b.nest_pass_booking_id);
        const usedPass = passes.find((p) => p.pass_booking_id === b.nest_pass_booking_id) ?? null;

        const open = ['booked', 'confirmed', 'assigned', 'rescheduled'].includes(b.raw_status);
        const moving = ['on the way', 'arrived'].includes(b.raw_status);
        const hasExpert = Boolean(b.expert_id);

        return {
            booking_id: b.booking_id,
            display_id: b.display_id,
            table_id: b.table_id,
            status: b.screen_status.replace(/\b\w/g, (c: string) => c.toUpperCase()),
            service_type: b.service_type,
            schedule: {
                date: b.scheduled_date,
                time: b.scheduled_time,
                duration_minutes: b.duration_minutes,
                extended_minutes: b.extended_minutes,
            },
            customer: {
                name: b.user_name,
                phone: b.user_phone_number,
                email: b.user_email_id,
                notes: b.customer_notes,
            },
            address: {
                full_address: b.user_address,
                flat_floor: b.flat_floor,
                building_tower: b.building_tower,
                society_id: b.society_id,
                society_name: b.society_name,
                locality: b.locality,
                latitude: b.latitude,
                longitude: b.longitude,
            },
            expert: hasExpert
                ? { id: b.expert_id, name: b.expert_name, phone: b.expert_phone, photo: b.expert_photo }
                : null,
            payment: {
                status: b.payment_status || (b.is_pass_booking && b.screen_status !== 'pending payment') ? 'Paid' : 'Unpaid',
                method: b.payment_method,
                payment_id: b.payment_id,
                extended_payment_id: b.extended_payment_id,
                total_amount: b.total_amount,
                mrp: b.mrp,
                selling_price: b.selling_price,
                surge_fee: b.surge_fee,
                platform_fee: b.platform_fee,
                expert_mobility_fee: b.expert_mobility_fee,
                cgst: b.cgst,
                sgst: b.sgst,
                igst: b.igst,
                tips: b.tips,
                extended_amount: b.extended_amount,
                wallet_usage: b.wallet_usage,
                coupon_code: b.coupon_code,
                refund_initiated: b.refund_initiated,
                refund_status: b.refund_status,
            },
            pass: {
                is_pass_booking: b.is_pass_booking,
                has_active_pass: passes.some((p) => p.is_active),
                pass_id: b.pass_id,
                used_pass: usedPass,
                active_passes: passes.filter((p) => p.is_active),
            },
            sla: {
                limit_minutes: b.sla_applies ? b.sla_limit_minutes : null,
                elapsed_seconds: b.sla_applies ? b.sla_elapsed_seconds : null,
                alert: b.sla_alert,
                status: b.sla_status,
            },
            timeline: {
                created_at: b.created_at,
                requested_at: b.requested_at,
                confirmed_at: b.confirmed_at,
                assigned_at: b.assigned_time,
                travel_started_at: b.travel_started_at,
                arrived_at: b.arrived_at,
                started_at: b.started_time,
                completed_at: b.completed_time,
            },
            feedback: {
                rating: b.rating,
                review: b.review,
                visit_selfie: b.expert_visit_selfie,
                job_completed_by: b.job_completed_by,
            },
            actions: {
                can_assign: open && !hasExpert,
                can_reassign: (open || moving) && hasExpert,
                can_reschedule: open,
                can_cancel: open || moving,
            },
        };
    }

    // nestpass_booking = passes the customer bought, nest_pass = pass plans
    private getPasses(userId: string | null, passBookingId: string | null) {
        return this.prisma.$queryRaw<any[]>(Prisma.sql`
      SELECT
        pb.booking_id AS pass_booking_id,
        pb.pass_id,
        np.pass_type AS pass_name,
        pb.total_visits,
        pb.remaining_visits,
        pb.completed_visits,
        pb.paid_on AS valid_from,
        pb.expired_on AS valid_until,
        COALESCE(
          pb.status = true
          AND (pb.expired_on IS NULL OR pb.expired_on > NOW())
          AND (pb.remaining_visits IS NULL OR pb.remaining_visits > 0),
          false
        ) AS is_active
      FROM nestpass_booking pb
      LEFT JOIN nest_pass np ON np.pass_id = pb.pass_id
      WHERE pb.user_id = ${userId} OR pb.booking_id = ${passBookingId}
      ORDER BY pb.created_at DESC
    `);
    }
}