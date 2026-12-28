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
    const booked: Row[] = [
        ['Selling price', d.sellingPrice],
        ['Mobility fee', d.mobilityFee],
        ['Platform fee', d.platformFee],
        ...(d.surgeFee > 0 ? ([['Surge fee', d.surgeFee]] as Row[]) : []),
        ['CGST @ 2.5%', d.cgst],
        ['SGST @ 2.5%', d.sgst],
        ...(d.igst > 0 ? ([['IGST', d.igst]] as Row[]) : []),
    ];
    const extended: Row[] =
        d.extendedAmount > 0
            ? [
                ['Extended amount', d.extendedAmount],
                ['Extended CGST @ 2.5%', d.extendedCgst],
                ['Extended SGST @ 2.5%', d.extendedSgst],
                ...(d.extendedIgst > 0 ? ([['Extended IGST', d.extendedIgst]] as Row[]) : []),
            ]
            : [];
    return { booked, extended, grand: sum([...booked, ...extended]) };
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
    let y = leftEnd + 10;
    const table = (title: string, rows: Row[]) => {
        doc.rect(36, y, 523, 26).fill('#eef0f4');
        text(title, 45, y + 9, 8, 'b');
        text('Amount', 400, y + 9, 8, 'b', '#1a2236', { width: 150, align: 'right' });
        y += 26;
        for (const [label, value, bold] of [...rows.map((r) => [...r, false]), ['Subtotal', sum(rows), true]] as [string, number, boolean][]) {
            text(label, 45, y + 7, bold ? 8 : 7.5, bold ? 'b' : 'r');
            text(money(value), 400, y + 7, bold ? 8 : 7.5, bold ? 'b' : 'r', '#1a2236', { width: 150, align: 'right' });
            y += 22;
            line(36, 559, y);
        }
        y += 12;
    };
    const { booked, extended, grand } = totals(d);
    table('Booked service (SAC 999729)', booked);
    if (extended.length) table('Service extension charges', extended);

    doc.rect(36, y, 523, 28).fill('#eef0f4');
    text('Grand total', 45, y + 9, 9.5, 'b');
    text(money(grand), 400, y + 9, 9.5, 'b', '#1a2236', { width: 150, align: 'right' });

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