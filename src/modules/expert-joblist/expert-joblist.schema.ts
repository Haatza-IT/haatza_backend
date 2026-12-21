import { z } from 'zod';

export const expertJobListQuerySchema = z.object({
    expertId: z.string().trim().min(1).max(30),
    // Accepts ?status=ongoing,assigned or ?status=ongoing&status=assigned. Always gives a lowercase list
    status: z.preprocess(
        (v) =>
            (Array.isArray(v) ? v : [v])
                .filter((x): x is string => typeof x === 'string')
                .flatMap((x) => x.split(','))
                .map((x) => x.trim().toLowerCase())
                .filter(Boolean),
        z.array(z.string().max(50)).min(1).max(10),
    ),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10),
});

export type ExpertJobListQuery = z.infer<typeof expertJobListQuerySchema>;