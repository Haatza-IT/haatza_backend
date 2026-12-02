# Dashboard API Logic Guide: `GET /api/dashboard`

---

## 1. What the Dashboard API Is

The Dashboard API is the single backend service that tells our mobile apps and website what visual blocks to show on the storefront screen. When a shopper opens the app, the client device makes one HTTP request to this endpoint to receive all the banners, category buttons, and product rows needed to build the entire screen from top to bottom. One unified endpoint serves both the standard e-commerce store (HAATZA) and the 10-minute grocery delivery store (LITE) because both retail models share the exact same screen layout structure, sequence rules, and visual card models. To keep the server fast and eliminate slow database table joins, all card details (such as image links, titles, prices, and discounts) are stored directly inside a JSON column named `items` within a single database table. The server never joins the Products, Categories, or Inventory tables when serving this endpoint.

---

## 2. What It Returns

The API returns a clean JSON envelope containing an array of widgets.
- A **widget** is one complete horizontal section on the shopper's screen, such as a top promotional banner slider, a category shortcut row, or a product grid. Every widget has an identifier, a display title, a vertical sequence number, optional click-redirect links, and a list of cards called `items`.
- An **item** is an individual visual card inside that widget. There are three types of items:
  1. **Banner (`BANNER`)**: A wide promotional image displayed at the top or middle of the screen.
     - `banner_image` (String): Web link to the banner graphic. Defaults to empty string `""`.
     - `title` (String): Headline text of the banner. Defaults to empty string `""`.
     - `content` (String): Subtitle or promo description. Defaults to empty string `""`.
     - `redirect_category_id` (String): Target category identifier if tapping the banner opens a category. Defaults to empty string `""`.
     - `redirect_url` (String): External web link if tapping opens a browser page. Defaults to empty string `""`.
  2. **Category Tile (`CATEGORY_TILE`)**: A circular icon or card representing a shopping department.
     - `category_name` (String): Name of the category. Defaults to empty string `""`.
     - `category_image` (String): Web link to the category picture. Defaults to empty string `""`.
     - `category_id` (String): Category identifier string. Defaults to empty string `""`.
  3. **Product Card (`PRODUCT`)**: A shopping card showing an item for sale.
     - `product_id` (String): Product SKU or identifier. Defaults to empty string `""`.
     - `product_title` (String): Name of the product. Defaults to empty string `""`.
     - `product_image` (String): Web link to the product photo. Defaults to empty string `""`.
     - `category_id` (String): Category identifier the product belongs to. Defaults to empty string `""`.
     - `mrp` (Number): Original maximum retail price. Defaults to `0.0`.
     - `discount_price` (Number): Selling price after discount. Defaults to `0.0`.
     - `discount_percentage` (Number): Calculated percentage off. Defaults to `0`.
     - `is_add_to_cart` (Boolean): Whether the quick "Add to Cart" button is active. Defaults to `false`.

If any field is missing or empty in the database, the server automatically fills it with these default values so the shopper's app never receives null values.

---

## 3. Why Each Parameter and Filter Exists

