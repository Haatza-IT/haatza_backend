import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../database/prisma.service';
import { buildInvoicePdf, InvoiceData, totals } from './invoice-pdf.builder';
import { InvoiceMailService } from './invoice-mail.service';
import { InvoiceStorageService } from './invoice-storage.service';

const MAX_ATTEMPTS = 5;

@Injectable()
export class InvoiceService {
    private readonly logger = new Logger(InvoiceService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly storage: InvoiceStorageService,
        private readonly mail: InvoiceMailService,
    ) { }

    /** Call after a booking is completed. Safe to call many times. Never throws. */
    async enqueueForBooking(bookingId: string): Promise<void> {
        try {
            const [eligibility] = await this.prisma.$queryRaw<{
                is_pass_booking: boolean | null;
                coupon_code: string | null;
            }[]>`
        SELECT is_pass_booking, coupon_code
        FROM nest_bookings
        WHERE booking_id = ${bookingId}::uuid
        LIMIT 1`;
            if (!eligibility) return;
            if (eligibility.is_pass_booking === true || Boolean(eligibility.coupon_code?.trim())) {
                this.logger.log(`Skipping invoice for ${bookingId}: pass or coupon booking`);
                return;
            }

            await this.prisma.$executeRaw`
        INSERT INTO invoice_delivery_jobs (booking_id, created_by, updated_by)
        VALUES (${bookingId}::uuid, 'SYSTEM', 'SYSTEM')
        ON CONFLICT (booking_id) DO NOTHING`;
            await this.process(bookingId);
        } catch (e) {
            this.logger.error(`Invoice enqueue failed for ${bookingId}: ${(e as Error).message}`);
        }
    }

    /** Call after an extension is saved. Same invoice ID and URL, new PDF. */
    async refreshInvoiceAfterExtension(bookingId: string): Promise<void> {
        await this.prisma.$executeRaw`
      UPDATE invoice_delivery_jobs
      SET pdf_version = pdf_version + 1, status = 'PENDING', attempt_count = 0,
          sent_at = NULL, updated_by = 'SYSTEM', updated_at = NOW()
      WHERE booking_id = ${bookingId}::uuid`;
        await this.process(bookingId);
    }

    @Cron('0 */5 * * * *')
    async retry(): Promise<void> {
        const jobs = await this.prisma.$queryRaw<{ booking_id: string }[]>`
      SELECT booking_id::text FROM invoice_delivery_jobs
      WHERE status <> 'SENT' AND attempt_count < ${MAX_ATTEMPTS} AND next_attempt_at <= NOW()
      ORDER BY next_attempt_at LIMIT 20`;
        for (const job of jobs) await this.process(job.booking_id);
    }

    private async process(bookingId: string): Promise<void> {
        // Claim the job for 10 minutes so two runs cannot send the same email.
        const [job] = await this.prisma.$queryRaw<any[]>`
      UPDATE invoice_delivery_jobs
      SET attempt_count = attempt_count + 1, next_attempt_at = NOW() + INTERVAL '10 minutes', updated_at = NOW()
      WHERE booking_id = ${bookingId}::uuid AND status <> 'SENT'
        AND attempt_count < ${MAX_ATTEMPTS} AND next_attempt_at <= NOW()
      RETURNING *`;
        if (!job) return;

        try {
            const { data, email, invoiceDate } = await this.loadBooking(bookingId);
            const { invoiceId, key } = await this.reserve(bookingId, invoiceDate);
            const url = this.storage.publicUrl(key);
            const invoice: InvoiceData = { ...data, invoiceId };
            const pdf = await buildInvoicePdf(invoice, url);
            await this.storage.upload(key, pdf);

            // Saved only after the upload has succeeded.
            await this.prisma.$executeRaw`
        UPDATE nest_bookings SET invoice_id = ${invoiceId}, invoice_url = ${url}, updated_at = NOW()
        WHERE booking_id = ${bookingId}::uuid`;
            await this.prisma.$executeRaw`
        UPDATE invoice_delivery_jobs SET status = 'PDF_READY', email_to = ${email}, updated_at = NOW()
        WHERE booking_id = ${bookingId}::uuid AND pdf_version = ${job.pdf_version}`;

            if (!email) throw new Error('No email address for this customer');
            const total = totals(invoice).grand;
            await this.mail.send({
                to: email,
                customerName: invoice.customerName,
                invoiceId,
                invoiceDate: invoice.date,
                serviceName: 'Househelp service',
                bookingId,
                total,
                url,
                pdf,
                updated: job.pdf_version > 1,
            });
            this.logger.log(`Invoice ${invoiceId} sent, total ${total}`);

            // If an extension arrived meanwhile, the version differs and the job runs again.
            await this.prisma.$executeRaw`
        UPDATE invoice_delivery_jobs
        SET status = CASE WHEN pdf_version = ${job.pdf_version} THEN 'SENT' ELSE 'PENDING' END,
            sent_at = NOW(), next_attempt_at = NOW(), last_error = NULL, updated_at = NOW()
        WHERE booking_id = ${bookingId}::uuid`;
        } catch (e) {
            const message = (e as Error).message;
            this.logger.error(`Invoice failed for ${bookingId}: ${message}`);
            await this.prisma.$executeRaw`
        UPDATE invoice_delivery_jobs
        SET status = 'FAILED', last_error = ${message},
            next_attempt_at = NOW() + (attempt_count * INTERVAL '5 minutes'), updated_at = NOW()
        WHERE booking_id = ${bookingId}::uuid`;
        }
    }

