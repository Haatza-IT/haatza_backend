import { z } from 'zod';

export const getBookingDetailsSchema = z.object({
    bookingId: z.uuid(),
});

export type GetBookingDetailsQuery = z.infer<typeof getBookingDetailsSchema>;