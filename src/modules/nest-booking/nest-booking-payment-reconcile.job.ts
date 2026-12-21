import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RazorpayService } from '../razorpay/razorpay.service';
import { NestBookingService } from './nest-booking.service';

const BATCH_SIZE = 50;
const MIN_AGE_MINUTES = 1; // give the normal /verifypayment flow a head start
const MAX_AGE_HOURS = 24; // stop checking very old unpaid bookings

const toPaise = (rupees: number): number => Math.round((rupees + Number.EPSILON) * 100);

interface PendingBooking {
    bookingId: string;
    orderId: string;
    totalAmount: number;
}

@Injectable()
export class NestBookingPaymentReconcileJob {
    private readonly logger = new Logger(NestBookingPaymentReconcileJob.name);
    private running = false; // prevents two runs overlapping in the same process

    constructor(
        @Inject(PrismaService) private readonly prisma: PrismaService,
        @Inject(RazorpayService) private readonly razorpay: RazorpayService,
        @Inject(NestBookingService) private readonly bookingService: NestBookingService,
    ) { }

    @Cron(CronExpression.EVERY_MINUTE)
    async run(): Promise<void> {
        if (process.env.PAYMENT_RECONCILE_ENABLED === 'false') return;
        if (this.running) return;
        this.running = true;

        try {
            const pending = await this.prisma.$queryRaw<PendingBooking[]>(Prisma.sql`
        SELECT booking_id::text                  AS "bookingId",
               razorpay_order_id                 AS "orderId",
               COALESCE(total_amount, 0)::float8 AS "totalAmount"
        FROM nest_bookings
        WHERE status = false
          AND lower(trim(COALESCE(status_label, ''))) = 'pending payment'
          AND COALESCE(payment_status, false) = false
          AND COALESCE(is_pass_booking, false) = false
          AND razorpay_order_id IS NOT NULL
          AND razorpay_order_id <> ''
          AND created_at <  NOW() - (${MIN_AGE_MINUTES}::int * interval '1 minute')
          AND created_at >  NOW() - (${MAX_AGE_HOURS}::int  * interval '1 hour')
        ORDER BY created_at ASC
        LIMIT ${BATCH_SIZE}
      `);

            if (pending.length === 0) return;
            this.logger.log(`Checking ${pending.length} pending-payment booking(s)`);

            for (const b of pending) {
                try {
                    await this.processOne(b);
                } catch (err) {
                    // One bad booking must never stop the others
                    this.logger.error(
                        `Reconcile failed for booking ${b.bookingId}: ${err instanceof Error ? err.message : String(err)
                        }`,
                    );
                }
            }
        } finally {
            this.running = false;
        }
    }

    private async processOne(b: PendingBooking): Promise<void> {
        // 1. Ask Razorpay for all payments on this order
        const payments = await this.razorpay.fetchOrderPayments(b.orderId);
        const captured = payments.find((p) => p.status.toLowerCase() === 'captured');
        if (!captured) return; // not paid yet; try again next minute

        // 2. Safety checks (same as verifyPayment / webhook)
        if (captured.currency.toUpperCase() !== 'INR') {
            this.logger.warn(`Booking ${b.bookingId}: currency mismatch, skipped`);
            return;
        }
        if (captured.amountPaise !== toPaise(b.totalAmount)) {
            this.logger.warn(`Booking ${b.bookingId}: amount mismatch, skipped`);
            return;
        }

        const dup = await this.prisma.$queryRaw<{ bookingId: string }[]>(Prisma.sql`
      SELECT booking_id::text AS "bookingId"
      FROM nest_bookings
      WHERE payment_id = ${captured.id}
        AND booking_id <> ${b.bookingId}::uuid
      LIMIT 1
    `);
        if (dup.length > 0) {
            this.logger.warn(
                `Booking ${b.bookingId}: payment ${captured.id} belongs to another booking, skipped`,
            );
            return;
        }

        // 3. Reuse the existing transaction: sets status=true, status_label,
        //    payment_id, payment_status, coupon usage and assigns the expert
        const result = await this.bookingService.confirmCapturedPaymentFromJob(
            b.bookingId,
            b.orderId,
            captured.id,
        );

        this.logger.log(
            `Booking ${b.bookingId} confirmed by job -> ${result.status_label}` +
            (result.expert_id ? ` (expert ${result.expert_id})` : ' (no expert free yet)'),
        );
    }
}