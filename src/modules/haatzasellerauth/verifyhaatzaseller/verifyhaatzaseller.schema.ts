import { z } from 'zod';
import { normalizeAndValidatePhone } from '../../../common/validations/phone.validation';

/**
 * Matches the existing Generate OTP request contract (phoneNumber or phone alias, optional purpose).
 */
export const verifyHaatzaSellerOtpSchema = z
  .object({
    phoneNumber: z.string().trim().optional(),
    phone: z.string().trim().optional(),
    otp: z
      .string({
        error: (issue) =>
          issue.input === undefined ? 'otp is required' : 'otp must be a string',
      })
      .trim()
      .regex(/^\d{6}$/, { message: 'OTP must be exactly 6 numeric digits' }),
    purpose: z.string().trim().min(1).max(50).optional().default('login'),
  })
  .refine((data) => Boolean(data.phoneNumber || data.phone), {
    path: ['phoneNumber'],
    message: 'phoneNumber is required',
  })
  .transform((data, ctx) => {
    const raw = data.phoneNumber || data.phone || '';
    const cleaned = normalizeAndValidatePhone(raw);
    if (!cleaned) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['phoneNumber'],
        message: 'Invalid phone number. Must be a valid 10-digit Indian phone number starting with 6-9.',
      });
      return z.NEVER;
    }
    return {
      phoneNumber: cleaned,
      otp: data.otp,
      purpose: data.purpose || 'login',
    };
  });

export type VerifyHaatzaSellerOtpDto = z.infer<typeof verifyHaatzaSellerOtpSchema>;
