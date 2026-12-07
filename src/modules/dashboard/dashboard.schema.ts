import { z } from 'zod';
import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import {
  DEFAULT_PLACEMENT,
  normalizePlacement,
  INDIAN_STATE_CODES,
  isIndianStateCode,
  type IndianStateCode,
  PAGINATION_DEFAULTS,
} from './dashboard.config';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';

/**
 * Items validator: accepts a JSON array (PostgreSQL JSONB), or a JSON string parsed into an array.
 * Defaults to empty array [].
 */
export const itemsInputSchema = z
  .union([
    z.array(z.any()),
    z.string().transform((val, ctx) => {
      const trimmed = val.trim();
      if (!trimmed) return [];
      try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed : [parsed];
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Items must be a valid JSON array',
        });
        return z.NEVER;
      }
    }),
  ])
  .default([]);

/**
 * Sequence validator: integer sequence.
 */
export const sequenceInputSchema = z
  .union([
    z.number().int(),
    z.string().trim().regex(/^-?\d+$/, 'Sequence must be an integer').transform((v) => parseInt(v, 10)),
  ])
  .optional()
  .nullable();

/**
 * Boolean input validator: accepts boolean or string 'true'/'false'.
 */
export const booleanInputSchema = z
  .union([
    z.boolean(),
    z.string().trim().transform((val) => {
      if (val.toLowerCase() === 'true' || val === '1') return true;
      if (val.toLowerCase() === 'false' || val === '0') return false;
      return true;
    }),
  ])
  .default(true);

/**
 * Timestamp input validator: accepts ISO date string, Date object, or null.
 */
export const timestampInputSchema = z
  .union([
    z.date(),
    z.string().trim().datetime({ offset: true }).transform((val) => new Date(val)),
    z.string().trim().regex(/^\d{4}-\d{2}-\d{2}(T.*)?$/, 'Invalid date format').transform((val) => new Date(val)),
  ])
  .optional()
  .nullable();

/**
 * Create Dashboard Widget Zod Schema (Accepts any valid row widget_id)
 */
export const createDashboardSchema = z
  .object({
    widget_id: z.string().trim().min(1, 'widget_id is required').optional(),
    widget_name: z.string().trim().min(1, 'widget_name is required').optional(),
    widget_redirect_to: z.string().trim().optional().nullable(),
    placement: z.string().trim().optional().nullable(),
    sequence: sequenceInputSchema,
    territory: z.string().trim().optional().nullable(),
    items: itemsInputSchema,
    product_id: z.string().trim().optional().nullable(),
    category_id: z.string().trim().optional().nullable(),
    darkhouse_id: z.string().trim().optional().nullable(),
    warehouse_id: z.string().trim().optional().nullable(),
    redirect_category_id: z.string().trim().optional().nullable(),
    redirect_product_id: z.string().trim().optional().nullable(),
    effective_from: timestampInputSchema,
    effective_to: timestampInputSchema,
    status: booleanInputSchema,
    module: z.string().trim().optional().nullable(),
    created_by: z.string().trim().optional().nullable(),
    updated_by: z.string().trim().optional().nullable(),

    // Legacy fallback support
    Widget_id: z.string().trim().optional(),
    Widget_name: z.string().trim().optional(),
    Redirected_to: z.string().trim().optional().nullable(),
    Placement: z.string().trim().optional().nullable(),
    Sequence: sequenceInputSchema,
    Territory: z.string().trim().optional().nullable(),
    Items: itemsInputSchema.optional(),
    Product_Id: z.string().trim().optional().nullable(),
    Category_Id: z.string().trim().optional().nullable(),
  })
  .transform((data, ctx) => {
    const finalWidgetId = data.widget_id || data.Widget_id;
    const finalWidgetName = data.widget_name || data.Widget_name;

    if (!finalWidgetId || !finalWidgetId.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['widget_id'],
        message: 'widget_id is required',
      });
    }

    if (!finalWidgetName || !finalWidgetName.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['widget_name'],
        message: 'widget_name is required',
      });
    }

    return {
      widget_id: finalWidgetId ? finalWidgetId.trim() : '',
      widget_name: finalWidgetName ? finalWidgetName.trim() : '',
      widget_redirect_to: (data.widget_redirect_to ?? data.Redirected_to)?.trim() || '',
      placement: normalizePlacement(data.placement ?? data.Placement) || DEFAULT_PLACEMENT,
      sequence:
        data.sequence !== undefined && data.sequence !== null
          ? Number(data.sequence)
          : data.Sequence !== undefined && data.Sequence !== null
            ? Number(data.Sequence)
            : 0,
      territory: (data.territory ?? data.Territory)?.trim() || '56',
      items: data.items && data.items.length > 0 ? data.items : data.Items ?? [],
      product_id: (data.product_id ?? data.Product_Id)?.trim() || '',
      category_id: (data.category_id ?? data.Category_Id)?.trim() || '',
      darkhouse_id: (data.darkhouse_id ?? data.warehouse_id)?.trim() || '',
      warehouse_id: (data.darkhouse_id ?? data.warehouse_id)?.trim() || '',
      redirect_category_id: data.redirect_category_id?.trim() || '',
      redirect_product_id: data.redirect_product_id?.trim() || '',
      effective_from: data.effective_from ?? null,
      effective_to: data.effective_to ?? null,
      status: data.status ?? true,
      module: data.module?.trim() || 'HAATZA',
      created_by: data.created_by?.trim() || 'admin1',
      updated_by: data.updated_by?.trim() || 'admin1',
    };
  });

