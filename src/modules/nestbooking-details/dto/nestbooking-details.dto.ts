import { z } from 'zod';

export const nestBookingDetailsQuerySchema = z.object({
    table_id: z
        .string({ error: 'table_id is required' })
        .trim()
        .min(1, 'table_id is required')
        .uuid('table_id must be a valid UUID'),
});

export type NestBookingDetailsQueryDto = z.infer<
    typeof nestBookingDetailsQuerySchema
>;
