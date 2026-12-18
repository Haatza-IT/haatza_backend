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
