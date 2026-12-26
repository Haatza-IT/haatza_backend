import { z } from 'zod';

export const getBookingsFilterSchema = z
    .object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        search: z.string().trim().max(100).optional(),
        fromDate: z.iso.date().optional(),
        toDate: z.iso.date().optional(),
        status: z.enum(['pending_payment', 'booked', 'assigned', 'rescheduled', 'ongoing', 'completed', 'cancelled']).optional(),
        serviceType: z.enum(['instant', 'scheduled']).optional(),
        slaAlert: z.enum(['on_time', 'sla_risk']).optional(),
        duration: z.coerce.number().int().min(1).max(4).optional(), // hours
        societyId: z.string().regex(/^\d{1,18}$/).optional(),
    })
    .refine((q) => !q.fromDate || !q.toDate || q.fromDate <= q.toDate, {
        message: 'fromDate must be on or before toDate',
        path: ['fromDate'],
    });

export type GetBookingsFilter = z.infer<typeof getBookingsFilterSchema>;