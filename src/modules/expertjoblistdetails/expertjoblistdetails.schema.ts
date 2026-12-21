import { z } from 'zod';

export const expertJobListDetailsQuerySchema = z.object({
    tableId: z.string().trim().uuid(),
});

export type ExpertJobListDetailsQuery = z.infer<typeof expertJobListDetailsQuerySchema>;