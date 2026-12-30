import { Injectable } from '@nestjs/common';
import * as nodemailer from 'nodemailer';

export interface InvoiceMail {
    to: string;
    customerName: string;
    invoiceId: string;
    invoiceDate: string;
    serviceName: string;
    bookingId: string;
    total: number;
    url: string;
    pdf: Buffer;
    updated: boolean;
}

const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const money = (n: number) =>
    n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const FONT = 'Arial, Helvetica, sans-serif';

const row = (label: string, value: string) => `
<tr>
  <td valign="top" style="padding:9px 12px 9px 0;font:14px/18px ${FONT};color:#5b6478;white-space:nowrap;">${label}</td>
  <td valign="top" align="right" style="padding:9px 0;font:14px/18px ${FONT};color:#172033;word-break:break-word;">${esc(value)}</td>
</tr>`;

function buildHtml(m: InvoiceMail, supportEmail?: string): string {
    const intro = m.updated
        ? 'Your booking was updated. Your revised tax invoice is attached.'
        : 'Thank you for booking with Haatza. Your tax invoice is attached.';

    const support = supportEmail
        ? `Questions about this invoice? Write to <a href="mailto:${esc(supportEmail)}" style="color:#1f4fe1;">${esc(supportEmail)}</a>.<br>`
        : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
</head>
<body style="margin:0;padding:0;background:#eef1f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f8;">
<tr><td align="center" style="padding:20px 12px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;">
    <tr><td style="background:#1f4fe1;padding:20px 28px;font:bold 22px/25px ${FONT};color:#ffffff;">Haatza</td></tr>
    <tr><td style="padding:28px 28px 28px;">
      <p style="margin:0 0 18px;font:15px/24px ${FONT};color:#172033;">Hi ${esc(m.customerName)},<br>${intro}</p>
      <div style="font:14px/18px ${FONT};color:#5b6478;">Invoice total</div>
      <div style="margin:3px 0 15px;font:bold 34px/38px ${FONT};color:#172033;">&#8377;${money(m.total)}</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e2e3e9;">
        <tr><td colspan="2" height="0"></td></tr>
        ${row('Invoice no.', m.invoiceId)}
        ${row('Date', m.invoiceDate)}
        ${row('Service', m.serviceName)}
        ${row('Booking reference', m.bookingId)}
      </table>
      <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:21px;">
        <tr><td style="background:#1f4fe1;border-radius:6px;">
          <a href="${esc(m.url)}" target="_blank" style="display:inline-block;padding:12px 24px;font:bold 15px/19px ${FONT};color:#ffffff;text-decoration:none;">View invoice</a>
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="border-top:1px solid #e2e3e9;padding:19px 28px 18px;font:12px/19px ${FONT};color:#5b6478;">
      ${support}Haatza India Private Limited, Bengaluru
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;
}

@Injectable()
export class InvoiceMailService {
    async send(m: InvoiceMail): Promise<void> {
        const transport = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port: Number(process.env.SMTP_PORT ?? 465),
            secure: process.env.SMTP_SECURE !== 'false',
            auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
        });
        const title = m.updated ? 'Updated invoice' : 'Your invoice';
        const supportEmail = process.env.SUPPORT_EMAIL;

        await transport.sendMail({
            from: process.env.MAIL_FROM,
            to: m.to,
            subject: `${title} ${m.invoiceId} - Haatza`,
            html: buildHtml(m, supportEmail),
            // Plain-text fallback for clients that do not show HTML.
            text: `Hi ${m.customerName},\n\n${title} for booking ${m.bookingId}.\nInvoice no: ${m.invoiceId}\nDate: ${m.invoiceDate}\nTotal: ₹${money(m.total)}\nView: ${m.url}`,
            attachments: [{ filename: `${m.invoiceId}.pdf`, content: m.pdf, contentType: 'application/pdf' }],
        });
    }
}