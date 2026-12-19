import { z } from 'zod';

const optionalText = (max: number) =>
  z.preprocess((val) => {
    if (val === null || val === undefined) return undefined;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
    return val;
  }, z.string().max(max).optional());

const nonNegativeMoney = (fieldName: string) =>
  z.coerce
    .number({ error: `${fieldName} must be a valid number` })
    .finite({ message: `${fieldName} must be a finite number` })
    .min(0, { message: `${fieldName} cannot be negative` });

const optionalNonNegativeMoney = (fieldName: string) =>
  z.preprocess(
    (val) => (val === undefined || val === null || val === '' ? undefined : val),
    nonNegativeMoney(fieldName).optional(),
  );

const optionalNonNegativeInt = (fieldName: string) =>
  z.preprocess(
    (val) => (val === undefined || val === null || val === '' ? undefined : val),
    z.coerce
      .number({ error: `${fieldName} must be a valid integer` })
      .int({ message: `${fieldName} must be an integer` })
      .min(0, { message: `${fieldName} cannot be negative` })
      .optional(),
  );

const walletDeductionSchema = z.preprocess((val) => {
  if (val === undefined || val === null || val === '') return undefined;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (lower === 'true') return true;
    if (lower === 'false') return false;
    const asNum = Number(lower);
    if (Number.isFinite(asNum)) return asNum;
  }
  return val;
}, z.union([z.boolean(), z.number().finite().min(0)]).optional());

/**
 * POST /initiate-pass-booking
 * Accepts existing nestpass_booking fields plus mrp/selling_price for validation.
 * Untrusted fields (status, expired_on, captured_amount, failed, razorpay_order_id) are tolerated and ignored.
 */
export const initiatePassBookingSchema = z.object({
  user_id: optionalText(50),
  pass_id: z.string().trim().min(1, 'pass_id is required').max(30),
  total_visits: optionalNonNegativeInt('total_visits'),
  captured_amount: z.unknown().optional(),
  duration: optionalText(50),
  wallet_usage: z.preprocess(
    (val) => (val === undefined || val === null || val === '' ? 0 : val),
    nonNegativeMoney('wallet_usage'),
  ),
  mrp: optionalNonNegativeMoney('mrp'),
  selling_price: optionalNonNegativeMoney('selling_price'),
  payment_method: optionalText(30),
  wallet_deduction: walletDeductionSchema,
  failed: z.unknown().optional(),
  wallet_deduction_failed: z.unknown().optional(),
  wallet_held: z.preprocess(
    (val) => (val === undefined || val === null || val === '' ? 0 : val),
    nonNegativeMoney('wallet_held'),
  ),
  expert_mobility_fee: optionalNonNegativeMoney('expert_mobility_fee'),
  platform_fee: optionalNonNegativeMoney('platform_fee'),
  govt_tax: optionalNonNegativeMoney('govt_tax'),
  validity_days: optionalNonNegativeInt('validity_days'),
  razorpay_order_id: z.unknown().optional(),
  // Explicitly tolerated and ignored — backend controls these
  status: z.unknown().optional(),
  expired_on: z.unknown().optional(),
});

export type InitiatePassBookingDto = z.infer<typeof initiatePassBookingSchema>;

/**
 * POST /verify-pass-booking
 */
export const verifyPassBookingSchema = z.object({
  table_id: z.string().trim().uuid('table_id must be a valid UUID'),
  razorpay_order_id: z.string().trim().min(1, 'razorpay_order_id is required').max(50),
  razorpay_payment_id: z.string().trim().min(1, 'razorpay_payment_id is required').max(100),
  razorpay_signature: z.string().trim().min(1, 'razorpay_signature is required').max(256),
  // Explicitly tolerated and ignored — backend controls these
  status: z.unknown().optional(),
  expired_on: z.unknown().optional(),
});

export type VerifyPassBookingDto = z.infer<typeof verifyPassBookingSchema>;