| Parameter Name | What It Controls | HAATZA Behaviour | LITE Behaviour | What Happens If It Is Wrong |
|---|---|---|---|---|
| `module` | Chooses between the standard shopping platform and quick grocery delivery. | Required. Must be `HAATZA` (case-insensitive). | Required. Must be `LITE` (case-insensitive). | Throws HTTP 400 if missing or if not equal to `HAATZA` or `LITE`. |
| `categoryId` | Chooses which category screen to display (such as All, Men's Fashion, or Breakfast). | Required. Must not be empty. An unknown or wrong ID is not an error: the API returns 200 with count 0 and widgets []. | Required. Must not be empty. An unknown or wrong ID is not an error: the API returns 200 with count 0 and widgets []. | Throws HTTP 400 if missing or empty. An unknown ID is not an error (returns 200 with count 0 and widgets []). |
| `placement` | Chooses whether the layout is built for desktop browser screens or mobile phones. | Required. Must be `DESKTOP` or `MOBILE` in uppercase. | Required. Must be `DESKTOP` or `MOBILE` in uppercase. | Throws HTTP 400 if missing, lowercase, or misspelled. |
| `territory` | Delivers state-specific deals and banners across 28 Indian states. | Required. Must be one of the 28 two-letter uppercase state codes (e.g. `AP`, `TN`, `KA`). | Permanently removed. Not required and completely ignored. | On HAATZA: Throws HTTP 400 if missing, lowercase, or unknown. On LITE: Ignored silently and never causes an error. |
| `warehouseId` | Identifies which local dark store supplies the quick-commerce stock. | Not used. Completely ignored. | Required. Must be one of `WAREHOUSE001` through `WAREHOUSE005`. | On LITE: Throws HTTP 400 if missing or unknown. On HAATZA: Ignored silently. |
| `page` | The page number for reading long product lists in chunks. | Optional. Defaults to 1 when limit is provided. | Optional. Defaults to 1 when limit is provided. | Throws HTTP 400 if zero, negative, decimal, text, or duplicated. |
| `limit` | The number of products to show per page in a long widget. | Optional. Defaults to 20 when page is provided (allowed 1 to 50). | Optional. Defaults to 20 when page is provided (allowed 1 to 50). | Throws HTTP 400 if not a number between 1 and 50, or duplicated. |
| `status` (internal filter) | Hides draft or deactivated widgets from the storefront. | Only rows with status set to true are queried. | Only rows with status set to true are queried. | Cannot be overridden by shoppers; inactive rows are excluded by the database query. |
| `effective dates` (internal filter) | Controls when seasonal banners and temporary sales automatically start and stop. | Evaluates today's full date in India time (IST). | Evaluates today's full date in India time (IST). | Handled by the database query; expired or future widgets are excluded. |

---

## 4. Request Flow Diagram

```mermaid
flowchart TD
    Client["Shopper Device (Mobile App / Web)"] -->|"GET /api/dashboard?module=..."| Router["Server HTTP Router"]
    Router --> Pipe["Query Validation Pipe"]
    Pipe -->|"Invalid Parameter"| Err400["HTTP 400 Error Response"]
    Pipe -->|"Valid Query"| Controller["Dashboard Controller"]
    
    Controller --> Service["Dashboard Service"]
    Service --> KeyBuilder["Cache Key Builder"]
    KeyBuilder --> CacheCheck{"Check In-Memory Cache"}
    
    CacheCheck -->|"Cache Hit"| ReturnCached["Return Saved JSON (< 1ms)"]
    CacheCheck -->|"Cache Miss"| InFlight{"Is an identical DB query<br/>already in progress?"}
    
    InFlight -->|"Yes"| SharedPromise["Wait for in-flight DB query to finish"]
    SharedPromise --> ReturnCached
    
    InFlight -->|"No"| DBQuery["Run Single Table Query on PostgreSQL"]
    
    DBQuery --> ModuleBranch{"Check Module"}
    ModuleBranch -->|"HAATZA"| StateFilter["Apply State Code Filter<br/>Exact State beats ALL on duplicate sequence"]
    ModuleBranch -->|"LITE"| WhFilter["Apply Dark Store Warehouse Filter<br/>Keep lowest widget_id on duplicate sequence"]
    
    StateFilter --> CleanWidgets["Format Clean Widgets & Default Nulls"]
    WhFilter --> CleanWidgets
    
    CleanWidgets --> PagingCheck{"Are page or limit params present?"}
    PagingCheck -->|"No"| FullItems["Keep all items in widgets in full"]
    PagingCheck -->|"Yes"| SliceItems{"Does widget have more items than limit?"}
    
    SliceItems -->|"Yes"| DoSlice["Slice items array in memory<br/>Attach pagination metadata"]
    SliceItems -->|"No"| KeepSmall["Keep widget items in full without pagination metadata"]
    
    DoSlice --> SaveCache["Save final envelope to cache (300s TTL)"]
    KeepSmall --> SaveCache
    FullItems --> SaveCache
    
    SaveCache --> HTTP200["Send HTTP 200 OK Response"]
```

---

## 5. Main Logic, Function by Function

This section presents the code of every core function in the exact order a customer request travels through the server.

### customerDashboardQuerySchema
receives the raw URL query string from the validation pipe, passes the validated and cleaned parameter object to the controller
```typescript
// [shortened]
export const customerDashboardQuerySchema = z
  .object({
    module: z.string().trim().optional(),
    categoryId: z.string().trim().optional(),
    category_id: z.string().trim().optional(),
    territory: z.string().trim().optional(),
    placement: z.string().trim().optional(),
    warehouseId: z.string().trim().optional(),
    warehouse_id: z.string().trim().optional(),
    raw: z.union([z.boolean(), z.string().transform((v) => v.toLowerCase() === 'true' || v === '1')]).optional(),
    limit: z.any().optional(),
    page: z.any().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.raw) return;
    const rawMod = (data.module || '').trim();
    if (!rawMod) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['module'], message: "module is required. Allowed values: 'HAATZA', 'LITE'" });
      return;
    }
    const mod = rawMod.toUpperCase();
    if (mod !== 'HAATZA' && mod !== 'LITE') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['module'], message: `module must be either 'HAATZA' or 'LITE'. Received: '${data.module}'` });
      return;
    }
    const plc = (data.placement || '').trim();
    if (!plc) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['placement'], message: "placement is required. Allowed values: 'DESKTOP', 'MOBILE'" });
    } else if (!isAllowedPlacement(plc)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['placement'], message: `placement must be either 'DESKTOP' or 'MOBILE'. Received: '${data.placement}'` });
    }
    const catId = (data.categoryId || data.category_id || '').trim();
    if (!catId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['categoryId'], message: 'categoryId is required and must not be empty' });
    }
    if (mod === 'HAATZA') {
      const rawTerr = data.territory;
      if (!rawTerr || rawTerr.trim().length === 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['territory'], message: 'territory is required. Must be one of the 28 supported Indian state codes.' });
      } else if (rawTerr.trim() !== rawTerr || !isIndianStateCode(rawTerr.trim())) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['territory'], message: `territory must be a valid 2-letter uppercase Indian state code. Received: '${rawTerr}'` });
      }
    }
    if (mod === 'LITE') {
      const whId = (data.warehouseId || data.warehouse_id || '').trim();
      if (!whId) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['warehouseId'], message: 'warehouseId is required for LITE module' });
      } else if (!isLiteWarehouseId(whId)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['warehouseId'], message: `warehouseId must be one of: ${LITE_WAREHOUSES.join(', ')}. Received: '${whId}'` });
      }
    }
    if (data.page !== undefined || data.limit !== undefined) {
      try {
        validatePaginationParams(data.page, data.limit);
      } catch (err: any) {
        const errorPath = err.message.toLowerCase().includes('limit') ? 'limit' : 'page';
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [errorPath], message: err.message });
      }
    }
  });
```
Inspects all incoming query parameters and rejects missing fields, lowercase values, and misspelled inputs with clear error messages.
Guarantees that bad or incomplete requests are stopped immediately before touching the cache or database.

---

### isIndianStateCode
receives a candidate state string from the query validator, passes a true or false answer to the schema
```typescript
export function isIndianStateCode(val: unknown): val is IndianStateCode {
  return typeof val === 'string' && (INDIAN_STATE_CODES as readonly string[]).includes(val);
}
```
Checks if the given text matches one of the 28 official two-letter uppercase Indian state codes.
Prevents invalid territories, numbers, and lowercase state abbreviations from being accepted on HAATZA requests.

---

### isLiteWarehouseId
receives a candidate warehouse string from the query validator, passes a true or false answer to the schema
```typescript
export function isLiteWarehouseId(val: unknown): val is LiteWarehouseId {
  return typeof val === 'string' && (LITE_WAREHOUSES as readonly string[]).includes(val);
}
```
Checks if the given text matches one of the 5 allowed dark store identifiers from `WAREHOUSE001` to `WAREHOUSE005`.
Guarantees that quick-commerce requests only ask for inventory from real, configured fulfillment centers.

---

### validatePaginationParams
receives raw page and limit values from the schema or service, passes clean integer numbers or an empty object to the caller
```typescript
// [shortened]
export function validatePaginationParams(rawPage: any, rawLimit: any): { page?: number; limit?: number } {
  if (Array.isArray(rawPage)) throw new BadRequestException('page parameter cannot be duplicated');
  if (Array.isArray(rawLimit)) throw new BadRequestException('limit parameter cannot be duplicated');

  const hasPage = rawPage !== undefined && rawPage !== null && String(rawPage).trim() !== '';
  const hasLimit = rawLimit !== undefined && rawLimit !== null && String(rawLimit).trim() !== '';

  if (rawPage !== undefined && !hasPage) throw new BadRequestException('page must be an integer >= 1');
  if (rawLimit !== undefined && !hasLimit) throw new BadRequestException('limit must be an integer between 1 and 50');

  if (!hasPage && !hasLimit) return {};

  let pageNum: number = PAGINATION_DEFAULTS.DEFAULT_PAGE;
  if (hasPage) {
    if (typeof rawPage === 'number') {
      if (!Number.isInteger(rawPage) || rawPage < 1) throw new BadRequestException('page must be an integer >= 1');
      pageNum = rawPage;
    } else if (typeof rawPage === 'string') {
      const trimmed = rawPage.trim();
      if (!/^[1-9]\d*$/.test(trimmed)) throw new BadRequestException('page must be an integer >= 1');
      pageNum = parseInt(trimmed, 10);
    } else {
      throw new BadRequestException('page must be an integer >= 1');
    }
  }

  let limitNum: number = PAGINATION_DEFAULTS.DEFAULT_LIMIT;
  if (hasLimit) {
    if (typeof rawLimit === 'number') {
      if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 50) {
        throw new BadRequestException('limit must be an integer between 1 and 50');
      }
      limitNum = rawLimit;
    } else if (typeof rawLimit === 'string') {
      const trimmed = rawLimit.trim();
      if (!/^[1-9]\d*$/.test(trimmed)) throw new BadRequestException('limit must be an integer between 1 and 50');
      limitNum = parseInt(trimmed, 10);
      if (limitNum < 1 || limitNum > 50) throw new BadRequestException('limit must be an integer between 1 and 50');
    } else {
      throw new BadRequestException('limit must be an integer between 1 and 50');
    }
  }

  return { page: pageNum, limit: limitNum };
}
```
Verifies that page numbers are positive whole numbers and that limits stay within 1 to 50 items.
Returns an empty object if neither parameter was sent so the endpoint knows to run in unpaginated mode.

---

### getCustomerDashboard
receives the validated query object from the controller, passes the final response envelope back to the controller
```typescript
// [shortened]
async getCustomerDashboard(query: DashboardQueryDto): Promise<CustomerDashboardResponse> {
  const rawModule = (query.module || '').trim().toUpperCase();
  if (rawModule !== 'HAATZA' && rawModule !== 'LITE') {
    throw new BadRequestException(`module must be either 'HAATZA' or 'LITE'. Received: '${query.module}'`);
  }
  const categoryId = (query.categoryId || (query as any).category_id || '').trim();
  if (!categoryId) throw new BadRequestException('categoryId is required and must not be empty');

  const territory = (query.territory || '').trim();
  if (rawModule === 'HAATZA' && (!territory || !isIndianStateCode(territory))) {
    throw new BadRequestException(`territory is required and must be a valid 2-letter uppercase Indian state code. Received: '${query.territory}'`);
  }
  const placement = (query.placement || '').trim();
  if (!placement || !isAllowedPlacement(placement)) {
    throw new BadRequestException(`placement is required and must be either 'DESKTOP' or 'MOBILE'. Received: '${query.placement}'`);
  }
  const warehouseId = (query.warehouseId || (query as any).warehouse_id || '').trim();
  if (rawModule === 'LITE' && !warehouseId) throw new BadRequestException('warehouseId is required for LITE module');

  const pagination = validatePaginationParams(query.page, query.limit);
  const cacheKey = this.cacheService.buildKey(rawModule, placement, categoryId, rawModule === 'HAATZA' ? territory : undefined, warehouseId, pagination.page, pagination.limit);

  return this.cacheService.getOrSet(cacheKey, async () => {
    // [Database query, deduplication, formatting]
    return formatDashboardResponse(rawModule, categoryId, rawModule === 'HAATZA' ? territory : undefined, deduplicatedRecords, warehouseId, pagination.page, pagination.limit);
  });
}
```
Coordinates the entire customer request by running guard checks, asking the cache for saved data, and querying the database on a miss.
Serves as the central manager that ties parameters, caching, database retrieval, deduplication, and formatting together.

---

### buildKey
receives module, placement, category, territory, warehouse, and page details from the service, passes a unique cache key string to the cache service
```typescript
public buildKey(
  module: string,
  placement: string,
  categoryId: string,
  territory?: string,
  warehouseId?: string,
  page?: number,
  limit?: number,
): string {
  const mod = module.toUpperCase().trim();
  const plc = (placement || '').toUpperCase().trim();
  const cat = categoryId.trim();
  const hasPagination = page !== undefined || limit !== undefined;
  const paginationSuffix = hasPagination
    ? `:p${page && page >= 1 ? page : 1}:l${limit && limit >= 1 ? limit : 20}`
    : '';
  if (mod === 'LITE') {
    const wh = (warehouseId || '').trim();
    return `dashboard:LITE:${plc}:${cat}:${wh}${paginationSuffix}`;
  }
  const ter = (territory || '').trim();
  return `dashboard:HAATZA:${plc}:${cat}:${ter}${paginationSuffix}`;
}
```
Constructs a clear, separated text label representing the exact customer view being requested.
Prevents different stores, mobile screens, states, warehouses, and page numbers from accidentally sharing the same cached response.

---

### getOrSet
receives a cache key and a database loader function from the service, passes the finished response back to the service
```typescript
public async getOrSet<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const cached = this.get<T>(key);
  if (cached !== null) {
    return cached;
  }

  if (this.inFlight.has(key)) {
    return this.inFlight.get(key) as Promise<T>;
  }

  const promise = (async () => {
    try {
      const data = await loader();
      this.set(key, data);
      return data;
    } finally {
      this.inFlight.delete(key);
    }
  })();

  this.inFlight.set(key, promise);
  return promise;
}
```
Looks up the data in memory and immediately returns it on a hit, or executes the database loader function on a miss.
Shares a single pending database lookup among concurrent requests so that dozens of simultaneous shoppers do not overload the database.

---

### get
receives a cache key string from getOrSet, passes the stored object or null back to getOrSet
```typescript
public get<T>(key: string): T | null {
  const entry = this.cache.get(key);
  if (!entry) {
    return null;
  }
  if (Date.now() > entry.expiresAt) {
    this.cache.delete(key);
    return null;
  }
  this.cache.delete(key);
  this.cache.set(key, entry);
  return entry.data as T;
}
```
Retrieves an entry from the internal memory table and checks whether its 5-minute lifespan has expired.
Moves the accessed item to the end of the list so frequently requested screens stay in memory.

---

### set
receives a cache key, response payload, and optional lifespan from getOrSet, passes nothing to the caller
```typescript
public set<T>(key: string, data: T, customTtlMs?: number): void {
  if (this.cache.has(key)) {
    this.cache.delete(key);
  } else if (this.cache.size >= this.maxEntries) {
    const lruKey = this.cache.keys().next().value;
    if (lruKey !== undefined) {
      this.cache.delete(lruKey);
    }
  }
  const expiresAt = Date.now() + (customTtlMs ?? this.ttlMs);
  this.cache.set(key, { data, expiresAt });
}
```
Stores freshly loaded dashboard responses in memory with a timestamp 300 seconds into the future.
Deletes the oldest, least-frequently-used entry when the cache reaches its maximum capacity of 500 items.

---

### India-time day boundaries
receives the current server time from the system clock, passes the start and end of today in India Standard Time to the database filter
```typescript
const now = new Date();
const utcMillis = now.getTime() + now.getTimezoneOffset() * 60000;
const istMillis = utcMillis + 5.5 * 3600000;
const istDate = new Date(istMillis);

const startOfTodayIst = new Date(
  Date.UTC(istDate.getUTCFullYear(), istDate.getUTCMonth(), istDate.getUTCDate(), 0, 0, 0, 0) -
    5.5 * 3600000,
);
const endOfTodayIst = new Date(
  Date.UTC(istDate.getUTCFullYear(), istDate.getUTCMonth(), istDate.getUTCDate(), 23, 59, 59, 999) -
    5.5 * 3600000,
);
```
Calculates midnight to 23:59:59.999 of the current calendar day according to Indian clocks (UTC+05:30).
Ensures that promotional campaigns start and end precisely when expected in India, regardless of where the cloud server is hosted.

---

### Territory Selection Where Exact State Beats ALL
receives database rows for HAATZA from the database query, passes deduplicated rows to the sorter
```typescript
const existing = selectedMap.get(record.sequence);
if (!existing) {
  selectedMap.set(record.sequence, record);
} else if (rawModule === 'HAATZA') {
  if (record.territory === territory && existing.territory !== territory) {
    selectedMap.set(record.sequence, record);
  }
}
```
Compares widgets that have the same sequence number and prioritizes a state-specific row over the national default row.
Allows regional banners (like a festival promotion for Tamil Nadu) to override national banners automatically for that position.

---

### LITE Duplicate Handling
receives database rows for LITE from the database query, passes deduplicated rows to the sorter
```typescript
if (record.widgetId.localeCompare(existing.widgetId) < 0) {
  selectedMap.set(record.sequence, record);
}
```
Checks if two rows in a dark store share the exact same sequence position and keeps only the row whose ID comes first alphabetically.
Prevents duplicate widgets from appearing on quick-commerce screens if two rows share the same sequence in the database.

---

### formatDashboardResponse
receives deduplicated records and query settings from the service, passes the complete customer response envelope to the service
```typescript
// [shortened]
export function formatDashboardResponse(
  module: string,
  categoryId: string,
  territory: string | undefined,
  rawWidgets: any[],
  warehouseId?: string,
  page?: number,
  limit?: number,
): CustomerDashboardResponse {
  const cleanWidgets: CleanDashboardWidget[] = rawWidgets.map(formatCleanWidget);
  cleanWidgets.sort((a, b) => a.sequence - b.sequence || a.widget_id.localeCompare(b.widget_id));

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
        widget.items = slicedItems;
        widget.pagination = {
          page: effectivePage,
          limit: effectiveLimit,
          total_items: totalItems,
          total_pages: totalPages,
          returned: slicedItems.length,
          has_next: effectivePage < totalPages,
          has_prev: effectivePage > 1,
        };
      }
    }
  }

  const rawMod = module.toUpperCase();
  if (rawMod === 'LITE') {
    return { success: true, module: 'LITE', categoryId: categoryId || '', warehouseId: warehouseId || '', count: cleanWidgets.length, widgets: cleanWidgets };
  }
  return { success: true, module: 'HAATZA', categoryId: categoryId || '', territory: territory || '', count: cleanWidgets.length, widgets: cleanWidgets };
}
```
Sorts clean widgets by sequence ascending, slices items if pagination is active, and wraps everything into the final response JSON.
Produces the official customer response envelope with either `territory` (for HAATZA) or `warehouseId` (for LITE).

---

### formatCleanWidget
receives one raw database row from the response formatter, passes a clean widget object without internal database columns to the formatter
```typescript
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

  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const itemType = getWidgetItemType(widgetName);
  const formattedItems = rawItems.map((item: any) => formatWidgetItem(item, itemType));

  return {
    widget_id: widgetId,
    widget_name: widgetName,
    sequence,
    widget_redirect_to: widgetRedirectTo,
    redirect_category_id: redirectCategoryId,
    redirect_product_id: redirectProductId,
    items: formattedItems,
  };
}
```
Strips internal database columns (like created dates, admin names, and placement flags) while ensuring widget titles and redirect targets are valid.
Passes all nested items through the item cleaner so every card inside the widget is safe for mobile apps to read.

---

### getWidgetItemType
receives the widget name string from the widget cleaner, passes the item schema type name to the widget cleaner
```typescript
export function getWidgetItemType(widgetName: string): WidgetItemType {
  const trimmed = (widgetName || '').trim();
  if (WIDGET_NAME_TO_TYPE[trimmed]) {
    return WIDGET_NAME_TO_TYPE[trimmed];
  }

  const lower = trimmed.toLowerCase();
  if (lower.includes('category') || lower.includes('categories')) {
    return 'CATEGORY_TILE';
  }
  if (lower.includes('banner')) {
    return 'BANNER';
  }
  return 'PRODUCT';
}
```
Determines whether a widget's cards represent promotional banners, category shortcuts, or products based on its name.
Tells the item cleaner which set of field rules and default values to use when formatting cards.

---

### formatWidgetItem
receives an unverified card object and its item type from the widget cleaner, passes a standardized card object to the widget cleaner
```typescript
// [shortened]
export function formatWidgetItem(item: any, itemType: WidgetItemType): any {
  if (!item || typeof item !== 'object') return item;
  const formatted: Record<string, any> = { ...item };

  if (itemType === 'BANNER') {
    formatted.banner_image = normalizeString(formatted.banner_image ?? formatted.bannerImage ?? formatted.imageUrl ?? formatted.image, FIELD_DEFAULTS.BANNER_ITEM.banner_image);
    formatted.title = normalizeString(formatted.title, FIELD_DEFAULTS.BANNER_ITEM.title);
    formatted.content = normalizeString(formatted.content ?? formatted.subtitle, FIELD_DEFAULTS.BANNER_ITEM.content);
    formatted.redirect_category_id = normalizeString(formatted.redirect_category_id ?? formatted.redirectCategoryId, FIELD_DEFAULTS.BANNER_ITEM.redirect_category_id);
    formatted.redirect_url = normalizeString(formatted.redirect_url ?? formatted.redirectUrl, FIELD_DEFAULTS.BANNER_ITEM.redirect_url);
  } else if (itemType === 'CATEGORY_TILE') {
    formatted.category_name = normalizeString(formatted.category_name ?? formatted.categoryName ?? formatted.name, FIELD_DEFAULTS.CATEGORY_TILE.category_name);
    formatted.category_image = normalizeString(formatted.category_image ?? formatted.categoryImage ?? formatted.image, FIELD_DEFAULTS.CATEGORY_TILE.category_image);
    formatted.category_id = normalizeString(formatted.category_id ?? formatted.categoryId ?? formatted.id, FIELD_DEFAULTS.CATEGORY_TILE.category_id);
  } else if (itemType === 'PRODUCT') {
    formatted.product_id = normalizeString(formatted.product_id ?? formatted.productId ?? formatted.id, FIELD_DEFAULTS.PRODUCT_ITEM.product_id);
    formatted.product_title = normalizeString(formatted.product_title ?? formatted.productTitle ?? formatted.productName ?? formatted.name, FIELD_DEFAULTS.PRODUCT_ITEM.product_title);
    formatted.product_image = normalizeString(formatted.product_image ?? formatted.productImage ?? formatted.productCoverImage ?? formatted.image, FIELD_DEFAULTS.PRODUCT_ITEM.product_image);
    formatted.category_id = normalizeString(formatted.category_id ?? formatted.categoryId, FIELD_DEFAULTS.PRODUCT_ITEM.category_id);
    formatted.mrp = normalizeDecimal(formatted.mrp, FIELD_DEFAULTS.PRODUCT_ITEM.mrp);
    formatted.discount_price = normalizeDecimal(formatted.discount_price ?? formatted.discountPrice ?? formatted.onSalePrice ?? formatted.price, FIELD_DEFAULTS.PRODUCT_ITEM.discount_price);
    formatted.discount_percentage = normalizeInt(formatted.discount_percentage ?? formatted.discountPercentage ?? formatted.discount, FIELD_DEFAULTS.PRODUCT_ITEM.discount_percentage);
    formatted.is_add_to_cart = normalizeBoolean(formatted.is_add_to_cart ?? formatted.isAddToCart, FIELD_DEFAULTS.PRODUCT_ITEM.is_add_to_cart);
  }

  for (const [k, v] of Object.entries(formatted)) {
    if (v === null || v === undefined) formatted[k] = '';
  }
  return formatted;
}
```
Checks every property on an item card, converts numbers and booleans safely, and substitutes default values for null or missing fields.
Guarantees that missing images, prices, or titles never crash mobile applications when rendering cards.

---

### Pagination Slicing
receives clean widgets and requested page and limit numbers from the response formatter, passes sliced widgets with pagination info to the response envelope
```typescript
const totalItems = widget.items.length;
if (totalItems > effectiveLimit) {
  const totalPages = Math.ceil(totalItems / effectiveLimit);
  const slicedItems = widget.items.slice(start, end);
  widget.items = slicedItems;
  widget.pagination = {
    page: effectivePage,
    limit: effectiveLimit,
    total_items: totalItems,
    total_pages: totalPages,
    returned: slicedItems.length,
    has_next: effectivePage < totalPages,
    has_prev: effectivePage > 1,
  };
}
```
Extracts a small window of items from long widgets using simple start and end array indexes.
Attaches page count, total items, and navigation flags so mobile apps know when to fetch the next page.

---

### Admin-only raw mode (not part of the customer flow)
receives the HTTP request object from the controller, passes nothing or throws an authorization error to the caller
```typescript
  private validateAdminAccess(req: Request): void {
    const adminKey = req.headers['x-admin-key'] as string;
    const authHeader = req.headers['authorization'] as string;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.substring(7).trim() : null;
    const providedKey = (adminKey || bearerToken || '').trim();

    const expectedKey = (process.env.ADMIN_API_KEY || '').trim();
    if (!expectedKey) {
      throw new ForbiddenException('Admin access is disabled');
    }

    if (!providedKey) {
      throw new UnauthorizedException('Admin API key required');
    }

    const providedBuf = Buffer.from(providedKey);
    const expectedBuf = Buffer.from(expectedKey);

    if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      throw new ForbiddenException('Invalid admin credentials');
    }
  }
```
Checks whether the requester supplied the secret administrator API key using a safe comparison that prevents timing attacks.
Allows backend administrators to request raw unformatted records when the optional `raw=true` parameter is passed.

---

## 6. The Database Query

The Dashboard API is completely read-only. It never executes `INSERT`, `UPDATE`, `DELETE`, or table alterations when serving this endpoint.

### 6.1 Prisma Query Code
```typescript
const where: any = {
  module: { equals: rawModule, mode: 'insensitive' },
  categoryId: { equals: categoryId },
  placement: { equals: placement },
  status: true,
  effectiveFrom: { lte: endOfTodayIst },
  effectiveTo: { gte: startOfTodayIst },
};

if (rawModule === 'HAATZA') {
  where.territory = { in: [territory, 'ALL'] };
} else if (rawModule === 'LITE') {
  where.warehouseId = { equals: warehouseId };
}

const records = await this.prisma.dashboard.findMany({
  where,
  orderBy: [
    { sequence: 'asc' },
    { widgetId: 'asc' },
  ],
});
```

### 6.2 Representative SQL Query: HAATZA
```sql
SELECT 
    widget_id, widget_name, widget_redirect_to, placement, sequence, 
    territory, items, product_id, category_id, warehouse_id, 
    redirect_category_id, redirect_product_id, effective_from, 
    effective_to, status, module, created_by, updated_by, 
    created_at, updated_at
FROM public.dashboard
WHERE 
    LOWER(module) = LOWER('HAATZA')
    -- Matches only widgets belonging to the requested category
    AND category_id = 'c4000000-0000-4000-8000-000000000101'
    -- Filters for desktop or mobile screens specifically
    AND placement = 'DESKTOP'
    -- Excludes draft or inactive widgets
    AND status = true
    -- Excludes widgets that have not yet reached their start date
    AND effective_from <= '2026-11-26 18:29:59.999+00'::timestamptz
    -- Excludes widgets that have already expired
    AND effective_to >= '2026-11-25 18:30:00.000+00'::timestamptz
    -- Fetches both the shopper's state widgets and national default widgets
    AND territory IN ('TN', 'ALL')
ORDER BY 
    sequence ASC, 
    widget_id ASC;
```

### 6.3 Representative SQL Query: LITE
```sql
SELECT 
    widget_id, widget_name, widget_redirect_to, placement, sequence, 
    territory, items, product_id, category_id, warehouse_id, 
    redirect_category_id, redirect_product_id, effective_from, 
    effective_to, status, module, created_by, updated_by, 
    created_at, updated_at
FROM public.dashboard
WHERE 
    LOWER(module) = LOWER('LITE')
    -- Matches only widgets belonging to the requested quick-commerce category
    AND category_id = 'c4000000-0000-4000-8000-000000000203'
    -- Filters for desktop or mobile screens specifically
    AND placement = 'DESKTOP'
    -- Excludes draft or inactive widgets
    AND status = true
    -- Excludes widgets that have not yet reached their start date
    AND effective_from <= '2026-11-26 18:29:59.999+00'::timestamptz
    -- Excludes widgets that have already expired
    AND effective_to >= '2026-11-25 18:30:00.000+00'::timestamptz
    -- Matches only stock belonging to the shopper's assigned dark store
    AND warehouse_id = 'WAREHOUSE001'
ORDER BY 
    sequence ASC, 
    widget_id ASC;
```

---

## 7. Success Responses

The following examples were captured directly from a real local server connected to the database.

### 7.1 HAATZA Category 101 with Territory TN (`territory=TN&placement=DESKTOP`)
`GET /api/dashboard?module=HAATZA&categoryId=c4000000-0000-4000-8000-000000000101&territory=TN&placement=DESKTOP`
Status: **200 OK**
*(Showing the first 2 widgets; count is 16; 14 remaining widgets omitted for brevity)*
```json
{
  "success": true,
  "module": "HAATZA",
  "categoryId": "c4000000-0000-4000-8000-000000000101",
  "territory": "TN",
  "count": 16,
  "widgets": [
    {
      "widget_id": "w0001",
      "widget_name": "Hero Banner",
      "sequence": 1,
      "widget_redirect_to": "NONE",
      "redirect_category_id": "",
      "redirect_product_id": "",
      "items": [
        {
          "title": "Festive Autumn Men's Collection",
          "content": "Kurtas, Nehru Jackets & Casual Shirts at up to 60% off",
          "banner_image": "https://images.unsplash.com/photo-1490578474895-699cd4e2cf59?auto=format&fit=crop&w=600&q=80",
          "redirect_url": "",
          "redirect_category_id": "c4000000-0000-4000-8000-000000000102"
        },
        {
          "title": "Flagship 5G Smartphones Carnival",
          "content": "Exchange bonus up to ₹5,000 on OnePlus, Samsung & Apple",
          "banner_image": "https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?auto=format&fit=crop&w=600&q=80",
          "redirect_url": "",
          "redirect_category_id": "c4000000-0000-4000-8000-000000000114"
        },
        {
          "title": "Premium Audio & Electronics Fest",
          "content": "Studio Headphones, Laptops & Smart Wearables from ₹999",
          "banner_image": "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=600&q=80",
          "redirect_url": "",
          "redirect_category_id": "c4000000-0000-4000-8000-000000000104"
        }
      ]
    },
    {
      "widget_id": "w0002",
      "widget_name": "Offers Banner",
      "sequence": 2,
      "widget_redirect_to": "OFFERS",
      "redirect_category_id": "",
      "redirect_product_id": "",
      "items": [
        {
          "title": "Flat 50% Cashback on First Order via PhonePe",
          "content": "Use code PHONEPE50 on payments above ₹499 (T&C Apply)",
          "banner_image": "https://images.unsplash.com/photo-1556742044-3c52d6e88c62?auto=format&fit=crop&w=600&q=80",
          "redirect_url": "",
          "redirect_category_id": "c4000000-0000-4000-8000-000000000101"
        },
        {
          "title": "10% Instant Bank Discount with Credit Cards",
          "content": "Instant ₹1,500 savings on HDFC, SBI & ICICI Cards",
          "banner_image": "https://images.unsplash.com/photo-1556742111-a301076d9d18?auto=format&fit=crop&w=600&q=80",
          "redirect_url": "",
          "redirect_category_id": "c4000000-0000-4000-8000-000000000101"
        },
        {
          "title": "Mega Festive Dhamaka Sale is Live",
          "content": "Up to 75% Off across Electronics, Fashion & Home",
          "banner_image": "https://images.unsplash.com/photo-1607082348824-0a96f2a4b9da?auto=format&fit=crop&w=600&q=80",
          "redirect_url": "",
          "redirect_category_id": "c4000000-0000-4000-8000-000000000101"
        }
      ]
    }
    // ... [14 remaining widgets w0003 through w0016 are returned in the response]
  ]
}
```

### 7.2 LITE Category 203 WAREHOUSE001 with Pagination (`page=1&limit=20`)
`GET /api/dashboard?module=LITE&categoryId=c4000000-0000-4000-8000-000000000203&warehouseId=WAREHOUSE001&placement=DESKTOP&page=1&limit=20`
Status: **200 OK**
*(Showing Hero Banner in full, the first 2 products of Category Products, and the pagination object)*
```json
{
  "success": true,
  "module": "LITE",
  "categoryId": "c4000000-0000-4000-8000-000000000203",
  "warehouseId": "WAREHOUSE001",
  "count": 2,
  "widgets": [
    {
      "widget_id": "w0179",
      "widget_name": "Hero Banner",
      "sequence": 1,
      "widget_redirect_to": "NONE",
      "redirect_category_id": "",
      "redirect_product_id": "",
      "items": [
        {
          "title": "Start Your Day with Fresh Breakfast",
          "content": "Shop your favourite breakfast essentials in one place",
          "banner_image": "https://i.pinimg.com/736x/74/07/fa/7407faebaf32aa8c177be37cde62a142.jpg",
          "redirect_url": "",
          "redirect_category_id": "c4000000-0000-4000-8000-000000000203"
        },
        {
          "title": "Everyday Dairy Essentials",
          "content": "Fresh milk, curd, butter and more for your daily needs",
          "banner_image": "https://brownliving.in/cdn/shop/articles/daily-essentials-for-plastic-free-living-658203.jpg?v=1748069880",
          "redirect_url": "",
          "redirect_category_id": "c4000000-0000-4000-8000-000000000203"
        }
      ]
    },
    {
      "widget_id": "w0180",
      "widget_name": "Category Products",
      "sequence": 2,
      "widget_redirect_to": "NONE",
      "redirect_category_id": "",
      "redirect_product_id": "",
      "items": [
        {
          "mrp": 60,
          "product_id": "lp-2001",
          "category_id": "c4000000-0000-4000-8000-000000000203",
          "product_image": "https://rethinkrural.raydientrural.com/hubfs/Blog_Photos/Rural_Life/Food/Uses_for_milk_lead.jpg",
          "product_title": "Fresh Milk 500ml",
          "discount_price": 55,
          "is_add_to_cart": true,
          "discount_percentage": 8
        },
        {
          "mrp": 50,
          "product_id": "lp-2002",
          "category_id": "c4000000-0000-4000-8000-000000000203",
          "product_image": "https://cdn.grofers.com/cdn-cgi/image/f=auto,fit=scale-down,q=70,metadata=none,w=1080/da/cms-assets/cms/product/a538dae1-f4a3-49c9-aaf0-586b2855f825.png?bg_token=color.background.quaternary",
          "product_title": "Toned Milk 500ml",
          "discount_price": 45,
          "is_add_to_cart": true,
          "discount_percentage": 10
        }
        // ... [18 more products returned in page 1 slice, indices 2 to 19]
      ],
      "pagination": {
        "page": 1,
        "limit": 20,
        "total_items": 30,
        "total_pages": 2,
        "returned": 20,
        "has_next": true,
        "has_prev": false
      }
    }
  ]
}
```

### 7.3 LITE Category 201 with No Page Sent (Unpaginated)
`GET /api/dashboard?module=LITE&categoryId=c4000000-0000-4000-8000-000000000201&warehouseId=WAREHOUSE001&placement=DESKTOP`
Status: **200 OK**
*(Showing the first item of each of the 7 widgets)*
Notice that the four older widgets of LITE 201 (Hero Banner, Live Automated Dispatch Belt, Promo Banner, and Offer Banner) use a different banner link style with relative paths (such as `/offers` or `/lite/delivery-info` in `redirect_url`) and an empty `redirect_category_id`, whereas newer banners populate `redirect_category_id`; client applications should support both link styles.
```json
{
  "success": true,
  "module": "LITE",
  "categoryId": "c4000000-0000-4000-8000-000000000201",
  "warehouseId": "WAREHOUSE001",
  "count": 7,
  "widgets": [
    {
      "widget_id": "w0170",
      "widget_name": "Hero Banner",
      "sequence": 1,
      "widget_redirect_to": "NONE",
      "redirect_category_id": "",
      "redirect_product_id": "",
      "items": [
        {
          "title": "Groceries Delivered in 10 Minutes",
          "content": "Fresh farm veggies, milk, fruits & daily staples at wholesale prices",
          "banner_image": "https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=1200&q=80",
          "redirect_url": "/lite/category/c4000000-0000-4000-8000-000000000201",
          "redirect_category_id": ""
        }
        // ... [remaining items in widget w0170]
      ]
    },
    {
      "widget_id": "w0171",
      "widget_name": "Everyday Essentials",
      "sequence": 2,
      "widget_redirect_to": "NONE",
      "redirect_category_id": "",
      "redirect_product_id": "",
      "items": [
        {
          "mrp": 66,
          "product_id": "lp-3001",
          "category_id": "c4000000-0000-4000-8000-000000000203",
          "product_image": "https://upload.wikimedia.org/wikipedia/commons/0/0e/Milk_glass.jpg",
          "product_title": "Toned Milk 1L",
          "discount_price": 60,
          "is_add_to_cart": true,
          "discount_percentage": 9
        }
        // ... [remaining items in widget w0171]
      ]
    },
    {
      "widget_id": "w0172",
      "widget_name": "Live Automated Dispatch Belt",
      "sequence": 3,
      "widget_redirect_to": "NONE",
      "redirect_category_id": "",
      "redirect_product_id": "",
      "items": [
        {
          "title": "HAATZA Lite Express Delivery Hub",
          "content": "Automated packing and rapid 10-minute neighbourhood dispatch",
          "banner_image": "https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?auto=format&fit=crop&w=1200&q=80",
          "redirect_url": "/lite/delivery-info",
          "redirect_category_id": ""
        }
        // ... [remaining items in widget w0172]
      ]
    },
    {
      "widget_id": "w0173",
      "widget_name": "Promo Banner",
      "sequence": 4,
      "widget_redirect_to": "NONE",
      "redirect_category_id": "",
      "redirect_product_id": "",
      "items": [
        {
          "title": "Promo Banner",
          "content": "Curated offers for Haatza LITE",
          "banner_image": "https://images.unsplash.com/photo-1607082348824-0a96f2a4b9da?auto=format&fit=crop&w=1200&q=80",
          "redirect_url": "/offers",
          "redirect_category_id": ""
        }
        // ... [remaining items in widget w0173]
      ]
    },
    {
      "widget_id": "w0174",
      "widget_name": "Offer Banner",
      "sequence": 5,
      "widget_redirect_to": "NONE",
      "redirect_category_id": "",
      "redirect_product_id": "",
      "items": [
        {
          "title": "Offer Banner",
          "content": "Curated offers for Haatza LITE",
          "banner_image": "https://images.unsplash.com/photo-1607082348824-0a96f2a4b9da?auto=format&fit=crop&w=1200&q=80",
          "redirect_url": "/offers",
          "redirect_category_id": ""
        }
        // ... [remaining items in widget w0174]
      ]
    },
    {
      "widget_id": "w0175",
      "widget_name": "Fresh Fruits and Daily Greens",
      "sequence": 6,
      "widget_redirect_to": "NONE",
      "redirect_category_id": "",
      "redirect_product_id": "",
      "items": [
        {
          "mrp": 50,
          "product_id": "lp-3011",
          "category_id": "c4000000-0000-4000-8000-000000000202",
          "product_image": "https://upload.wikimedia.org/wikipedia/commons/8/8a/Banana-Single.jpg",
          "product_title": "Robusta Bananas 6 pcs",
          "discount_price": 42,
          "is_add_to_cart": true,
          "discount_percentage": 16
        }
        // ... [remaining items in widget w0175]
      ]
    },
    {
      "widget_id": "w0176",
      "widget_name": "Household Cleaning and Hygiene",
      "sequence": 7,
      "widget_redirect_to": "NONE",
      "redirect_category_id": "",
      "redirect_product_id": "",
      "items": [
        {
          "mrp": 110,
          "product_id": "lp-3021",
          "category_id": "c4000000-0000-4000-8000-000000000205",
          "product_image": "https://images.unsplash.com/photo-1585421514738-01798e348b17?auto=format&fit=crop&w=600&q=80",
          "product_title": "Dishwash Liquid 500ml",
          "discount_price": 95,
          "is_add_to_cart": true,
          "discount_percentage": 14
        }
        // ... [remaining items in widget w0176]
      ]
    }
  ]
}
```

### 7.4 Empty Result for an Unknown Category ID
`GET /api/dashboard?module=HAATZA&categoryId=c4000000-0000-4000-8000-999999999999&territory=TN&placement=DESKTOP`
Status: **200 OK**
```json
{
  "success": true,
  "module": "HAATZA",
  "categoryId": "c4000000-0000-4000-8000-999999999999",
  "territory": "TN",
  "count": 0,
  "widgets": []
}
```

### 7.5 Meaning of Every Field
- `success` (Boolean): Always `true` on successful execution.
- `module` (String): The retail platform that answered (`"HAATZA"` or `"LITE"`).
- `categoryId` (String): The category identifier that was queried.
- `territory` (String): Present only on HAATZA responses; indicates which state code was applied.
- `warehouseId` (String): Present only on LITE responses; indicates which dark store provided the catalog.
- `count` (Number): The total number of widgets returned in the `widgets` list.
- `widgets` (Array): The ordered list of screen sections:
  - `widget_id`: Unique row ID in the database table.
  - `widget_name`: Title of the visual section.
  - `sequence`: Top-to-bottom display position on screen.
  - `widget_redirect_to`: Header action button target (`"NONE"`, `"OFFERS"`).
  - `redirect_category_id`: Target category if clicking the section header navigates to a category.
  - `redirect_product_id`: Target product if clicking the section header navigates to a product.
  - `items`: The array of visual cards inside this section.
  - `pagination` (Object, Optional): Present only when pagination is requested and the widget has more items than the limit. Contains `page`, `limit`, `total_items`, `total_pages`, `returned`, `has_next`, and `has_prev`.

---

## 8. Failure Responses

The following exact status codes and JSON bodies were captured directly from real local calls to the running service.

### 8.1 Missing module
Query: `?categoryId=c4000000-0000-4000-8000-000000000101&territory=TN&placement=DESKTOP`
Status: **400 Bad Request**
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "module",
      "message": "module is required. Allowed values: 'HAATZA', 'LITE'"
    }
  ]
}
```

### 8.2 Invalid module
Query: `?module=EXPRESS&categoryId=c4000000-0000-4000-8000-000000000101&territory=TN&placement=DESKTOP`
Status: **400 Bad Request**
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "module",
      "message": "module must be either 'HAATZA' or 'LITE'. Received: 'EXPRESS'"
    }
  ]
}
```

