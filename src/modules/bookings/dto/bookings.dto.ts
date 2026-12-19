import { z } from 'zod';

export const getBookingsQuerySchema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    booking_date: z.iso.date().optional(),
    status_label: z.string().trim().min(1).max(50).optional(),
    user_id: z.string().trim().min(1).max(100).optional(),
});

export type GetBookingsQueryDto = z.infer<typeof getBookingsQuerySchema>;