export type CreateDashboardInput = z.infer<typeof createDashboardSchema>;

/**
 * Update Dashboard Widget Zod Schema
 */
export const updateDashboardSchema = z
  .object({
    widget_id: z.string().trim().optional(),
    widget_name: z.string().trim().min(1, 'widget_name cannot be empty').optional(),
    widget_redirect_to: z.string().trim().optional().nullable(),
    placement: z.string().trim().optional().nullable(),
    sequence: sequenceInputSchema,
    territory: z.string().trim().optional().nullable(),
    items: z.array(z.any()).optional(),
    product_id: z.string().trim().optional().nullable(),
    category_id: z.string().trim().optional().nullable(),
    darkhouse_id: z.string().trim().optional().nullable(),
    warehouse_id: z.string().trim().optional().nullable(),
    redirect_category_id: z.string().trim().optional().nullable(),
    redirect_product_id: z.string().trim().optional().nullable(),
    effective_from: timestampInputSchema,
    effective_to: timestampInputSchema,
    status: z.union([z.boolean(), z.string().transform((v) => v.toLowerCase() === 'true')]).optional(),
    module: z.string().trim().optional().nullable(),
    created_by: z.string().trim().optional().nullable(),
    updated_by: z.string().trim().optional().nullable(),

    // Legacy fallback support
    Widget_id: z.string().trim().optional(),
    Widget_name: z.string().trim().optional(),
    Redirected_to: z.string().trim().optional().nullable(),
    Placement: z.string().trim().optional().nullable(),
    Sequence: sequenceInputSchema,
    Territory: z.string().trim().optional().nullable(),
    Items: z.array(z.any()).optional(),
    Product_Id: z.string().trim().optional().nullable(),
    Category_Id: z.string().trim().optional().nullable(),
  })
  .transform((data) => {
    const rawPlc = data.placement ?? data.Placement;
    return {
      widget_id: data.widget_id ?? data.Widget_id,
      widget_name: data.widget_name ?? data.Widget_name,
      widget_redirect_to: data.widget_redirect_to ?? data.Redirected_to,
      placement: rawPlc !== undefined && rawPlc !== null ? normalizePlacement(rawPlc) : rawPlc,
      sequence: data.sequence ?? data.Sequence,
      territory: data.territory ?? data.Territory,
      items: data.items ?? data.Items,
      product_id: data.product_id ?? data.Product_Id,
      category_id: data.category_id ?? data.Category_Id,
      darkhouse_id: data.darkhouse_id ?? data.warehouse_id,
      warehouse_id: data.darkhouse_id ?? data.warehouse_id,
      redirect_category_id: data.redirect_category_id,
      redirect_product_id: data.redirect_product_id,
      effective_from: data.effective_from,
      effective_to: data.effective_to,
      status: data.status,
      module: data.module,
      created_by: data.created_by,
      updated_by: data.updated_by,
    };
  });