### 8.3 Missing categoryId
Query: `?module=HAATZA&territory=TN&placement=DESKTOP`
Status: **400 Bad Request**
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "categoryId",
      "message": "categoryId is required and must not be empty"
    }
  ]
}
```

### 8.4 Missing placement
Query: `?module=HAATZA&categoryId=c4000000-0000-4000-8000-000000000101&territory=TN`
Status: **400 Bad Request**
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "placement",
      "message": "placement is required. Allowed values: 'DESKTOP', 'MOBILE'"
    }
  ]
}
```

### 8.5 Lowercase placement
Query: `?module=HAATZA&categoryId=c4000000-0000-4000-8000-000000000101&territory=TN&placement=desktop`
Status: **400 Bad Request**
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "placement",
      "message": "placement must be either 'DESKTOP' or 'MOBILE'. Received: 'desktop'"
    }
  ]
}
```

### 8.6 Misspelt placementy
Query: `?module=HAATZA&categoryId=c4000000-0000-4000-8000-000000000101&territory=TN&placementy=DESKTOP`
Status: **400 Bad Request**
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "placement",
      "message": "placement is required. Allowed values: 'DESKTOP', 'MOBILE'"
    }
  ]
}
```

### 8.7 Missing HAATZA territory
Query: `?module=HAATZA&categoryId=c4000000-0000-4000-8000-000000000101&placement=DESKTOP`
Status: **400 Bad Request**
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "territory",
      "message": "territory is required. Must be one of the 28 supported Indian state codes."
    }
  ]
}
```

### 8.8 PIN code as territory
Query: `?module=HAATZA&categoryId=c4000000-0000-4000-8000-000000000101&territory=600001&placement=DESKTOP`
Status: **400 Bad Request**
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "territory",
      "message": "territory must be a valid 2-letter uppercase Indian state code. Received: '600001'"
    }
  ]
}
```

