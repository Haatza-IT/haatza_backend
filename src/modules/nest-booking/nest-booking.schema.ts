import { z } from 'zod';

const isRealDate = (value: string): boolean => {
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};

const optionalText = (max: number) =>
  z.preprocess((val) => {
    if (val === null || val === undefined) return undefined;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
    return val;
  }, z.string().max(max).optional());

const coerceBoolean = (defaultVal: boolean) =>
  z.preprocess((val) => {
    if (val === undefined || val === null || val === '') return defaultVal;
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') {
      const lower = val.trim().toLowerCase();
      if (lower === 'true') return true;
      if (lower === 'false') return false;
    }
    return val;
  }, z.boolean());

const nonNegativeMoney = (fieldName: string) =>
  z.coerce
    .number({ error: `${fieldName} must be a valid number` })
    .finite({ message: `${fieldName} must be a finite number` })
    .min(0, { message: `${fieldName} cannot be negative` });

/**
 * GET /nest-booking/availability
 *
 *  - user_id + society_id only          -> dates + durations
 *  - + date + duration                  -> dates + durations + time slots
 */
export const nestAvailabilityQuerySchema = z.object({
  user_id: z.string().trim().min(1, 'user_id is required'),
  society_id: z
    .string()
    .trim()
    .regex(/^\d+$/, 'society_id must be a number'),
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD')
    .refine(isRealDate, 'date is not a valid calendar date')
    .optional(),
  duration: z.coerce.number().int().positive().optional(),
});

export type NestAvailabilityQuery = z.infer<typeof nestAvailabilityQuerySchema>;

/**
 * POST /initiatebooking
 */
export const initiateBookingSchema = z.object({
  user_name: z.string().trim().min(1, 'user_name is required').max(150),
  user_id: optionalText(100),
  user_email_id: z.preprocess((val) => {
    if (val === null || val === undefined) return undefined;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
    return val;
  }, z.string().email('user_email_id must be a valid email').max(150).optional()),
  user_phone_number: z.string().trim().min(1, 'user_phone_number is required').max(15),
  booking_type: z.string().trim().min(1, 'booking_type is required').max(30),
  society_id: z.coerce
    .number({ error: 'society_id must be a valid integer' })
    .int('society_id must be an integer')
    .positive('society_id must be positive'),
  mrp: nonNegativeMoney('mrp'),
  selling_price: nonNegativeMoney('selling_price'),
  expert_mobility_fee: nonNegativeMoney('expert_mobility_fee'),
  platform_fee: nonNegativeMoney('platform_fee'),
  user_address: z.string().trim().min(1, 'user_address is required'),
  user_address_id: z.string().trim().uuid('user_address_id must be a valid UUID'),
  locality: optionalText(100),
  'flat_no/floor_no': optionalText(100),
  'building/tower_name': optionalText(150),
  payment_method: optionalText(30),
  total_amount: nonNegativeMoney('total_amount'),
  duration: z.coerce
    .number({ error: 'duration must be a valid integer in minutes' })
    .int('duration must be an integer in minutes')
    .positive('duration must be greater than 0'),
  is_pass_booking: coerceBoolean(false),
  pass_id: optionalText(30),
  nest_pass_booking_id: optionalText(30),
  booking_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'booking_date must be YYYY-MM-DD')
    .refine(isRealDate, 'booking_date is not a valid calendar date'),
  booking_time: z
    .string()
    .trim()
    .regex(
      /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/,
      'booking_time must be a valid 24h time (HH:mm or HH:mm:ss)',
    ),
  coupon_code: optionalText(50),
  is_wallet_used: coerceBoolean(false),
  wallet_usage: z.preprocess(
    (val) => (val === undefined || val === null || val === '' ? 0 : val),
    nonNegativeMoney('wallet_usage'),
  ),
  cgst: nonNegativeMoney('cgst'),
  sgst: nonNegativeMoney('sgst'),
  expert_id: optionalText(30),
  expert_name: optionalText(150),
  is_expert_booking: coerceBoolean(false),
  expert_photo: optionalText(500),
  // Explicitly tolerated in body and ignored by business logic
  payment_id: z.unknown().optional(),
  payment_status: z.unknown().optional(),
});

export type InitiateBookingDto = z.infer<typeof initiateBookingSchema>;

/**
 * POST /verifypayment
 */
export const verifyPaymentSchema = z.object({
  booking_id: z.string().trim().uuid('booking_id must be a valid UUID'),
  razorpay_order_id: z.string().trim().min(1, 'razorpay_order_id is required').max(100),
  razorpay_payment_id: z.string().trim().min(1, 'razorpay_payment_id is required').max(100),
  razorpay_signature: z.string().trim().min(1, 'razorpay_signature is required').max(256),
});

export type VerifyPaymentDto = z.infer<typeof verifyPaymentSchema>;
