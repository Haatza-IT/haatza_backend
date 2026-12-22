import { z } from 'zod';

const MAX_TIPS_DECIMAL_PAISE = 9999999999n; // DECIMAL(10, 2) max: 99,999,999.99 INR
const MONEY_STRING_REGEX = /^\d+(?:\.\d{1,2})?$/;

/**
 * Converts a validated INR amount string (up to 2 decimals) into integer paise using BigInt math.
 * Avoids floating-point bugs such as 19.99 * 100 = 1998.9999999999998.
 */
export function parseInrStringToPaise(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!MONEY_STRING_REGEX.test(trimmed)) return null;
  const [wholePart, fracPart = ''] = trimmed.split('.');
  const fracPadded = fracPart.padEnd(2, '0');
  return BigInt(wholePart) * 100n + BigInt(fracPadded);
}

/**
 * Converts exact integer paise (BigInt or number) to a fixed 2-decimal INR string (e.g. "100.50").
 */
export function formatPaiseToDecimalString(paise: bigint): string {
  const whole = paise / 100n;
  const frac = paise % 100n;
  return `${whole.toString()}.${frac.toString().padStart(2, '0')}`;
}

export const tipsInitiateBookingSchema = z
  .object({
    booking_id: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? 'booking_id is required'
            : 'booking_id must be a string',
      })
      .trim()
      .uuid('booking_id must be a valid UUID'),
    tips: z.unknown(),
  })
  .superRefine((data, ctx) => {
    const raw = data.tips;
    if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tips'],
        message: 'tips amount is required',
      });
      return;
    }

    let rawStr: string;
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['tips'],
          message: 'tips must be a valid finite number',
        });
        return;
      }
      if (raw <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['tips'],
          message: 'tips must be greater than zero',
        });
        return;
      }
      rawStr = raw.toString();
    } else if (typeof raw === 'string') {
      rawStr = raw.trim();
      if (rawStr.startsWith('-')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['tips'],
          message: 'tips must be greater than zero',
        });
        return;
      }
    } else {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tips'],
        message: 'tips must be a valid positive number',
      });
      return;
    }

    if (!MONEY_STRING_REGEX.test(rawStr)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tips'],
        message: 'tips must be a valid positive amount with at most 2 decimal places',
      });
      return;
    }

    const paise = parseInrStringToPaise(rawStr);
    if (paise === null || paise <= 0n) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tips'],
        message: 'tips must be greater than zero',
      });
      return;
    }

    if (paise > MAX_TIPS_DECIMAL_PAISE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tips'],
        message: 'tips exceeds the maximum supported amount',
      });
    }
  })
  .transform((data) => {
    const rawStr = typeof data.tips === 'number' ? data.tips.toString() : String(data.tips).trim();
    const paise = parseInrStringToPaise(rawStr)!;
    return {
      booking_id: data.booking_id,
      tips: formatPaiseToDecimalString(paise),
    };
  });

export type TipsInitiateBookingDto = z.infer<typeof tipsInitiateBookingSchema>;
