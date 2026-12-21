import { z } from 'zod';

export const expertJobListQuerySchema = z.object({
    expertId: z.string().trim().min(1).max(30),
    status: z.string().trim().min(1).max(50),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10),
});

export type ExpertJobListQuery = z.infer<typeof expertJobListQuerySchema>;