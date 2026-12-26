import { z } from 'zod';

const MAX_DECIMAL_10_2_PAISE = 9999999999n; // DECIMAL(10,2) max: 99,999,999.99 INR
const MONEY_STRING_REGEX = /^\d+(?:\.\d{1,2})?$/;
const MAX_EXTENSION_MINUTES = 1440; // 24 hours sanity ceiling

/**
 * Converts a validated INR amount string (up to 2 decimals) into integer paise using BigInt math.
 */
export function parseInrToPaise(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!MONEY_STRING_REGEX.test(trimmed)) return null;
  const [wholePart, fracPart = ''] = trimmed.split('.');
  return BigInt(wholePart) * 100n + BigInt(fracPart.padEnd(2, '0'));
}

/**
 * Formats integer paise to a fixed 2-decimal INR string (e.g. "15.76").
 */
export function formatPaiseToDecimal(paise: bigint): string {
  const whole = paise / 100n;
  const frac = paise % 100n;
  return `${whole.toString()}.${frac.toString().padStart(2, '0')}`;
}

export const initiateExtendBookingSchema = z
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
    extended_amount: z.unknown(),
    extended_duration: z.unknown(),
    status: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? 'status is required'
            : 'status must be a string',
      })
      .trim()
      .refine((val) => val.toLowerCase() === 'extended_initiated', {
        message: 'status must be "extended_initiated"',
      }),
  })
  .superRefine((data, ctx) => {
    // Validate extended_amount
    const rawAmount = data.extended_amount;
    if (
      rawAmount === undefined ||
      rawAmount === null ||
      (typeof rawAmount === 'string' && rawAmount.trim() === '')
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['extended_amount'],
        message: 'extended_amount is required',
      });
    } else {
      let rawStr: string | null = null;
      if (typeof rawAmount === 'number') {
        if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['extended_amount'],
            message: 'extended_amount must be a positive finite number',
          });
        } else {
          rawStr = rawAmount.toString();
        }
      } else if (typeof rawAmount === 'string') {
        rawStr = rawAmount.trim();
        if (rawStr.startsWith('-')) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['extended_amount'],
            message: 'extended_amount must be greater than zero',
          });
          rawStr = null;
        }
      } else {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['extended_amount'],
          message: 'extended_amount must be a valid positive number',
        });
      }

      if (rawStr !== null) {
        const paise = parseInrToPaise(rawStr);
        if (paise === null || paise <= 0n) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['extended_amount'],
            message: 'extended_amount must be a positive amount with at most 2 decimal places',
          });
        } else if (paise > MAX_DECIMAL_10_2_PAISE) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['extended_amount'],
            message: 'extended_amount exceeds the maximum supported amount',
          });
        }
      }
    }

    // Validate extended_duration (minutes, positive integer)
    const rawDuration = data.extended_duration;
    if (
      rawDuration === undefined ||
      rawDuration === null ||
      (typeof rawDuration === 'string' && rawDuration.trim() === '')
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['extended_duration'],
        message: 'extended_duration is required',
      });
    } else {
      const parsed =
        typeof rawDuration === 'number'
          ? rawDuration
          : typeof rawDuration === 'string' && /^\d+$/.test(rawDuration.trim())
            ? Number(rawDuration.trim())
            : NaN;
      if (!Number.isInteger(parsed) || parsed <= 0 || parsed > MAX_EXTENSION_MINUTES) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['extended_duration'],
          message: `extended_duration must be a positive integer between 1 and ${MAX_EXTENSION_MINUTES} minutes`,
        });
      }
    }
  })
  .transform((data) => {
    const rawAmountStr =
      typeof data.extended_amount === 'number'
        ? data.extended_amount.toString()
        : String(data.extended_amount).trim();
    const amountPaise = parseInrToPaise(rawAmountStr)!;
    const durationMinutes =
      typeof data.extended_duration === 'number'
        ? data.extended_duration
        : Number(String(data.extended_duration).trim());

    return {
      booking_id: data.booking_id,
      extended_amount: formatPaiseToDecimal(amountPaise),
      extended_duration: durationMinutes,
      status: 'extended_initiated' as const,
    };
  });

export type InitiateExtendBookingDto = z.infer<typeof initiateExtendBookingSchema>;
