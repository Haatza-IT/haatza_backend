import PDFDocument = require('pdfkit');
import * as QRCode from 'qrcode';
import { join } from 'path';

export interface InvoiceData {
    invoiceId: string;
    date: string;
    customerName: string;
    serviceAddress: string;
    professionalName: string;
    professionalAddress: string;
    sellingPrice: number;
    mobilityFee: number;
    platformFee: number;
    surgeFee: number;
    cgst: number;
    sgst: number;
    igst: number;
    extendedAmount: number;
    extendedCgst: number;
    extendedSgst: number;
    extendedIgst: number;
}

type Row = [string, number];

const asset = (file: string) => join(process.cwd(), 'assets', file);
const money = (n: number) => `₹${n.toFixed(2)}`;
const sum = (rows: Row[]) => Math.round(rows.reduce((t, r) => t + r[1], 0) * 100) / 100;

export function totals(d: InvoiceData) {
    const extended = d.extendedAmount > 0;
    const add = (a: number, b: number) => Math.round((a + (extended ? b : 0)) * 100) / 100;
    const igst = add(d.igst, d.extendedIgst);

    const rows: Row[] = [
        ['Househelp service charge', d.sellingPrice],
        ...(extended ? ([['Extended amount', d.extendedAmount]] as Row[]) : []),
        ['Mobility fee', d.mobilityFee],
        ['Platform fee', d.platformFee],
        ...(d.surgeFee > 0 ? ([['Surge fee', d.surgeFee]] as Row[]) : []),
    ];
    const taxes: Row[] = [
        ['CGST', add(d.cgst, d.extendedCgst)],
        ['SGST', add(d.sgst, d.extendedSgst)],
        ...(igst > 0 ? ([['IGST', igst]] as Row[]) : []),
    ];
    return { rows, taxes, subtotal: sum(rows), grand: sum([...rows, ...taxes]) };
}

export async function buildInvoicePdf(d: InvoiceData, publicUrl: string): Promise<Buffer> {
    const qr = await QRCode.toBuffer(publicUrl, { width: 600, margin: 0 });
    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    const chunks: Buffer[] = [];
    const done = new Promise<Buffer>((resolve, reject) => {
        doc.on('data', (c: Buffer) => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
    });

    doc.registerFont('r', asset('fonts/DejaVuSans.ttf'));
    doc.registerFont('b', asset('fonts/DejaVuSans-Bold.ttf'));

    const text = (s: string, x: number, y: number, size = 8, font = 'r', color = '#1a2236', opts: PDFKit.Mixins.TextOptions = {}) =>
        doc.font(font).fontSize(size).fillColor(color).text(s, x, y, opts);
    const line = (x1: number, x2: number, y: number) =>
        doc.moveTo(x1, y).lineTo(x2, y).lineWidth(0.5).strokeColor('#e3e6ec').stroke();
    const amount = { width: 150, align: 'right' as const };

    // Header
    doc.roundedRect(36, -10, 90, 64, 10).fill('#0050ff');
    doc.image(asset('haatza-logo.png'), 46, 18, { width: 70 });
    doc.rect(391, 36, 168, 22).lineWidth(0.5).strokeColor('#c9ced8').stroke();
    text('Tax invoice', 391, 42, 9, 'b', '#1a2236', { width: 158, align: 'right' });

    // Parties
    const block = (title: string, x: number, fields: [string, string][]) => {
        text(title, x, 116, 12, 'b');
        let y = 142;
        for (const [label, value] of fields) {
            text(label, x, y, 7, 'r', '#6b7280');
            text(value || '-', x, y + 11, 8.5, 'r', '#1a2236', { width: 250 });
            y = doc.y + 4;
            line(x, x + 250, y);
            y += 6;
        }
        return y;
    };
    const leftEnd = block('To (recipient)', 36, [
        ['Name', d.customerName],
        ['Invoice no.', d.invoiceId],
        ['Date', d.date],
        ['Service address', d.serviceAddress],
        ['Place of supply', 'Karnataka (29)'],
    ]);
    block('From (service provider)', 309, [
        ['Name', 'Haatza India Private Limited'],
        ['Address', '#126, RNS Plaza, KIADB Layout, 1st Main, near Tech Mahindra Gate 1, Electronic City Phase 2, Doddanagamangala Road, Bengaluru, Karnataka 560100'],
        ['GSTIN', '29AAICH1028G1ZP'],
    ]);

    // Charges
    const { rows, taxes, subtotal, grand } = totals(d);
    let y = leftEnd + 10;

    doc.rect(36, y, 523, 26).fill('#eef0f4');
    text('Househelp service (SAC 999729)', 45, y + 9, 8, 'b');
    text('Amount', 400, y + 9, 8, 'b', '#1a2236', amount);
    y += 26;
    for (const [label, value] of rows) {
        text(label, 45, y + 7, 7.5);
        text(money(value), 400, y + 7, 7.5, 'r', '#1a2236', amount);
        y += 22;
        line(36, 559, y);
    }

    // Subtotal
    doc.rect(36, y, 523, 28).fill('#eef0f4');
    text('Subtotal', 45, y + 9, 9.5, 'b');
    text(money(subtotal), 400, y + 9, 9.5, 'b', '#1a2236', amount);
    y += 28;

    // Taxes
    for (const [label, value] of taxes) {
        text(label, 380, y + 7, 7.5);
        text(money(value), 400, y + 7, 7.5, 'r', '#1a2236', amount);
        y += 22;
    }

    // Grand total
    y += 12;
    doc.rect(36, y, 523, 28).fill('#eef0f4');
    text('Grand total', 45, y + 9, 9.5, 'b');
    text(money(grand), 400, y + 9, 9.5, 'b', '#1a2236', amount);

    // Footer
    doc.image(qr, 44, 735, { width: 45 });
    text('Scan to verify', 36, 792, 7, 'r', '#6b7280');
    text('For Haatza India Private Limited', 340, 735, 8, 'b', '#1a2236', { width: 219, align: 'right' });
    doc.image(asset('signature.png'), 429, 746, { fit: [130, 37], align: 'right', valign: 'bottom' });
    line(376, 559, 785);
    text('Authorised signatory', 376, 792, 7, 'r', '#6b7280', { width: 183, align: 'right' });
    text(
        'Issued by Haatza India Private Limited (GSTIN 29AAICH1028G1ZP) as the e-commerce operator under Section 9(5) of the CGST Act, 2017, on behalf of the service professional.',
        36, 810, 6.5, 'r', '#6b7280', { width: 523 },
    );

    doc.end();
    return done;
}