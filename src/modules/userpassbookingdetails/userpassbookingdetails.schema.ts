import { z } from 'zod';

export const userPassBookingDetailsQuerySchema = z.object({
    tableId: z.string().trim().uuid(),
});

export type UserPassBookingDetailsQuery = z.infer<typeof userPassBookingDetailsQuerySchema>;