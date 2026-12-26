import { z } from 'zod';

export const verifyExtendBookingPaymentSchema = z.object({
  booking_id: z
    .string({
      error: (issue) =>
        issue.input === undefined
          ? 'booking_id is required'
          : 'booking_id must be a string',
    })
    .trim()
    .uuid('booking_id must be a valid UUID'),
  razorpay_order_id: z
    .string({
      error: (issue) =>
        issue.input === undefined
          ? 'razorpay_order_id is required'
          : 'razorpay_order_id must be a string',
    })
    .trim()
    .min(1, 'razorpay_order_id is required')
    .max(50, 'razorpay_order_id is too long'),
  razorpay_payment_id: z
    .string({
      error: (issue) =>
        issue.input === undefined
          ? 'razorpay_payment_id is required'
          : 'razorpay_payment_id must be a string',
    })
    .trim()
    .min(1, 'razorpay_payment_id is required')
    .max(50, 'razorpay_payment_id is too long'),
  razorpay_signature: z
    .string({
      error: (issue) =>
        issue.input === undefined
          ? 'razorpay_signature is required'
          : 'razorpay_signature must be a string',
    })
    .trim()
    .min(1, 'razorpay_signature is required')
    .max(256, 'razorpay_signature is too long'),
});

export type VerifyExtendBookingPaymentDto = z.infer<
  typeof verifyExtendBookingPaymentSchema
>;