    /** Gives the booking one invoice ID and one file path, and keeps them for ever. */
    private async reserve(bookingId: string, date: string): Promise<{ invoiceId: string; key: string }> {
        const [dd, mm, yyyy] = date.split('-');
        const prefix = `HNIN${dd}${mm}${yyyy}`;

        return this.prisma.$transaction(async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${prefix}))`;
            const [job] = await tx.$queryRaw<any[]>`
        SELECT invoice_id, storage_key FROM invoice_delivery_jobs WHERE booking_id = ${bookingId}::uuid`;
            if (job.invoice_id) return { invoiceId: job.invoice_id, key: job.storage_key };

            const [last] = await tx.$queryRaw<{ max: string | null }[]>`
        SELECT MAX(invoice_id) AS max FROM invoice_delivery_jobs WHERE invoice_id LIKE ${prefix + '%'}`;
            const next = Number(last?.max?.slice(prefix.length) ?? 0) + 1;
            const invoiceId = `${prefix}${String(next).padStart(4, '0')}`;
            const key = `invoices/${yyyy}/${mm}/${date}_${invoiceId}_${randomBytes(12).toString('hex')}.pdf`;

            await tx.$executeRaw`
        UPDATE invoice_delivery_jobs SET invoice_id = ${invoiceId}, storage_key = ${key}, updated_at = NOW()
        WHERE booking_id = ${bookingId}::uuid`;
            return { invoiceId, key };
        });
    }

    private async loadBooking(bookingId: string) {
        const [b] = await this.prisma.$queryRaw<any[]>`
      SELECT b.user_name, b.user_address, b."flat_no/floor_no" AS flat, b."building/tower_name" AS tower,
             COALESCE(NULLIF(b.user_email_id, ''), u.email) AS email,
             COALESCE(
               (SELECT e.name FROM user_masters e WHERE e.expert_id = b.expert_id LIMIT 1),
               b.expert_name
             ) AS professional,
             TO_CHAR(COALESCE(b.completed_time, NOW()) AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY') AS invoice_date,
             b.selling_price, b.expert_mobility_fee, b.platform_fee, b.surge_fee, b.cgst, b.sgst, b.igst,
             b.extended_amount, b.extended_cgst, b.extended_sgst, b.extended_igst
      FROM nest_bookings b
      LEFT JOIN user_masters u ON u."userId" = b.user_id
      WHERE b.booking_id = ${bookingId}::uuid
        AND b.status_label ILIKE 'completed'
        AND COALESCE(b.is_pass_booking, false) = false
        AND NULLIF(trim(COALESCE(b.coupon_code, '')), '') IS NULL`;
        if (!b) throw new Error('Completed booking not found');

        const n = (v: unknown) => Number(v ?? 0);
        return {
            email: (b.email as string | null) ?? null,
            invoiceDate: b.invoice_date as string,
            data: {
                date: b.invoice_date as string,
                customerName: b.user_name as string,
                serviceAddress: [b.flat, b.tower, b.user_address].filter(Boolean).join(', '),
                professionalName: (b.professional as string) ?? '-',
                professionalAddress: 'Bengaluru, Karnataka',
                sellingPrice: n(b.selling_price),
                mobilityFee: n(b.expert_mobility_fee),
                platformFee: n(b.platform_fee),
                surgeFee: n(b.surge_fee),
                cgst: n(b.cgst),
                sgst: n(b.sgst),
                igst: n(b.igst),
                extendedAmount: n(b.extended_amount),
                extendedCgst: n(b.extended_cgst),
                extendedSgst: n(b.extended_sgst),
                extendedIgst: n(b.extended_igst),
            },
        };
    }
}