### 8.9 Invalid state code
Query: `?module=HAATZA&categoryId=c4000000-0000-4000-8000-000000000101&territory=ZZ&placement=DESKTOP`
Status: **400 Bad Request**
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "territory",
      "message": "territory must be a valid 2-letter uppercase Indian state code. Received: 'ZZ'"
    }
  ]
}
```

### 8.10 Missing LITE warehouseId
Query: `?module=LITE&categoryId=c4000000-0000-4000-8000-000000000203&placement=DESKTOP`
Status: **400 Bad Request**
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "warehouseId",
      "message": "warehouseId is required for LITE module"
    }
  ]
}
```

### 8.11 Unknown warehouse
Query: `?module=LITE&categoryId=c4000000-0000-4000-8000-000000000203&warehouseId=WH999&placement=DESKTOP`
Status: **400 Bad Request**
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "warehouseId",
      "message": "warehouseId must be one of: WAREHOUSE001, WAREHOUSE002, WAREHOUSE003, WAREHOUSE004, WAREHOUSE005. Received: 'WH999'"
    }
  ]
}
```

### 8.12 page=0
Query: `?module=LITE&categoryId=c4000000-0000-4000-8000-000000000203&warehouseId=WAREHOUSE001&placement=DESKTOP&page=0`
Status: **400 Bad Request**
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "page",
      "message": "page must be an integer >= 1"
    }
  ]
}
```

