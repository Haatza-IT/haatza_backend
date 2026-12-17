import { z } from 'zod';

// Empty or missing value becomes undefined, so the service can answer "coming soon"
const optionalNumber = (min: number, max: number) =>
  z.preprocess(
    (v) => (v === '' || v === undefined || v === null ? undefined : v),
    z.coerce.number().min(min).max(max).optional(),
  );

export const nestDashboardQuerySchema = z.object({
  userId: z.string().trim().max(50).optional(),
  latitude: optionalNumber(-90, 90),
  longitude: optionalNumber(-180, 180),
});

export type NestDashboardQuery = z.infer<typeof nestDashboardQuerySchema>;