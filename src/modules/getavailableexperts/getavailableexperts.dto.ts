import { z } from 'zod';

export const getAvailableExpertsSchema = z.object({ bookingId: z.uuid() });

export type GetAvailableExpertsQuery = z.infer<typeof getAvailableExpertsSchema>;