export type UpdateDashboardInput = z.infer<typeof updateDashboardSchema>;

/**
 * Strict validator for optional customer pagination parameters:
 * - opt-in: if neither page nor limit is sent, returns {} (unpaginated)
 * - if page and/or limit is sent: page defaults to 1, limit defaults to 20
 * - limit alone is allowed (page defaults to 1)
 * - invalid page/limit (0, negative, decimal, text, empty, limit > 50, duplicate array): 400
 */
export function validatePaginationParams(rawPage: any, rawLimit: any): { page?: number; limit?: number } {
  if (Array.isArray(rawPage)) {
    throw new BadRequestException('page parameter cannot be duplicated');
  }
  if (Array.isArray(rawLimit)) {
    throw new BadRequestException('limit parameter cannot be duplicated');
  }

  const hasPage = rawPage !== undefined && rawPage !== null && String(rawPage).trim() !== '';
  const hasLimit = rawLimit !== undefined && rawLimit !== null && String(rawLimit).trim() !== '';

  if (rawPage !== undefined && !hasPage) {
    throw new BadRequestException('page must be an integer >= 1');
  }
  if (rawLimit !== undefined && !hasLimit) {
    throw new BadRequestException('limit must be an integer between 1 and 50');
  }

  // "No params" branch: if NEITHER page NOR limit is sent, return empty object (opt-in pagination)
  if (!hasPage && !hasLimit) {
    return {};
  }

  let pageNum: number = PAGINATION_DEFAULTS.DEFAULT_PAGE;
  if (hasPage) {
    if (typeof rawPage === 'number') {
      if (!Number.isInteger(rawPage) || rawPage < 1) {
        throw new BadRequestException('page must be an integer >= 1');
      }
      pageNum = rawPage;
    } else if (typeof rawPage === 'string') {
      const trimmed = rawPage.trim();
      if (!/^[1-9]\d*$/.test(trimmed)) {
        throw new BadRequestException('page must be an integer >= 1');
      }
      pageNum = parseInt(trimmed, 10);
    } else {
      throw new BadRequestException('page must be an integer >= 1');
    }
  }

  let limitNum: number = PAGINATION_DEFAULTS.DEFAULT_LIMIT;
  if (hasLimit) {
    if (typeof rawLimit === 'number') {
      if (!Number.isInteger(rawLimit) || rawLimit < PAGINATION_DEFAULTS.MIN_LIMIT || rawLimit > PAGINATION_DEFAULTS.MAX_LIMIT) {
        throw new BadRequestException(`limit must be an integer between ${PAGINATION_DEFAULTS.MIN_LIMIT} and ${PAGINATION_DEFAULTS.MAX_LIMIT}`);
      }
      limitNum = rawLimit;
    } else if (typeof rawLimit === 'string') {
      const trimmed = rawLimit.trim();
      if (!/^[1-9]\d*$/.test(trimmed)) {
        throw new BadRequestException(`limit must be an integer between ${PAGINATION_DEFAULTS.MIN_LIMIT} and ${PAGINATION_DEFAULTS.MAX_LIMIT}`);
      }
      limitNum = parseInt(trimmed, 10);
      if (limitNum < PAGINATION_DEFAULTS.MIN_LIMIT || limitNum > PAGINATION_DEFAULTS.MAX_LIMIT) {
        throw new BadRequestException(`limit must be an integer between ${PAGINATION_DEFAULTS.MIN_LIMIT} and ${PAGINATION_DEFAULTS.MAX_LIMIT}`);
      }
    } else {
      throw new BadRequestException(`limit must be an integer between ${PAGINATION_DEFAULTS.MIN_LIMIT} and ${PAGINATION_DEFAULTS.MAX_LIMIT}`);
    }
  }

  return { page: pageNum, limit: limitNum };
}

