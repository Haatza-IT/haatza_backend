import { z } from 'zod';

export const checkLocationQuerySchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
});

export type CheckLocationQuery = z.infer<typeof checkLocationQuerySchema>;