### 8.13 limit=51
Query: `?module=LITE&categoryId=c4000000-0000-4000-8000-000000000203&warehouseId=WAREHOUSE001&placement=DESKTOP&limit=51`
Status: **400 Bad Request**
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "limit",
      "message": "limit must be an integer between 1 and 50"
    }
  ]
}
```

### 8.14 limit without a valid number (e.g. limit=abc)
Query: `?module=LITE&categoryId=c4000000-0000-4000-8000-000000000203&warehouseId=WAREHOUSE001&placement=DESKTOP&limit=abc`
Status: **400 Bad Request**
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "limit",
      "message": "limit must be an integer between 1 and 50"
    }
  ]
}
```

### 8.15 Duplicate page parameter
Query: `?module=LITE&categoryId=c4000000-0000-4000-8000-000000000203&warehouseId=WAREHOUSE001&placement=DESKTOP&page=1&page=2`
Status: **400 Bad Request**
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "page",
      "message": "page parameter cannot be duplicated"
    }
  ]
}
```

### 8.16 Meaning of 429 and 500
- **HTTP 429 (Too Many Requests)**: Triggered when a single client IP address makes more than 60 requests to the server within one minute. The server responds with `{"statusCode": 429, "message": "ThrottlerException: Too Many Requests"}` to prevent automated scripts or malfunctioning client apps from overloading the service.
- **HTTP 500 (Internal Server Error)**: Triggered if an unhandled unexpected error occurs, such as the PostgreSQL database server becoming completely unreachable or suffering a network connection failure. The client receives `{"statusCode": 500, "message": "Internal server error"}` while the server logs the exact internal error.

---

## 9. Cache

- **Cache Size**: The server stores up to 500 finished responses in memory at one time.
- **Time to Live (TTL)**: Each saved response stays in memory for 300 seconds (5 minutes). After 5 minutes, it is considered expired and is thrown away on the next access.
- **Key Formats**:
  - HAATZA Unpaginated: `dashboard:HAATZA:<placement>:<categoryId>:<territory>` (e.g. `dashboard:HAATZA:DESKTOP:c4000000-0000-4000-8000-000000000101:TN`)
  - HAATZA Paginated: `dashboard:HAATZA:<placement>:<categoryId>:<territory>:p<page>:l<limit>` (e.g. `dashboard:HAATZA:DESKTOP:c4000000-0000-4000-8000-000000000101:TN:p1:l20`)
  - LITE Unpaginated: `dashboard:LITE:<placement>:<categoryId>:<warehouseId>` (e.g. `dashboard:LITE:DESKTOP:c4000000-0000-4000-8000-000000000203:WAREHOUSE001`)
  - LITE Paginated: `dashboard:LITE:<placement>:<categoryId>:<warehouseId>:p<page>:l<limit>` (e.g. `dashboard:LITE:DESKTOP:c4000000-0000-4000-8000-000000000203:WAREHOUSE001:p1:l20`)
- **Hit Behaviour**: When a matching, non-expired key is found, the server immediately returns the cached JSON without touching the database. Reading takes less than 1 millisecond.
- **Miss Behaviour**: When no valid entry exists, the server queries PostgreSQL, formats the clean response, saves it to the cache, and returns it.
- **Sharing In-Flight Requests**: If 50 shoppers ask for the exact same uncached screen at the exact same moment, the server executes only one database query. All 50 shoppers share that single database promise, preventing database overload.
- **What Clears the Cache**: The cache is cleared automatically when an item's 300-second timer expires, when an administrator calls the admin cache-clear utility, or when an administrator updates a widget in that category (which clears all placements and pages for that category).
- **The One-Process Limit**: The cache lives in the memory of a single Node.js server process. If the server is deployed across multiple container instances behind a load balancer, each container maintains its own separate cache.

---

## 10. Pagination

- **How It Switches On**: Pagination is **opt-in**. It is turned off by default. It activates only if `page` or `limit` (or both) are included in the URL query string. If neither is passed, all items in all widgets are returned in full with no pagination field.
- **Defaults**:
  - If `limit` is provided alone, `page` defaults to 1.
  - If `page` is provided alone, `limit` defaults to 20.
- **Maximum Limit**: The maximum allowed limit is 50 items. Any value above 50 results in HTTP 400.
- **Which Widgets Are Sliced**: Slicing applies to **any widget** whose total item count is greater than the requested limit. It is not limited to any specific widget name.
- **Small Widgets**: Widgets with fewer items than or equal to the limit (like a top banner with 2 images) are **never sliced** and do **not** have a `pagination` field.
- **Meaning of Each Pagination Field**:
  - `page`: The current page number being displayed.
  - `limit`: The maximum number of items requested per page.
  - `total_items`: The total count of items available in this widget.
  - `total_pages`: The total number of pages calculated by dividing total items by the limit.
  - `returned`: The actual count of items included in this response.
  - `has_next`: `true` if there are more pages after this one, otherwise `false`.
  - `has_prev`: `true` if there are pages before this one, otherwise `false`.
- **Concrete Example (Widget with 30 items, limit=20)**:
  - **Page 1 (`page=1&limit=20`)**:
    - Returns items 1 to 20.
    - `pagination`: `{"page":1,"limit":20,"total_items":30,"total_pages":2,"returned":20,"has_next":true,"has_prev":false}`
  - **Page 2 (`page=2&limit=20`)**:
    - Returns items 21 to 30.
    - `pagination`: `{"page":2,"limit":20,"total_items":30,"total_pages":2,"returned":10,"has_next":false,"has_prev":true}`
  - **Beyond the Last Page (`page=3&limit=20`)**:
    - Returns empty array `[]`.
    - `pagination`: `{"page":3,"limit":20,"total_items":30,"total_pages":2,"returned":0,"has_next":false,"has_prev":true}`
- **The Honest Limit of Slicing**: Slicing is performed **in memory** by the server after reading the full widget from the database. The database does not perform SQL pagination over the JSON array. Because widgets typically hold between 2 and 30 items, in-memory slicing takes less than 0.01 milliseconds.

---

## 11. Decisions and Rules

| Architectural Decision | Why This Rule Exists |
|---|---|
| **Placement is mandatory** | Mobile phone layouts and desktop web layouts have different visual requirements and screen proportions. The app must declare its screen type so the right widget rows are returned. |
| **Territory required for HAATZA only** | HAATZA delivers nationwide across India and needs to show state-specific promotions or regional festival deals. |
| **LITE has no territory** | LITE is a hyper-local quick-commerce service delivered from local dark stores within a 2 to 3 km radius. The dark store alone dictates inventory; state boundaries are irrelevant. |
| **Unknown category gives 200 with count 0, but unknown warehouse gives 400** | A category ID might be valid in the future or currently have no active promotional widgets, which is a normal empty storefront state (200 OK). A warehouse ID identifies physical fulfillment hardware; asking for an unknown warehouse means the client is sending bad data (400 Bad Request). |
| **One row per widget per placement and warehouse** | Storing each layout combination as its own database row allows administrators to change desktop banners without breaking mobile banners, or update Chennai stock without touching Bangalore stock. |
| **Opt-in pagination** | Existing mobile and web app screens were built expecting all items in one call. Making pagination opt-in allows newer paginated screens to use paging without breaking older app releases. |
| **Territory ALL fallback** | Allows national marketing campaigns to show across all 28 states automatically, while letting regional managers override a single position for a specific state code. |
| **widget_id is a row id and must not be saved by the app** | The `widget_id` column is an internal database row identifier that differs per placement and per warehouse for the exact same logical widget (for example, LITE 202 Category Products has a different `widget_id` on each of the 5 warehouses and on DESKTOP versus MOBILE). If an app saves `widget_id`, switching warehouses or viewports will break. Client apps must use `widget_id` only as a list key for the response you just received. To identify a widget type, use `widget_name` together with `sequence`. |
| **No nulls in responses** | Mobile programming languages (such as Kotlin on Android or Swift on iOS) can crash if an expected text or number property arrives as `null`. Defaulting missing fields to `""` or `0` ensures crash-free rendering. |

### Current Test State (Territory TN)
A database query (`SELECT widget_id, territory FROM public.dashboard WHERE territory <> 'ALL'`) returns exactly two rows:
- `w0001` with territory `TN` (Hero Banner, sequence 1, HAATZA Category 101, DESKTOP)
- `w0004` with territory `TN` (Suggested for You, sequence 4, HAATZA Category 101, DESKTOP)

All other 626 rows in the database have `territory = 'ALL'` (or belong to LITE where territory is not filtered).
Because sequences 1 and 4 for HAATZA Category 101 DESKTOP currently exist only with territory TN:
- Calling HAATZA Category 101 with `territory=TN` returns **16 widgets** (all 16 sequence positions).
- Calling HAATZA Category 101 with any other state code (such as `territory=AP` or `territory=KA`) returns **14 widgets** (sequences 1 and 4 are missing because there is no matching state row and no fallback `ALL` row for those two sequences).

---

## 12. How to Change Things Later

Follow these exact steps when updating the Dashboard configuration in the future.

### 12.1 Add a State Code
All standard customer example requests use supported state codes such as `AP`, `TN`, or `KA`. If business operations expand to a new state or territory in the future:
1. Open the file `src/modules/dashboard/dashboard.config.ts`.
2. Locate the array constant `INDIAN_STATE_CODES`.
3. Add the new two-letter uppercase state code (for example, a hypothetical new code `'LD'`) into the array.
4. Save the file. The validation schema in `src/modules/dashboard/dashboard.schema.ts` imports this array automatically and will immediately accept the new code.

### 12.2 Add a Warehouse
1. Open the file `src/modules/dashboard/dashboard.config.ts`.
2. Locate the array constant `LITE_WAREHOUSES`.
3. Add the new dark store identifier (e.g. `'WAREHOUSE006'`) into the array.
4. Save the file. The schema in `src/modules/dashboard/dashboard.schema.ts` imports this array automatically and will immediately accept the new warehouse ID.

### 12.3 Add a LITE or HAATZA Category
1. Open the file `src/modules/dashboard/dashboard.config.ts`.
2. For HAATZA, add the new category ID constant (e.g. `export const NEW_CATEGORY_ID = 'c4000000-...'`) and add an entry into `HAATZA_CATEGORIES`.
3. For LITE, define the new category ID constant (e.g. `export const LITE_NEW_CATEGORY_ID = 'c4000000-...'`) and add an entry into `LITE_CATEGORIES`.
4. Insert the corresponding widget rows for this category ID into the PostgreSQL database.

### 12.4 Add or Update Products in a Widget (Real Multi-Row Data Model)
In our database model, widgets are duplicated across fulfillment centers and screen viewports:
- A single **LITE widget** (such as Category Products in category 203) exists as **10 separate rows** in the database (5 warehouses $\times$ 2 placements: DESKTOP and MOBILE). A 2-widget LITE category (like category 203, which has both Hero Banner and Category Products) has **20 rows total**.
- A single **HAATZA widget** exists as **2 separate rows** (DESKTOP and MOBILE copies).

To update the items of a widget, follow this safe SQL pattern:

```sql
-- Step 1: Check existing rows and verify the expected row count
SELECT widget_id, widget_name, placement, warehouse_id, module, category_id
FROM public.dashboard
WHERE module = 'LITE'
  AND category_id = 'c4000000-0000-4000-8000-000000000203'
  AND widget_name = 'Category Products';
