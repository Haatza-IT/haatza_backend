import { z } from 'zod';

const ACTIVE_STATUSES = ['assigned', 'ongoing', 'reschedule', 'rescheduled', 'ontheway', 'arrived'];

const baseQuery = z.object({
    expertId: z.string().trim().min(1).max(30),
    fromDate: z.string().date().optional(), // YYYY-MM-DD
    toDate: z.string().date().optional(),   // YYYY-MM-DD
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10),
});

const validRange = (q: { fromDate?: string; toDate?: string }) =>
    !q.fromDate || !q.toDate || q.fromDate <= q.toDate;
const rangeError = { message: 'fromDate cannot be after toDate', path: ['fromDate'] };

export const expertJobListQuerySchema = baseQuery
    .extend({
        // "on the way", "on_the_way" and "On-The-Way" all become "ontheway"
        status: z.preprocess(
            (v) => {
                const list = (Array.isArray(v) ? v : [v])
                    .filter((x): x is string => typeof x === 'string')
                    .flatMap((x) => x.split(','))
                    .map((x) => x.toLowerCase().replace(/[\s_-]/g, ''))
                    .filter(Boolean);
                return list.length ? list : ACTIVE_STATUSES;
            },
            z.array(z.string().max(50)).min(1).max(10),
        ),
    })
    .refine(validRange, rangeError);

export const expertCompletedJobListQuerySchema = baseQuery.refine(validRange, rangeError);

export type ExpertJobListQuery = z.infer<typeof expertJobListQuerySchema>;
export type ExpertCompletedJobListQuery = z.infer<typeof expertCompletedJobListQuerySchema>;