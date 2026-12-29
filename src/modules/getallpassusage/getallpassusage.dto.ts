import { z } from 'zod';

export const getAllPassUsagesSchema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().max(100).optional(),
    status: z.enum(['active', 'paymentpending', 'expired', 'completed']).optional(),
});

export const getAllPassUsageDetailsSchema = z.object({
    bookingId: z.string().trim().min(1).max(30),
});

export type GetAllPassUsagesDto = z.infer<typeof getAllPassUsagesSchema>;
export type GetAllPassUsageDetailsDto = z.infer<typeof getAllPassUsageDetailsSchema>;