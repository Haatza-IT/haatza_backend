import { z } from 'zod';

const text = (max: number) => z.string().trim().min(1, 'Required').max(max);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM, for example 07:00');

// [longitude, latitude], limited to India so that swapped values are rejected
const point = z.tuple([
    z.number().min(68, 'Longitude must be 68 to 98').max(98, 'Longitude must be 68 to 98'),
    z.number().min(6, 'Latitude must be 6 to 38').max(38, 'Latitude must be 6 to 38'),
]);

const polygon = z
    .array(point)
    .max(500)
    .refine((p) => new Set(p.map(String)).size >= 3, 'Polygon needs at least 3 different points')
    .refine(
        (p) =>
            p.reduce((sum, [x, y], i) => {
                const [nx, ny] = p[(i + 1) % p.length];
                return sum + (x - p[0][0]) * (ny - p[0][1]) - (nx - p[0][0]) * (y - p[0][1]);
            }, 0) !== 0,
        'Polygon points must form an area, not a line',
    );

const fields = {
    name: text(150).min(2),
    city: text(80),
    state: text(80),
    pincode: z.string().trim().regex(/^[1-9]\d{5}$/, 'Pincode must be 6 digits'),
    locality: text(100),
    address_line: text(250),
    services: z.array(text(100)).max(50).transform((s) => [...new Set(s)]),
    shift_start_time: time,
    shift_end_time: time,
    polygon,
};

// who made the change; there is no login, so the frontend may send it
const who = z.string().trim().min(1).max(100).default('ADMIN');

export const createSocietySchema = z.object({
    ...fields,
    services: fields.services.default([]),
    accept_booking: z.boolean().default(true),
    is_active: z.boolean().default(true),
    created_by: who,
});

export const updateSocietySchema = z
    .object({ ...fields, accept_booking: z.boolean(), is_active: z.boolean() })
    .partial()
    .extend({ updated_by: who })
    .refine((body) => Object.keys(body).length > 1, 'Send at least one field to update');

export const statusSchema = z.object({ is_active: z.boolean(), updated_by: who });
export const bookingStatusSchema = z.object({ accept_booking: z.boolean(), updated_by: who });

export type CreateSocietyInput = z.infer<typeof createSocietySchema>;
export type UpdateSocietyInput = z.infer<typeof updateSocietySchema>;