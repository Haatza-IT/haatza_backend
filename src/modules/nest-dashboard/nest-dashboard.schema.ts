import { z } from 'zod';

export const nestDashboardQuerySchema = z.object({
  userId: z.string().trim().min(1).max(50),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
});

export type NestDashboardQuery = z.infer<typeof nestDashboardQuerySchema>;