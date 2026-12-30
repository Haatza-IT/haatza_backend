import { z } from 'zod';

const isRealDate = (value: string) => {
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};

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