-- Expected count: exactly 10 rows (5 warehouses x 2 placements)

-- Step 2: Update inside a transaction
BEGIN;
UPDATE public.dashboard
SET items = '[{"mrp":60,"product_id":"lp-2001","category_id":"c4000000-0000-4000-8000-000000000203","product_image":"https://...","product_title":"Fresh Milk 500ml","discount_price":55,"is_add_to_cart":true,"discount_percentage":8}]'::jsonb,
    updated_at = NOW(),
    updated_by = 'admin1'
WHERE module = 'LITE'
  AND category_id = 'c4000000-0000-4000-8000-000000000203'
  AND widget_name = 'Category Products';

-- Step 3: Check the reported row count
-- The database returns "UPDATE n". In pgAdmin or query tools, this count appears in the Messages panel.
-- If n equals the expected count (10 for this widget):
COMMIT;
-- If n does not equal 10:
-- ROLLBACK;
```

If updating a specific dark store and viewport only (e.g. `warehouse_id = 'WAREHOUSE001' AND placement = 'DESKTOP'`), the expected count to check before commit is exactly **1 row** (e.g. row ID `w0180`).
Clear the server cache or wait 5 minutes for the cache TTL to expire.

### 12.5 Make a Widget State-Specific
To override a national banner with a special banner for a specific state (e.g. Tamil Nadu, `'TN'` on HAATZA):
1. **Identifier Decision**: The existing 628 rows use the pattern `w0001` through `w0628`. Creating a new row requires an identifier outside this existing set (such as `w0629`, or a structured identifier like `w0001_tn`, or a UUID). Choosing the naming format is a decision for the system owner.
2. **Explicit 20-Column Insert**: To prevent subtle database bugs and avoid unverified assumptions about column defaults, specify all 20 columns explicitly:
   ```sql
   INSERT INTO public.dashboard (
       widget_id,
       widget_name,
       widget_redirect_to,
       placement,
       sequence,
       territory,
       items,
       product_id,
       category_id,
       warehouse_id,
       redirect_category_id,
       redirect_product_id,
       effective_from,
       effective_to,
       status,
       module,
       created_by,
       updated_by,
       created_at,
       updated_at
   ) VALUES (
       'w0629',                                -- 1. widget_id (new unique identifier outside w0001..w0628)
       'Hero Banner',                          -- 2. widget_name
       'NONE',                                 -- 3. widget_redirect_to (default: "")
       'DESKTOP',                              -- 4. placement (DESKTOP or MOBILE)
       1,                                      -- 5. sequence (exact sequence to override)
       'TN',                                   -- 6. territory (target state code)
       '[{"title":"Tamil Nadu Special","content":"Pongal Offers","banner_image":"https://...","redirect_url":"","redirect_category_id":"c4000000-0000-4000-8000-000000000102"}]'::jsonb, -- 7. items
       '',                                     -- 8. product_id (default: "")
       'c4000000-0000-4000-8000-000000000101', -- 9. category_id
       '',                                     -- 10. warehouse_id (default: "")
       'c4000000-0000-4000-8000-000000000102', -- 11. redirect_category_id (default: "")
       '',                                     -- 12. redirect_product_id (default: "")
       NOW(),                                  -- 13. effective_from
       '2099-12-31 23:59:59+00'::timestamptz,  -- 14. effective_to
       true,                                   -- 15. status
       'HAATZA',                               -- 16. module
       'admin1',                               -- 17. created_by
       'admin1',                               -- 18. updated_by
       NOW(),                                  -- 19. created_at
       NOW()                                   -- 20. updated_at
   );
   ```
3. **Note on Caching**: Requests for HAATZA with `territory=TN` will automatically select this state-specific row over the national default row for sequence 1. Requests from other states (e.g. `territory=AP` or `territory=KA`) will continue receiving the national `'ALL'` row. Remember to repeat the insert for `placement = 'MOBILE'` if the mobile layout should also be overridden (2 rows total per override).

### 12.6 Turn On or Change Paging
1. Client apps enable pagination simply by sending `?page=1&limit=20` in the URL.
2. To change the default page size on the server if no limit is passed, edit the constant `DEFAULT_LIMIT` inside `PAGINATION_DEFAULTS` in `src/modules/dashboard/dashboard.config.ts`.
3. To change the maximum allowed page size, edit `MAX_LIMIT` inside `PAGINATION_DEFAULTS` in `src/modules/dashboard/dashboard.config.ts`.

### 12.7 Extend effective_to (Real Multi-Row Data Model)
If a promotional campaign has reached its end date and disappeared from the storefront, extend its expiration timestamp across all copies of the widget:

```sql
-- Step 1: Select rows to verify expected count
-- For a single LITE widget across all stores and viewports: expect 10 rows
-- For all widgets in a 2-widget LITE category (e.g. 203): expect 20 rows
-- For a single HAATZA widget: expect 2 rows (DESKTOP and MOBILE)
SELECT widget_id, widget_name, placement, warehouse_id, effective_to
FROM public.dashboard
WHERE module = 'LITE'
  AND category_id = 'c4000000-0000-4000-8000-000000000203'
  AND widget_name = 'Hero Banner';
