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
 * Formats a raw database dashboard record into a clean widget representation
 * containing only the four widget-level fields:
 * `widget_id`, `widget_name`, `sequence`, and `items` (stored JSONB array directly from PostgreSQL).
 */
export function formatCleanWidget(raw: any): CleanDashboardWidget {
  const widgetId = normalizeString(raw.widget_id ?? raw.widgetId, '');
  const widgetName = normalizeString(raw.widget_name ?? raw.widgetName, '');
  const sequence = normalizeInt(raw.sequence, 0);
  const storedItems = Array.isArray(raw.items) ? raw.items : [];

  return {
    widget_id: widgetId,
    widget_name: widgetName,
    sequence,
    items: storedItems,
  };
}

/**
 * Formats the final Customer Dashboard API response envelope.
 * Preserves optional ?page / ?limit item slicing without attaching a widget-level pagination object,
 * so every widget contains strictly: widget_id, widget_name, sequence, items.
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

  // Optional item slicing when page and/or limit is provided
  if (page !== undefined || limit !== undefined) {
    const effectivePage = page && page >= 1 ? page : 1;
    const effectiveLimit = limit && limit >= 1 ? limit : 20;
    const start = (effectivePage - 1) * effectiveLimit;
    const end = start + effectiveLimit;

    for (const widget of cleanWidgets) {
      if (widget.items.length > effectiveLimit) {
        widget.items = widget.items.slice(start, end);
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
