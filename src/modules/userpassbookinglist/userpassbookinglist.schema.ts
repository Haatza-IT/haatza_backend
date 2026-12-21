import { z } from 'zod';

// Empty value counts as not sent
const emptyToUndefined = (v: unknown) => (v === '' || v === null ? undefined : v);

// YYYY-MM-DD, and it must be a real date
const dateOnly = z.preprocess(
    emptyToUndefined,
    z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
        .refine((v) => {
            const d = new Date(`${v}T00:00:00Z`);
            return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
        }, 'Invalid date')
        .optional(),
);

export const userPassBookingListQuerySchema = z
    .object({
        userId: z.string().trim().min(1).max(50),
        fromDate: dateOnly,
        toDate: dateOnly,
        duration: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).optional()), // minutes
        page: z.coerce.number().int().min(1).max(100000).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(10),
    })
    .refine((q) => !q.fromDate || !q.toDate || q.fromDate <= q.toDate, {
        message: 'fromDate must not be after toDate',
        path: ['fromDate'],
    });

export type UserPassBookingListQuery = z.infer<typeof userPassBookingListQuerySchema>;