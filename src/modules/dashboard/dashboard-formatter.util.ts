import {
  FIELD_DEFAULTS,
} from './dashboard.config';
import { extractSectionAndWhitelistItems } from './dashboard.items-validator';
import type {
  CleanDashboardWidget,
  CustomerDashboardResponse,
} from './dashboard.types';

function normalizeString(val: unknown, fallback = ''): string {
  if (val === null || val === undefined) return fallback;
  return String(val);
}

function normalizeInt(val: unknown, fallback = 0): number {
  if (val === null || val === undefined || val === '') return fallback;
  const n = parseInt(String(val), 10);
  return Number.isNaN(n) ? fallback : n;
}

/**
 * Formats a raw database dashboard record into a clean widget representation:
 * - Omits internal DB columns: product_id, darkhouse_id, territory, module,
 *   created_by, updated_by, created_at, updated_at, placement.
 * - Returns the stored `items` JSONB array directly without adding, removing, renaming,
 *   or defaulting any item properties.
 */
export function formatCleanWidget(raw: any): CleanDashboardWidget {
  const widgetId = normalizeString(raw.widget_id ?? raw.widgetId, FIELD_DEFAULTS.WIDGET.widget_id);
  const widgetName = normalizeString(raw.widget_name ?? raw.widgetName, FIELD_DEFAULTS.WIDGET.widget_name);
  const sequence = normalizeInt(raw.sequence, FIELD_DEFAULTS.WIDGET.sequence);
  const widgetRedirectTo = normalizeString(
    raw.widget_redirect_to ?? raw.widgetRedirectTo,
    FIELD_DEFAULTS.WIDGET.widget_redirect_to,
  ) || 'NONE';
  const redirectCategoryId = normalizeString(
    raw.redirect_category_id ?? raw.redirectCategoryId,
    FIELD_DEFAULTS.WIDGET.redirect_category_id,
  );
  const redirectProductId = normalizeString(
    raw.redirect_product_id ?? raw.redirectProductId,
    FIELD_DEFAULTS.WIDGET.redirect_product_id,
  );

  // New dynamic widget row (has widget_master_id):
  // Add widget_code and section, return stored items without _section and without adding extra fields
  if (raw.widget_master_id && raw.widget_master) {
    const { section, items } = extractSectionAndWhitelistItems(
      raw.items,
      raw.widget_master.required_data,
    );

    return {
      widget_id: widgetId,
      widget_code: normalizeString(raw.widget_master.widget_code, ''),
      widget_name: widgetName,
      sequence,
      widget_redirect_to: widgetRedirectTo,
      redirect_category_id: redirectCategoryId,
      redirect_product_id: redirectProductId,
      section,
      items,
    };
  }

  // Legacy row: return stored items JSONB array exactly as stored in the database
  const storedItems = Array.isArray(raw.items) ? raw.items : [];

  return {
    widget_id: widgetId,
    widget_name: widgetName,
    sequence,
    widget_redirect_to: widgetRedirectTo,
    redirect_category_id: redirectCategoryId,
    redirect_product_id: redirectProductId,
    items: storedItems,
  };
}

/**
 * Formats the final Customer Dashboard API response envelope per Section 4.
 * Automatic pagination for ANY widget:
 * - For every widget whose items count is MORE than limit: return only items slice ((page-1)*limit, page*limit)
 *   and add "pagination": { page, limit, total_items, total_pages, returned, has_next, has_prev }.
 * - Widgets with items count <= limit: returned in full, NO pagination field.
 * - Page beyond the last page for a long widget: items [], returned 0, has_next false, has_prev true.
 * - Applies to HAATZA and LITE, any widget_name, no names hard-coded.
 */
export function formatDashboardResponse(
  module: string,
  categoryId: string,
  territory: string | undefined,
  rawWidgets: any[],
  darkhouseId?: string,
  page?: number,
  limit?: number,
): CustomerDashboardResponse {
  const cleanWidgets: CleanDashboardWidget[] = rawWidgets.map(formatCleanWidget);

  // Strictly sort by sequence ascending, with deterministic tie-breaker on widget_id ascending
  cleanWidgets.sort((a, b) => a.sequence - b.sequence || a.widget_id.localeCompare(b.widget_id));

  // "No params" branch: If neither page nor limit is sent, return all items in full with no pagination field (opt-in)
  if (page !== undefined || limit !== undefined) {
    const effectivePage = page && page >= 1 ? page : 1;
    const effectiveLimit = limit && limit >= 1 ? limit : 20;
    const start = (effectivePage - 1) * effectiveLimit;
    const end = start + effectiveLimit;

    for (const widget of cleanWidgets) {
      const totalItems = widget.items.length;
      if (totalItems > effectiveLimit) {
        const totalPages = Math.ceil(totalItems / effectiveLimit);
        const slicedItems = widget.items.slice(start, end);
        const returned = slicedItems.length;
        const hasNext = effectivePage < totalPages;
        const hasPrev = effectivePage > 1;

        widget.items = slicedItems;
        widget.pagination = {
          page: effectivePage,
          limit: effectiveLimit,
          total_items: totalItems,
          total_pages: totalPages,
          returned,
          has_next: hasNext,
          has_prev: hasPrev,
        };
      }
    }
  }

  const rawMod = module.toUpperCase();
  if (rawMod === 'LITE') {
    return {
      success: true,
      module: 'LITE',
      categoryId: categoryId || '',
      warehouseId: darkhouseId || '',
      count: cleanWidgets.length,
      widgets: cleanWidgets,
    };
  }

  return {
    success: true,
    module: 'HAATZA',
    categoryId: categoryId || '',
    territory: territory || '',
    count: cleanWidgets.length,
    widgets: cleanWidgets,
  };
}