-- Expected count: 10 rows

-- Step 2: Extend expiration in a transaction
BEGIN;
UPDATE public.dashboard
SET effective_to = '2099-12-31 23:59:59+00'::timestamptz,
    updated_at = NOW(),
    updated_by = 'admin1'
WHERE module = 'LITE'
  AND category_id = 'c4000000-0000-4000-8000-000000000203'
  AND widget_name = 'Hero Banner';

-- Step 3: Check the reported row count
-- The database returns "UPDATE n". In pgAdmin, check the Messages panel.
-- If n equals 10:
COMMIT;
-- If n does not equal 10:
-- ROLLBACK;
```
Clear the cache or wait 5 minutes for the server to serve the updated expiration date.

---

## 13. Backend Change Checklist

Before making any manual change or update to the dashboard table, always follow these six steps:

1. **Check row count before and after**: Run a `SELECT COUNT(*)` on the target category or widget to know the exact number of rows before writing, and verify the total table count remains consistent afterwards.
2. **Always back up before a write**: Export or back up the affected rows before running any data modification.
3. **Use one transaction and check the row count**: Wrap your `UPDATE` or `INSERT` inside `BEGIN; ... COMMIT;`. Read the reported `UPDATE n` row count (in pgAdmin, see the Messages tab), and only `COMMIT` if `n` matches your expected count; otherwise immediately run `ROLLBACK;`.
4. **Clear the cache or wait 5 minutes**: Post to the admin cache-clear endpoint or wait 300 seconds for the in-memory cache to expire.
5. **Test the two normal URLs afterwards**: Test both a normal HAATZA request (e.g. Category 101 with `territory=TN`) and a normal LITE request (e.g. Category 203 with `warehouseId=WAREHOUSE001`) to confirm the API returns HTTP 200 with clean data.
6. **Never change widget_id values**: Treat `widget_id` as an immutable row primary key; never change or reassign existing `widget_id` strings.
