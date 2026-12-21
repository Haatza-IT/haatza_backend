import { z } from 'zod';
import { emailSchema } from '../../../common/validations/email.validation';

export const sellerLoginEmailSchema = z.object({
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

export type SellerLoginEmailDto = z.infer<typeof sellerLoginEmailSchema>;
