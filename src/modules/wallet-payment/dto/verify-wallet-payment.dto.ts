import { z } from 'zod';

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

export const verifyWalletPaymentSchema = z.object({
  user_id: requiredTrimmedString('user_id', 150),
  wallet_id: requiredTrimmedString('wallet_id', 30),
  transaction_id: z
    .string({
      error: (issue) =>
        issue.input === undefined
          ? 'transaction_id is required'
          : 'transaction_id must be a string',
    })
    .trim()
    .uuid('transaction_id must be a valid UUID'),
  razorpay_order_id: requiredTrimmedString('razorpay_order_id', 100),
  razorpay_payment_id: requiredTrimmedString('razorpay_payment_id', 30),
  razorpay_signature: requiredTrimmedString('razorpay_signature', 256),
  updated_by: requiredTrimmedString('updated_by', 50),
});

export type VerifyWalletPaymentDto = z.infer<typeof verifyWalletPaymentSchema>;
