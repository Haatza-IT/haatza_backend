import { z } from 'zod';

export const expertDashboardQuerySchema = z
    .object({
        expert_id: z.string().trim().min(1).max(30),
        from_date: z.string().date(), // YYYY-MM-DD, rejects impossible dates
        to_date: z.string().date(),
        page: z.coerce.number().int().min(1).max(100000).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(20),
    })
    .refine((q) => q.from_date <= q.to_date, {
        message: 'from_date cannot be after to_date',
        path: ['from_date'],
    });

export type ExpertDashboardQuery = z.infer<typeof expertDashboardQuerySchema>;