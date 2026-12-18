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

export const expertVerifyOtpSchema = z.object({
  phone_number: phoneSchema,
  user_id: z
    .string({
      error: (issue) =>
        issue.input === undefined
          ? 'user_id is required'
          : 'user_id must be a string',
    })
    .trim()
    .min(1, 'user_id is required')
    .max(100, 'user_id is too long'),
  expert_id: z
    .string({
      error: (issue) =>
        issue.input === undefined
          ? 'expert_id is required'
          : 'expert_id must be a string',
    })
    .trim()
    .min(1, 'expert_id is required')
    .max(50, 'expert_id is too long'),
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
