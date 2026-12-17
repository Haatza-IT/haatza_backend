import { z } from 'zod';

// An empty value (?latitude=) counts as "not sent", not as 0
const optionalNumber = (min: number, max: number) =>
  z.preprocess(
    (v) => (v === '' || v === null ? undefined : v),
    z.coerce.number().min(min).max(max).optional(),
  );

export const nestDashboardQuerySchema = z.object({
  userId: z.string().trim().max(50).optional(),
  latitude: optionalNumber(-90, 90),
  longitude: optionalNumber(-180, 180),
});

export type NestDashboardQuery = z.infer<typeof nestDashboardQuerySchema>;