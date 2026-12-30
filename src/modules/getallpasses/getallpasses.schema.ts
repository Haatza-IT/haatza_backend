import { z } from 'zod';

const isRealDate = (value: string) => {
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};

export const listNestPassSchema = z.object({
    areaName: z.string().trim().min(1).max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const passIdSchema = z.string().trim().min(1).max(30);

export const updateNestPassSchema = z
    .object({
        status: z.boolean().optional(),
        expiry_date: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
            .refine(isRealDate, 'Invalid date')
            .optional(),
    })
    .strict()
    .refine((body) => body.status !== undefined || body.expiry_date !== undefined, {
        message: 'Send status or expiry_date',
    });

export type ListNestPassQuery = z.infer<typeof listNestPassSchema>;
export type UpdateNestPassBody = z.infer<typeof updateNestPassSchema>;

export const createNestPassSchema = z
    .object({
        area_name: z.string().trim().min(1).max(100),
        pass_type: z.string().trim().min(1).max(50),
        total_visits: z.coerce.number().int().positive(),
        price: z.coerce.number().positive().max(99999999),
        duration: z.coerce.number().int().positive(),
        validity_days: z.coerce.number().int().positive(),
        expiry_date: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
            .refine(isRealDate, 'Invalid date'),
        status: z.boolean().default(true),
        dashboard_banner: z.string().url().max(500),
        pop_up_banner: z.string().url().max(500),
    })
    .strict();

export type CreateNestPassBody = z.infer<typeof createNestPassSchema>;