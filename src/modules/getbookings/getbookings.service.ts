import { Inject, Injectable } from '@nestjs/common';
// Check these two import lines against bookings.service.ts
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type { GetBookingsFilter } from './getbookings.dto';

const SCHEDULED_SLA_MIN = 5;
const INSTANT_SLA_MIN = 15;

@Injectable()
export class GetBookingsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

  async getBookings(query: GetBookingsFilter) {
    const { page, limit } = query;
    const offset = (page - 1) * limit;
    const base = this.baseQuery();
    const where = this.buildWhere(query);

    const [bookings, countRows] = await Promise.all([
      this.prisma.$queryRaw<any[]>(Prisma.sql`
        ${base}
        SELECT
          s.booking_id::text AS booking_id,
          '#' || UPPER(LEFT(s.booking_id::text, 8)) AS display_id,
          s.user_name         AS customer_name,
          s.user_phone_number AS customer_phone,
          INITCAP(s.service_type) AS service_type,
          COALESCE(NULLIF(s.locality, ''), s.society_name) AS area,
          s.service_date::text AS scheduled_date,
          s.service_time::text AS scheduled_time,
          (s.duration_minutes / 60.0)::float8 AS duration_hours,
          s.rating::float8       AS rating,
          s.total_amount::float8 AS amount,
          CASE WHEN s.payment_status OR (s.is_pass_booking AND s.screen_status <> 'pending payment')
            THEN 'Paid' ELSE 'Unpaid' END AS payment_status,
          INITCAP(s.screen_status) AS status,
          s.sla_alert,
          CASE WHEN s.sla_applies THEN s.sla_elapsed_seconds END AS sla_elapsed_seconds
        FROM sla s
        WHERE ${where}
        ORDER BY s.created_at DESC, s.booking_id DESC
        LIMIT ${limit} OFFSET ${offset}
      `),
      this.prisma.$queryRaw<{ total: number }[]>(Prisma.sql`
        ${base}
        SELECT COUNT(*)::int AS total FROM sla s WHERE ${where}
      `),
    ]);

    const totalRecords = countRows[0]?.total ?? 0;
    return {
      bookings,
      pagination: {
        currentPage: page,
        limit,
        totalRecords,
        totalPages: Math.ceil(totalRecords / limit),
      },
    };
  }

  // SLA is calculated inside the database, so filters work before pagination
  baseQuery(): Prisma.Sql {
    return Prisma.sql`
      WITH b AS (
        SELECT
          nb.*,
          CASE LOWER(TRIM(nb.status_label))
            WHEN 'booked' THEN 'booked'
            WHEN 'confirmed' THEN 'booked'
            WHEN 'assigned' THEN 'assigned'
            WHEN 'on the way' THEN 'assigned'
            WHEN 'arrived' THEN 'assigned'
            WHEN 'rescheduled' THEN 'rescheduled'
            WHEN 'pending payment' THEN 'pending payment'
            WHEN 'ongoing' THEN 'ongoing'
            WHEN 'completed' THEN 'completed'
            WHEN 'cancelled' THEN 'cancelled'
          END AS screen_status,
          CASE WHEN LOWER(nb.booking_type) = 'instant' THEN 'instant' ELSE 'scheduled' END
            AS service_type,
          COALESCE(nb.booking_date, (nb.requested_at AT TIME ZONE 'Asia/Kolkata')::date)
            AS service_date,
          COALESCE(nb.booking_time, (nb.requested_at AT TIME ZONE 'Asia/Kolkata')::time)
            AS service_time,
          (EXTRACT(EPOCH FROM nb.duration) / 60)::int AS duration_minutes
        FROM nest_bookings nb
      ),
      t AS (
        SELECT
          b.*,
          CASE
            WHEN b.service_type = 'instant' AND b.reschedule = false
              THEN b.created_at
            ELSE b.requested_at
          END AS sla_start,
          COALESCE(b.arrived_at, CASE WHEN b.screen_status = 'ongoing' THEN b.started_time END) AS reached_at,
          CASE WHEN b.service_type = 'instant'
            THEN ${INSTANT_SLA_MIN}::int ELSE ${SCHEDULED_SLA_MIN}::int
          END AS sla_limit_minutes
        FROM b
        WHERE b.screen_status IS NOT NULL
      ),
      e AS (
        SELECT
          t.*,
          (t.screen_status IN ('booked', 'assigned', 'rescheduled')
            OR (t.screen_status = 'ongoing' AND t.reached_at IS NOT NULL)) AS sla_applies,
          GREATEST(
            FLOOR(EXTRACT(EPOCH FROM (COALESCE(t.reached_at, NOW()) - t.sla_start))),
            0
          )::int AS sla_elapsed_seconds
        FROM t
      ),
      sla AS (
        SELECT
          e.*,
          CASE
            WHEN NOT e.sla_applies THEN NULL
            WHEN e.sla_elapsed_seconds > e.sla_limit_minutes * 60 THEN 'SLA Risk'
            ELSE 'On Time'
          END AS sla_alert,
          CASE
            WHEN NOT e.sla_applies THEN 'not_applicable'
            WHEN e.sla_elapsed_seconds > e.sla_limit_minutes * 60 THEN 'breached'
            WHEN e.reached_at IS NOT NULL THEN 'met'
            ELSE 'running'
          END AS sla_status
        FROM e
      )
    `;
  }

  private buildWhere(q: GetBookingsFilter): Prisma.Sql {
    const conds: Prisma.Sql[] = [Prisma.sql`TRUE`];

    if (q.search) {
      const text = q.search.replace(/^#/, '').replace(/[\\%_]/g, '\\$&');
      const like = `%${text}%`;
      conds.push(Prisma.sql`(
        s.booking_id::text ILIKE ${like}
        OR s.user_name ILIKE ${like}
        OR s.user_phone_number ILIKE ${like}
        OR s.user_address ILIKE ${like}
        OR s.society_name ILIKE ${like}
        OR s.locality ILIKE ${like}
      )`);
    }
    if (q.fromDate) conds.push(Prisma.sql`s.service_date >= ${q.fromDate}::date`);
    if (q.toDate) conds.push(Prisma.sql`s.service_date <= ${q.toDate}::date`);
    if (q.status) {
      const status = q.status === 'pending_payment' ? 'pending payment' : q.status;
      conds.push(Prisma.sql`s.screen_status = ${status}`);
    }
    if (q.serviceType) conds.push(Prisma.sql`s.service_type = ${q.serviceType}`);
    if (q.slaAlert) {
      const alert = q.slaAlert === 'sla_risk' ? 'SLA Risk' : 'On Time';
      conds.push(Prisma.sql`s.sla_alert = ${alert}`);
    }
    if (q.duration) conds.push(Prisma.sql`s.duration_minutes = ${q.duration * 60}`);
    if (q.societyId) conds.push(Prisma.sql`s.society_id = ${q.societyId}::bigint`);

    return Prisma.join(conds, ' AND ');
  }
}