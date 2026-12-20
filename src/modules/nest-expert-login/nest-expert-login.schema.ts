import { z } from 'zod';
import { emailSchema } from '../../common/validations/email.validation';
import { phoneSchema } from '../../common/validations/phone.validation';

const emptyToUndefined = (value: unknown): unknown =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

export const expertLoginEmailSchema = z.object({
  email: emailSchema,
  password: z
    .string({
      error: (issue) =>
        issue.input === undefined
          ? 'Password is required'
          : 'Password must be a string',
    })
    .min(1, 'Password is required')
    .max(128, 'Password is too long')
    .refine((val) => val.trim().length > 0, {
      message: 'Password must not be empty',
    }),
  fcm_token: z.preprocess(
    (value) => {
      if (value === null || value === undefined) return undefined;
      if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : undefined;
      }
      return value;
    },
    z.string({ error: 'fcm_token must be a string' }).max(4096, 'fcm_token is too long').optional(),
  ),
});

export type ExpertLoginEmailDto = z.infer<typeof expertLoginEmailSchema>;

export const checkExpertStatusQuerySchema = z
  .object({
    email: z.preprocess(emptyToUndefined, emailSchema.optional()),
    phone_number: z.preprocess(emptyToUndefined, phoneSchema.optional()),
  })
  .superRefine((data, ctx) => {
    const hasEmail = data.email !== undefined;
    const hasPhone = data.phone_number !== undefined;

    if (!hasEmail && !hasPhone) {
      ctx.addIssue({
        code: 'custom',
        path: ['query'],
        message: 'Either email or phone_number is required',
      });
    } else if (hasEmail && hasPhone) {
      ctx.addIssue({
        code: 'custom',
        path: ['query'],
        message: 'Provide either email or phone_number, not both',
      });
    }
  });

export type CheckExpertStatusQueryDto = z.infer<typeof checkExpertStatusQuerySchema>;

// user_id and expert_id are no longer accepted from the client.
// They are looked up from user_masters using phone_number.
export const expertVerifyOtpSchema = z.object({
  phone_number: phoneSchema,
  otp: z
    .string({
      error: (issue) =>
        issue.input === undefined ? 'otp is required' : 'otp must be a string',
    })
    .trim()
    .regex(/^\d{6}$/, { message: 'OTP must be exactly 6 numeric digits' }),
  purpose: z.string().trim().min(1).max(50).optional().default('login'),
});

export type ExpertVerifyOtpDto = z.infer<typeof expertVerifyOtpSchema>;