/**
 * Strict Customer Dashboard Query Schema
 * Validates requirements before hitting cache or database:
 * - module must be HAATZA or LITE
 * - categoryId must be present
 * - territory must be present and a valid Indian state code
 * - For LITE, darkhouseId / warehouseId must be present
 * - page & limit: optional pagination for "Category Products"
 */
export const customerDashboardQuerySchema = z
  .object({
    module: z.string().trim().optional(),
    categoryId: z.string().trim().optional(),
    category_id: z.string().trim().optional(),
    territory: z.string().trim().optional(),
    placement: z.string().trim().optional(),
    darkhouseId: z.string().trim().optional(),
    darkhouse_id: z.string().trim().optional(),
    warehouseId: z.string().trim().optional(),
    warehouse_id: z.string().trim().optional(),
    raw: z
      .union([
        z.boolean(),
        z.string().transform((v) => v.toLowerCase() === 'true' || v === '1'),
      ])
      .optional(),
    limit: z.any().optional(),
    skip: z.any().optional(),
    page: z.any().optional(),
    sequence: z.any().optional(),
    status: z
      .union([
        z.boolean(),
        z.string().transform((v) => v.toLowerCase() === 'true' || v === '1'),
      ])
      .optional(),
  })
  .superRefine((data, ctx) => {
    // If raw=true is set, this is an admin/CMS request, skip customer strict requirements
    if (data.raw) {
      return;
    }

    // 1. module check (mandatory for customer requests)
    const rawMod = (data.module || '').trim();
    if (!rawMod) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['module'],
        message: "module is required. Allowed values: 'HAATZA', 'LITE'",
      });
      return;
    }

    const mod = rawMod.toUpperCase();
    if (mod !== 'HAATZA' && mod !== 'LITE') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['module'],
        message: `module must be either 'HAATZA' or 'LITE'. Received: '${data.module}'`,
      });
      return;
    }

    // 2. placement check (mandatory for BOTH HAATZA and LITE)
    const plc = normalizePlacement(data.placement);
    if (!plc) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['placement'],
        message: 'placement is required and must not be empty',
      });
    }

    // 3. categoryId check
    const catId = (data.categoryId || data.category_id || '').trim();
    if (!catId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['categoryId'],
        message: 'categoryId is required and must not be empty',
      });
    }

    // 4. territory check (must be one of the 28 Indian state codes) - HAATZA only
    if (mod === 'HAATZA') {
      const rawTerr = data.territory;
      if (!rawTerr || rawTerr.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['territory'],
          message: 'territory is required. Must be one of the 28 supported Indian state codes.',
        });
      } else {
        const terr = rawTerr.trim();
        if (rawTerr !== terr || !isIndianStateCode(terr)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['territory'],
            message: `territory must be a valid 2-letter uppercase Indian state code. Received: '${rawTerr}'`,
          });
        }
      }
    }

    // 5. darkhouseId / warehouseId check for LITE
    if (mod === 'LITE') {
      const dhId = (
        data.darkhouseId ||
        data.darkhouse_id ||
        data.warehouseId ||
        data.warehouse_id ||
        ''
      ).trim();
      if (!dhId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['warehouseId'],
          message: 'warehouseId is required for LITE module',
        });
      }
    }

    // 6. Pagination check: page and limit
    if (data.page !== undefined || data.limit !== undefined) {
      try {
        validatePaginationParams(data.page, data.limit);
      } catch (err: any) {
        const errorPath = err.message.toLowerCase().includes('limit') ? 'limit' : 'page';
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [errorPath],
          message: err.message,
        });
      }
    }
  })
  .transform((data) => {
    let pageNum: number | undefined;
    let limitNum: number | undefined;
    if (!data.raw) {
      try {
        const pag = validatePaginationParams(data.page, data.limit);
        pageNum = pag.page;
        limitNum = pag.limit;
      } catch {
        // Handled in superRefine
      }
    }

    const mod = (data.module || '').toUpperCase();

    return {
      module: mod as 'HAATZA' | 'LITE',
      categoryId: (data.categoryId || data.category_id || '').trim(),
      territory: mod === 'HAATZA' || data.raw ? (data.territory ? String(data.territory).trim() : undefined) : undefined,
      placement: normalizePlacement(data.placement),
      darkhouseId: (
        data.darkhouseId ||
        data.darkhouse_id ||
        data.warehouseId ||
        data.warehouse_id ||
        ''
      ).trim(),
      warehouseId: (
        data.darkhouseId ||
        data.darkhouse_id ||
        data.warehouseId ||
        data.warehouse_id ||
        ''
      ).trim(),
      raw: Boolean(data.raw),
      limit: limitNum,
      skip: data.skip,
      page: pageNum,
      sequence: data.sequence,
      status: data.status,
    };
  });

