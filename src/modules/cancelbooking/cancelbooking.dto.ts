import { z } from 'zod';

export const cancelBookingSchema = z.object({
  bookingId: z.uuid(),
  reason: z.string().trim().min(3).max(255),
});

export type CancelBookingDto = z.infer<typeof cancelBookingSchema>;