import { z } from 'zod';

const MAX_WALLET_DECIMAL_PAISE = 999999999999n; // DECIMAL(12, 2) max: 9,999,999,999.99
const MONEY_STRING_REGEX = /^\d+(?:\.\d{1,2})?$/;

/**
 * Converts a validated INR amount string (up to 2 decimal places) to exact integer paise using BigInt math.
 * Zero floating-point arithmetic.
 */
export function parseAmountToPaise(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!MONEY_STRING_REGEX.test(trimmed)) return null;
  const [whole, frac = ''] = trimmed.split('.');
  return BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'));
}

/**
 * Converts exact integer paise (BigInt) to fixed 2-decimal string (e.g. "1500.00").
 */
export function paiseToDecimalString(paise: bigint): string {
  const whole = paise / 100n;
  const frac = paise % 100n;
  return `${whole.toString()}.${frac.toString().padStart(2, '0')}`;
}

/**
 * Converts exact integer paise (BigInt) to a JSON-safe number (within MAX_SAFE_INTEGER for DECIMAL(12,2)).
 */
export function paiseToNumber(paise: bigint): number {
  return Number(paise) / 100;
}

const requiredTrimmedString = (field: string, maxLen: number) =>
  z
    .string({
      error: (issue) =>
        issue.input === undefined
          ? `${field} is required`
          : `${field} must be a string`,
    })
    .trim()
    .min(1, `${field} is required`)
    .max(maxLen, `${field} must be at most ${maxLen} characters`);

export const initiateWalletPaymentSchema = z
  .object({
    user_id: requiredTrimmedString('user_id', 150),
    wallet_id: requiredTrimmedString('wallet_id', 30),
    type: z
      .string({
        error: (issue) =>
          issue.input === undefined ? 'type is required' : 'type must be a string',
      })
      .trim()
      .transform((v) => v.toLowerCase())
      .refine((v) => v === 'credit' || v === 'debit', {
        message: "type must be either 'credit' or 'debit'",
      }),
    amount: z.unknown(),
    currency: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? 'currency is required'
            : 'currency must be a string',
      })
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => /^[A-Z]{3}$/.test(v), {
        message: 'currency must be a valid 3-letter ISO currency code',
      }),
    purpose: requiredTrimmedString('purpose', 100),
    initiated_by: requiredTrimmedString('initiated_by', 50),
    created_by: requiredTrimmedString('created_by', 50),
    updated_by: requiredTrimmedString('updated_by', 50),
  })
  .superRefine((data, ctx) => {
    const raw = data.amount;
    if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['amount'],
        message: 'amount is required',
      });
      return;
    }

    let rawStr: string;
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['amount'],
          message: 'amount must be a valid finite number',
        });
        return;
      }
      if (raw <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['amount'],
          message: 'amount must be greater than zero',
        });
        return;
      }
      rawStr = raw.toString();
    } else if (typeof raw === 'string') {
      rawStr = raw.trim();
      if (rawStr.startsWith('-')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['amount'],
          message: 'amount must be greater than zero',
        });
        return;
      }
    } else {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['amount'],
        message: 'amount must be a valid positive number',
      });
      return;
    }

    if (!MONEY_STRING_REGEX.test(rawStr)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['amount'],
        message: 'amount must be a valid positive value with at most 2 decimal places',
      });
      return;
    }

    const paise = parseAmountToPaise(rawStr);
    if (paise === null || paise <= 0n) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['amount'],
        message: 'amount must be greater than zero',
      });
      return;
    }

    if (paise > MAX_WALLET_DECIMAL_PAISE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['amount'],
        message: 'amount exceeds the maximum supported value',
      });
    }
  })
  .transform((data) => {
    const rawStr = typeof data.amount === 'number' ? data.amount.toString() : String(data.amount).trim();
    const paise = parseAmountToPaise(rawStr)!;
    return {
      user_id: data.user_id,
      wallet_id: data.wallet_id,
      type: data.type as 'credit' | 'debit',
      amount: paiseToDecimalString(paise),
      currency: data.currency,
      purpose: data.purpose,
      initiated_by: data.initiated_by,
      created_by: data.created_by,
      updated_by: data.updated_by,
    };
  });

export type InitiateWalletPaymentDto = z.infer<typeof initiateWalletPaymentSchema>;