export type CustomerDashboardQueryInput = z.infer<typeof customerDashboardQuerySchema>;

/**
 * General / Admin Dashboard Query Schema
 */
export const dashboardQuerySchema = customerDashboardQuerySchema;
export type DashboardQueryInput = CustomerDashboardQueryInput;

/**
 * Formats Zod path segments using bracket notation for array indexes (e.g. "items[0].title").
 */
export function formatZodPath(path: PropertyKey[]): string {
  if (!path || path.length === 0) return 'root';
  return path.reduce<string>((acc, part) => {
    if (typeof part === 'number') {
      return `${acc}[${part}]`;
    }
    const key = String(part);
    return acc ? `${acc}.${key}` : key;
  }, '');
}

/**
 * Validation pipe returning { success: false, message, errors: [{ path, message }] }.
 */
@Injectable()
export class DashboardZodValidationPipe implements PipeTransform {
  constructor(private readonly schema: z.ZodTypeAny) {}

  transform(value: unknown) {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        success: false,
        message: 'Validation failed',
        errors: result.error.issues.map((issue) => ({
          path: formatZodPath(issue.path),
          message: issue.message,
        })),
      });
    }
    return result.data;
  }
}

const requiredDateSchema = (fieldLabel: string) =>
  z.preprocess(
    (val) => {
      if (val instanceof Date) return val;
      if (typeof val === 'string' && val.trim().length > 0) {
        const parsed = new Date(val.trim());
        return Number.isNaN(parsed.getTime()) ? val : parsed;
      }
      return val;
    },
    z.date({ error: `${fieldLabel} must be a valid date` }),
  );

const requiredStrictBooleanSchema = (fieldLabel: string) =>
  z.preprocess((val) => {
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') {
      const lower = val.trim().toLowerCase();
      if (lower === 'true') return true;
      if (lower === 'false') return false;
    }
    return val;
  }, z.boolean({ error: `${fieldLabel} is required and must be a boolean` }));

/**
 * Schema for new dynamic widget creation/update using widgetMasterId.
 */
