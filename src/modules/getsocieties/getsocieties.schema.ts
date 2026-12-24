import { z } from 'zod';

const optionalText = z.string().trim().max(160).optional();

const optionalBoolean = z
    .enum(['true', 'false', ''])
    .optional()
    .transform((v) => (v ? v === 'true' : undefined));

export const getSocietiesQuerySchema = z.object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    search: optionalText,
    locality: optionalText,
    city: optionalText,
    state: optionalText,
    pincode: optionalText,
    is_active: optionalBoolean,
    accept_booking: optionalBoolean,
});

export type GetSocietiesQuery = z.infer<typeof getSocietiesQuerySchema>;