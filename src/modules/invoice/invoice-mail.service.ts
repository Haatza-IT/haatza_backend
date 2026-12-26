import { Injectable } from '@nestjs/common';
import * as nodemailer from 'nodemailer';

@Injectable()
export class InvoiceMailService {
    async send(to: string, invoiceId: string, bookingId: string, url: string, pdf: Buffer, updated: boolean): Promise<void> {
        const transport = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port: Number(process.env.SMTP_PORT ?? 465),
            secure: process.env.SMTP_SECURE !== 'false',
            auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
        });
        const title = updated ? 'Updated invoice' : 'Your invoice';
        await transport.sendMail({
            from: process.env.MAIL_FROM,
            to,
            subject: `${title} ${invoiceId} - Haatza`,
            text: `${title} for booking ${bookingId}.\nInvoice no: ${invoiceId}\nView: ${url}`,
            attachments: [{ filename: `${invoiceId}.pdf`, content: pdf, contentType: 'application/pdf' }],
        });
    }
}