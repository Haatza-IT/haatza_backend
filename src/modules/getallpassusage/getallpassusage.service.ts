import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { GetAllPassUsagesDto } from './getallpassusage.dto';

interface PassUsageRow {
    userId: string;
    email: string | null;
    phoneNumber: string | null;
    bookingId: string;
    passId: string;
    status: 'active' | 'paymentpending' | 'expired' | 'completed';
    completedVisits: number;
    totalVisits: number | null;
    remainingVisits: number | null;
    duration: string;
    paidAmount: number;
    expiryDate: Date | null;
}

interface PassUsageDetailsRow extends PassUsageRow {
    walletUsage: number;
    razorpayOrderId: string | null;
    razorpayPaymentId: string | null;
    usagePercent: number;
}

// Status order matters: "completed" wins over "expired"
const PASS_USAGE_CTE = Prisma.sql`
  WITH pass_usage AS (
    SELECT
      npb.user_id            AS "userId",
      um.email               AS "email",
      um."phoneNumber"       AS "phoneNumber",
      npb.booking_id         AS "bookingId",
      npb.pass_id            AS "passId",
      CASE
        WHEN npb.status = false THEN 'paymentpending'
        WHEN (npb.total_visits IS NOT NULL AND npb.completed_visits >= npb.total_visits)
          OR (npb.remaining_visits IS NOT NULL AND npb.remaining_visits <= 0) THEN 'completed'
        WHEN npb.expired_on IS NOT NULL AND npb.expired_on <= NOW() THEN 'expired'
        ELSE 'active'
      END                    AS "status",
      npb.completed_visits   AS "completedVisits",
      npb.total_visits       AS "totalVisits",
      npb.remaining_visits   AS "remainingVisits",
      COALESCE(npb.duration, '')  AS "duration",
      npb.paid_amount::float8     AS "paidAmount",
      npb.expired_on         AS "expiryDate",
      npb.wallet_usage::float8    AS "walletUsage",
      npb.razorpay_order_id  AS "razorpayOrderId",
      npb.created_at         AS "createdAt"
    FROM public.nestpass_booking npb
    LEFT JOIN public.user_masters um ON um."userId" = npb.user_id
  )
`;

const LIST_COLUMNS = Prisma.sql`
  "userId", "email", "phoneNumber", "bookingId", "passId", "status",
  "completedVisits", "totalVisits", "remainingVisits", "duration",
  "paidAmount", "expiryDate"
`;

@Injectable()
export class GetAllPassUsageService {
    constructor(private readonly prisma: PrismaService) { }

    async getAllPassUsages({ page, limit, search, status }: GetAllPassUsagesDto) {
        const conditions: Prisma.Sql[] = [];

        if (search) {
            // Escape LIKE wildcards so they are matched literally
            const term = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
            conditions.push(Prisma.sql`("email" ILIKE ${term} OR "phoneNumber" ILIKE ${term})`);
        }
        if (status) conditions.push(Prisma.sql`"status" = ${status}`);

        const where = conditions.length
            ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`
            : Prisma.empty;

        const [data, countRows] = await Promise.all([
            this.prisma.$queryRaw<PassUsageRow[]>`
        ${PASS_USAGE_CTE}
        SELECT ${LIST_COLUMNS}
        FROM pass_usage
        ${where}
        ORDER BY "createdAt" DESC, "bookingId" DESC
        LIMIT ${limit} OFFSET ${(page - 1) * limit}
      `,
            this.prisma.$queryRaw<{ total: number }[]>`
        ${PASS_USAGE_CTE}
        SELECT COUNT(*)::int AS "total" FROM pass_usage ${where}
      `,
        ]);

        const totalRecords = countRows[0]?.total ?? 0;

        return {
            success: true,
            message: 'Pass usages fetched successfully',
            data,
            pagination: {
                currentPage: page,
                limit,
                totalRecords,
                totalPages: Math.ceil(totalRecords / limit),
            },
        };
    }

    async getAllPassUsageDetails(bookingId: string) {
        // Payment ID: webhook events first, then wallet transactions
        const rows = await this.prisma.$queryRaw<PassUsageDetailsRow[]>`
      ${PASS_USAGE_CTE}
      SELECT
        ${LIST_COLUMNS},
        "walletUsage",
        "razorpayOrderId",
        COALESCE(
          (SELECT w.payment_id
             FROM public.razorpay_webhook_events w
            WHERE w.razorpay_order_id = NULLIF(p."razorpayOrderId", '')
              AND NULLIF(w.payment_id, '') IS NOT NULL
              AND w.status NOT ILIKE '%fail%'
              AND w.event_type NOT ILIKE '%fail%'
            ORDER BY w.created_at DESC
            LIMIT 1),
          (SELECT t.payment_id
             FROM public.wallet_transactions t
            WHERE t.razorpay_order_id = NULLIF(p."razorpayOrderId", '')
              AND NULLIF(t.payment_id, '') IS NOT NULL
              AND t.status NOT ILIKE '%fail%'
            ORDER BY t.created_at DESC
            LIMIT 1)
        ) AS "razorpayPaymentId",
        CASE
          WHEN "totalVisits" > 0
          THEN ROUND("completedVisits" * 100.0 / "totalVisits", 2)::float8
          ELSE 0::float8
        END AS "usagePercent"
      FROM pass_usage p
      WHERE "bookingId" = ${bookingId}
    `;

        if (!rows.length) throw new NotFoundException('Pass usage not found');

        return {
            success: true,
            message: 'Pass usage details fetched successfully',
            data: rows[0],
        };
    }
}