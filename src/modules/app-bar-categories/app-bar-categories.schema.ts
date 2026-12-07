import { z } from 'zod';

/**
 * Normalizes placement values for category dropdown filtering.
 * Keeps backward compatibility for 'MOBILE' -> 'mobile_app'.
 */
function normalizePlacementQuery(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const cleaned = val.trim().replace(/^["']+|["']+$/g, '').trim();
  if (!cleaned) return undefined;
  if (cleaned.toUpperCase() === 'MOBILE') {
    return 'mobile_app';
  }
  return cleaned;
}

/**
 * Query validation schema for GET /app-bar-categories.
 * - module is required and must be HAATZA or LITE
 * - darkhouse_id is required when module is LITE, and ignored for HAATZA
 * - placement defaults to 'mobile_app' when omitted
 */
export const appBarCategoriesQuerySchema = z
  .object({
    module: z.string().trim().optional(),
    darkhouse_id: z.string().trim().optional(),
    darkhouseId: z.string().trim().optional(),
    placement: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    const rawModule = (data.module || '').trim();
    if (!rawModule) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['module'],
        message: "module is required and must be 'HAATZA' or 'LITE'",
      });
      return;
    }

    const upperModule = rawModule.toUpperCase();
    if (upperModule !== 'HAATZA' && upperModule !== 'LITE') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['module'],
        message: `module must be either 'HAATZA' or 'LITE'. Received: '${rawModule}'`,
      });
      return;
    }

    if (upperModule === 'LITE') {
      const darkhouse = (data.darkhouse_id || data.darkhouseId || '').trim();
      if (!darkhouse) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['darkhouse_id'],
          message: 'darkhouse_id is required when module is LITE',
        });
      }
    }
  })
  .transform((data) => {
    const module = (data.module || '').trim().toUpperCase() as 'HAATZA' | 'LITE';
    const darkhouseId = (data.darkhouse_id || data.darkhouseId || '').trim();
    const placement = normalizePlacementQuery(data.placement) || 'mobile_app';

    return {
      module,
      // For HAATZA, ignore any darkhouse_id query value
      darkhouse_id: module === 'LITE' ? darkhouseId : undefined,
      placement,
    };
  });

export type AppBarCategoriesQueryDto = z.infer<typeof appBarCategoriesQuerySchema>;
