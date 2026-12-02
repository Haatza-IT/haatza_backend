import { z } from 'zod';

const INDIA_TERRITORY_CODES = new Set([
  // States
  'AP','AR','AS','BR','CG','GA','GJ','HR','HP','JH','KA','KL','MP','MH','MN','ML',
  'MZ','NL','OD','OR','PB','RJ','SK','TN','TS','TG','TL','TR','UP','UK','UT','WB',
  // Union Territories
  'AN','CH','DH','DD','DN','DL','JK','LA','LD','PY',
  // Catch-all value stored in the database
  'ALL',
]);

const emptyToUndefined = (val: unknown) =>
  typeof val === 'string' && val.trim() === '' ? undefined : val;

export const categoryHeaderQuerySchema = z
  .object({
    module: z
      .string({ error: 'Invalid or missing parameter: module' })
      .trim()
      .toLowerCase()
      .pipe(z.enum(['haatza', 'lite'], { error: 'Invalid or missing parameter: module' })),
    territory: z.string().trim().optional(),
    latitude: z.preprocess(
      emptyToUndefined,
      z.coerce
        .number()
        .min(-90, 'Latitude must be between -90 and 90')
        .max(90, 'Latitude must be between -90 and 90')
        .optional(),
    ),
    longitude: z.preprocess(
      emptyToUndefined,
      z.coerce
        .number()
        .min(-180, 'Longitude must be between -180 and 180')
        .max(180, 'Longitude must be between -180 and 180')
        .optional(),
    ),
    userEmail: z.string().trim().optional(),
    placement: z
      .string()
      .trim()
      .transform((s) => s.replace(/^["']+|["']+$/g, '').trim())
      .optional(),
  })
  .superRefine((v, ctx) => {
    if (v.module === 'haatza') {
      if (!v.territory) {
        ctx.addIssue({ code: 'custom', message: 'territory is required for Haatza' });
      } else if (!INDIA_TERRITORY_CODES.has(v.territory.toUpperCase())) {
        ctx.addIssue({ code: 'custom', message: 'Invalid or missing parameter: territory' });
      }
      // userEmail is OPTIONAL for haatza, but if sent it must be a valid email
      if (v.userEmail && !z.email().safeParse(v.userEmail).success) {
        ctx.addIssue({ code: 'custom', message: 'Invalid or missing parameter: userEmail' });
      }
    }
    if (v.module === 'lite') {
      if (v.latitude === undefined || v.longitude === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'Latitude and longitude are required for lite module',
        });
      }
      if (!v.userEmail || !z.email().safeParse(v.userEmail).success) {
        ctx.addIssue({ code: 'custom', message: 'Invalid or missing parameter: userEmail' });
      }
    }
  });

export type CategoryHeaderQuery = z.infer<typeof categoryHeaderQuerySchema>;