export const dynamicDashboardBodySchema = z
  .object({
    widgetMasterId: z.string({ error: 'widgetMasterId is required' }).trim().min(1, 'widgetMasterId is required'),
    widgetName: z
      .string({ error: 'widgetName is required' })
      .trim()
      .min(1, 'widgetName is required')
      .max(50, 'widgetName must be at most 50 characters'),
    module: z
      .string({ error: 'module is required' })
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => v === 'HAATZA' || v === 'LITE', {
        message: "module must be 'HAATZA' or 'LITE'",
      }),
    categoryId: z.string({ error: 'categoryId is required' }).trim().min(1, 'categoryId is required'),
    darkhouseId: z.string().trim().optional().nullable(),
    placement: z
      .string({ error: 'placement is required' })
      .transform((v) => normalizePlacement(v))
      .refine((v) => v === 'DESKTOP' || v === 'mobile_app', {
        message: "placement must be 'DESKTOP' or 'mobile_app'",
      }),
    territory: z.string().trim().optional().nullable(),
    effectiveFrom: requiredDateSchema('effectiveFrom'),
    effectiveTo: requiredDateSchema('effectiveTo'),
    status: requiredStrictBooleanSchema('status'),
    items: z.array(z.any(), { error: 'items must be an array' }),
  })
  .superRefine((data, ctx) => {
    if (data.effectiveTo.getTime() <= data.effectiveFrom.getTime()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['effectiveTo'],
        message: 'effectiveTo must be later than effectiveFrom',
      });
    }
    if (data.module === 'LITE' && (!data.darkhouseId || data.darkhouseId.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['darkhouseId'],
        message: 'darkhouseId is required for LITE module',
      });
    }
  })
  .transform((data) => ({
    widgetMasterId: data.widgetMasterId,
    widgetName: data.widgetName,
    module: data.module as 'HAATZA' | 'LITE',
    categoryId: data.categoryId,
    darkhouseId: data.module === 'LITE' ? (data.darkhouseId || '').trim() : '',
    placement: data.placement as 'DESKTOP' | 'mobile_app',
    territory: data.territory && data.territory.trim().length > 0 ? data.territory.trim() : 'ALL',
    effectiveFrom: data.effectiveFrom,
    effectiveTo: data.effectiveTo,
    status: data.status,
    items: data.items,
  }));

export const updateDashboardStatusSchema = z.object({
  status: requiredStrictBooleanSchema('status'),
});

export const adminDashboardQuerySchema = z
  .object({
    category_id: z.string().trim().optional(),
    categoryId: z.string().trim().optional(),
    module: z.string().trim().optional(),
    darkhouse_id: z.string().trim().optional(),
    darkhouseId: z.string().trim().optional(),
    placement: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.module && data.module.trim().length > 0) {
      const upper = data.module.trim().toUpperCase();
      if (upper !== 'HAATZA' && upper !== 'LITE') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['module'],
          message: "module must be 'HAATZA' or 'LITE'",
        });
      }
    }
  })
  .transform((data) => {
    const category = (data.category_id || data.categoryId || '').trim();
    const darkhouse = (data.darkhouse_id || data.darkhouseId || '').trim();
    const mod = data.module && data.module.trim().length > 0
      ? (data.module.trim().toUpperCase() as 'HAATZA' | 'LITE')
      : undefined;
    const plc = data.placement ? normalizePlacement(data.placement) : '';
    return {
      category_id: category || undefined,
      module: mod,
      darkhouse_id: darkhouse || undefined,
      placement: plc || undefined,
    };
  });

/**
 * Dual-mode body pipe for POST /dashboard and PUT /dashboard/:id:
 * - Uses the dynamic widget_master schema if widgetMasterId is present in the body.
 * - Falls back to the legacy schema unchanged otherwise.
 */
@Injectable()
export class DualDashboardBodyPipe implements PipeTransform {
  private readonly dynamicPipe = new DashboardZodValidationPipe(dynamicDashboardBodySchema);
  private readonly legacyPipe: ZodValidationPipe;

  constructor(legacySchema: z.ZodTypeAny) {
    this.legacyPipe = new ZodValidationPipe(legacySchema);
  }

  transform(value: unknown) {
    if (value && typeof value === 'object' && 'widgetMasterId' in value) {
      return this.dynamicPipe.transform(value);
    }
    return this.legacyPipe.transform(value);
  }
}
