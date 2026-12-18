import { z } from 'zod';

const isRealDate = (value: string): boolean => {
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};

/**
 * GET /nest-booking/availability
 *
 *  - user_id + society_id only          -> dates + durations
 *  - + date + duration                  -> dates + durations + time slots
 */
export const nestAvailabilityQuerySchema = z.object({
  user_id: z.string().trim().min(1, 'user_id is required'),
  society_id: z
    .string()
    .trim()
    .regex(/^\d+$/, 'society_id must be a number'),
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD')
    .refine(isRealDate, 'date is not a valid calendar date')
    .optional(),
  duration: z.coerce.number().int().positive().optional(),
});

export type NestAvailabilityQuery = z.infer<typeof nestAvailabilityQuerySchema>;