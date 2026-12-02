# Simple Guide to the Dashboard API (`GET /api/dashboard`)

---

## 1. What the Dashboard API Is

The Dashboard API is the single backend service that powers the storefront screens for our shopping platforms. When a shopper opens the mobile app or visits the website, their device calls this API once to receive all the visual blocks needed to build the screen from top to bottom. It returns an ordered list of screen sections, called widgets, such as top banner carousels, category shortcuts, and product rows. It serves both our regular online store (HAATZA) and our 10-minute grocery delivery store (LITE) using the same response structure. Because all card details are stored directly inside a JSON column in one single table, the server delivers the entire page quickly without performing any database table joins.

Who calls it: The shopper's mobile application (iOS / Android) and website frontend (desktop / mobile browsers).

---

## 2. What the API Needs (Request)

### Request Parameters

| Parameter | Platform | Required / Optional | Allowed Values | Why It Exists |
|---|---|---|---|---|
| `module` | HAATZA | Required | `HAATZA` | Chooses the standard e-commerce retail platform. |
| `module` | LITE | Required | `LITE` | Chooses the 10-minute grocery quick-commerce platform. |
| `categoryId` | HAATZA | Required | Any non-empty text | Selects which shopping department or screen to display. An unknown or wrong ID is not an error: the API returns 200 OK with count 0 and widgets []. |
| `categoryId` | LITE | Required | Any non-empty text | Selects which grocery department or screen to display. An unknown or wrong ID is not an error: the API returns 200 OK with count 0 and widgets []. |
| `placement` | HAATZA | Required | `DESKTOP` or `MOBILE` | Selects layouts and banner dimensions suited for computers or phones. Must be uppercase. |
| `placement` | LITE | Required | `DESKTOP` or `MOBILE` | Selects layouts and banner dimensions suited for computers or phones. Must be uppercase. |
| `territory` | HAATZA | Required | 28 Indian state codes (e.g. `AP`, `TN`, `KA`) | Delivers state-specific deals and banners across India. |
| `territory` | LITE | Not used | Ignored silently | LITE stock is tied to local dark stores, so state codes are irrelevant. |
| `warehouseId` | HAATZA | Not used | Ignored silently | HAATZA delivers nationally and does not use dark stores. |
| `warehouseId` | LITE | Required | `WAREHOUSE001` to `WAREHOUSE005` | Identifies which neighborhood dark store supplies available stock. An unknown warehouseId is an error (returns HTTP 400). |
| `page` | HAATZA | Optional | Integer 1 or higher (defaults to 1 if `limit` is sent) | Reads a specific page of items in long widgets. |
| `page` | LITE | Optional | Integer 1 or higher (defaults to 1 if `limit` is sent) | Reads a specific page of items in long widgets. |
| `limit` | HAATZA | Optional | Integer 1 to 50 (defaults to 20 if `page` is sent) | Controls how many items to return per page in long widgets. |
| `limit` | LITE | Optional | Integer 1 to 50 (defaults to 20 if `page` is sent) | Controls how many items to return per page in long widgets. |

### Example URLs

- **HAATZA Request Example:**
  ```http
  GET https://haatza-backend.onrender.com/api/dashboard?module=HAATZA&categoryId=c4000000-0000-4000-8000-000000000101&territory=TN&placement=DESKTOP
  ```

- **LITE Request Example (with Pagination):**
  ```http
  GET https://haatza-backend.onrender.com/api/dashboard?module=LITE&categoryId=c4000000-0000-4000-8000-000000000203&warehouseId=WAREHOUSE001&placement=DESKTOP&page=1&limit=20
  ```

---

## 3. Why Each Filter Is Used

- `module`: Selects whether to load storefront sections for standard shopping or quick grocery delivery.
- `categoryId`: Filters the database so shoppers see only the visual blocks assigned to their current shopping department. An unknown categoryId is not an error; it returns HTTP 200 with count 0 and an empty widgets array.
- `placement`: Serves phone-proportioned banners to mobile apps and wide banners to desktop web browsers. Must be uppercase `DESKTOP` or `MOBILE`.
- `territory`: Enables regional promotions on HAATZA so shoppers see deals tailored to their home state.
- `warehouseId`: Restricts LITE catalog items to products physically present in the shopper's neighborhood dark store. An unknown warehouseId is an error that returns HTTP 400.
- `status`: Hides draft, paused, or disabled widgets so shoppers only see currently published content.
- `effective dates`: Automatically shows and hides scheduled holiday campaigns based on today's date in India Standard Time.
- `page`: Allows client devices to request long product collections in smaller pieces rather than downloading everything at once.
- `limit`: Lets client devices set how many items to receive per page to maintain smooth scrolling and quick loading.

### Special Deduplication Rules

- **HAATZA's "Exact State Beats ALL" Rule**: When two rows share the same sequence position on HAATZA, a row created specifically for the shopper's state (such as `TN`) replaces the general nationwide fallback row (`ALL`). This lets regional marketing override default national banners without breaking screen order.
- **LITE's "Lowest widget_id Wins on Same Sequence" Rule**: If two rows in the same dark store accidentally have the same sequence position, the server keeps only the row whose ID comes first alphabetically (e.g. `w0170` beats `w0171`). This prevents duplicate sections from rendering on quick-commerce screens.

---

## 4. What the API Returns (Success Responses)

### 4.1 HAATZA Response Example (Unpaginated)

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

### 4.2 LITE Response Example (With Pagination `page=1&limit=20`)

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

### 4.3 Empty Result Example (Unknown or Empty Category)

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

### Meaning of Every Field

- `success`: Tells whether the request was completed without errors (`true`).
- `module`: States which store platform answered the request (`"HAATZA"` or `"LITE"`).
- `categoryId`: The category identifier that was queried.
- `territory`: The state code applied to the search (included on HAATZA only).
- `warehouseId`: The local dark store used for stock (included on LITE only).
- `count`: The number of widgets contained in the `widgets` list.
- `widgets`: The ordered list of screen sections to render from top to bottom.
- `widget_id`: Internal database identifier, used only as a temporary list key by client apps.
- `widget_name`: The display title or heading for this section.
- `sequence`: The vertical order number determining where this section sits on screen.
- `widget_redirect_to`: Navigation action triggered when tapping the section header (`"CATEGORY"`, `"PRODUCT"`, `"OFFERS"`, or `"NONE"`).
- `redirect_category_id`: Target category if clicking the section header navigates to another department.
- `redirect_product_id`: Target product if clicking the section header opens a single product.
- `items`: The list of cards (banners, tiles, or products) shown inside this section.
- `pagination`: Information about the current slice (only present on widgets that have more items than the limit).
- `pagination.page`: The current page number being returned.
- `pagination.limit`: The maximum number of items requested per page.
- `pagination.total_items`: The total count of items stored in this widget.
- `pagination.total_pages`: The total number of pages available for this widget.
- `pagination.returned`: The actual count of items included in this response.
- `pagination.has_next`: Indicates if there is another page after this one (`true` or `false`).
- `pagination.has_prev`: Indicates if there is a previous page before this one (`true` or `false`).

---

## 5. What Can Go Wrong (Failure Responses)

| Situation | HTTP Code | Exact Error Message | Reason |
|---|---|---|---|
| Missing `module` | 400 | `module is required. Allowed values: 'HAATZA', 'LITE'` | The URL query is missing the required `module` parameter. |
| Invalid `module` value | 400 | `module must be either 'HAATZA' or 'LITE'. Received: 'EXPRESS'` | The module name is not recognized. |
| Missing `categoryId` | 400 | `categoryId is required and must not be empty` | The category identifier was omitted or left blank. |
| Missing `placement` | 400 | `placement is required. Allowed values: 'DESKTOP', 'MOBILE'` | The device did not state whether it needs desktop or mobile banners. |
| Lowercase `placement` | 400 | `placement must be either 'DESKTOP' or 'MOBILE'. Received: 'desktop'` | Placement must be strictly uppercase. |
| Misspelt `placement` | 400 | `placement is required. Allowed values: 'DESKTOP', 'MOBILE'` | The query parameter key was mistyped (e.g. `placementy`). |
| Missing HAATZA `territory` | 400 | `territory is required. Must be one of the 28 supported Indian state codes.` | HAATZA requires a state code to select state-level campaigns. |
| Non-letter `territory` (PIN code) | 400 | `territory must be a valid 2-letter uppercase Indian state code. Received: '600001'` | Territory must be a state code, not a postal code. |
| Invalid state code | 400 | `territory must be a valid 2-letter uppercase Indian state code. Received: 'ZZ'` | The state code is not in the list of 28 supported Indian states. |
| Missing LITE `warehouseId` | 400 | `warehouseId is required for LITE module` | Quick-commerce needs a dark store to check local inventory. |
| Unknown `warehouseId` | 400 | `warehouseId must be one of: WAREHOUSE001, WAREHOUSE002, WAREHOUSE003, WAREHOUSE004, WAREHOUSE005. Received: 'WH999'` | The warehouse code does not match any existing dark store. |
| `page=0` or negative | 400 | `page must be an integer >= 1` | Page numbers start at 1. |
| `limit` greater than 50 | 400 | `limit must be an integer between 1 and 50` | Maximum allowed limit is 50 items per page. |
| Non-numeric `limit` | 400 | `limit must be an integer between 1 and 50` | The limit value contains letters or symbols instead of a whole number. |
| Duplicate query parameter | 400 | `page parameter cannot be duplicated` | The same query parameter was passed twice in the URL. |
| Too many requests | 429 | `ThrottlerException: Too Many Requests` | A single client IP exceeded 60 requests in one minute. |
| Unexpected server failure | 500 | `Internal server error` | A backend problem occurred, such as losing connection to the database. |

---

## 6. Flow Diagram

```mermaid
flowchart TD
    Req["1. Shopper Request"] --> Val["2. Validate Query Parameters"]
    Val -->|"Invalid Query"| Err["HTTP 400 Error Response"]
    Val -->|"Valid Query"| Cache{"3. Check Memory Cache"}
    Cache -->|"Found"| Resp["HTTP 200 Response (< 1ms)"]
    Cache -->|"Not Found"| DB["4. Query Database (Single Table)"]
    DB --> Dedup["5. Remove Duplicate Sequences"]
    Dedup --> Format["6. Clean Data and Replace Nulls"]
    Format --> Paging{"7. Were page or limit sent?"}
    Paging -->|"Yes"| Slice["Slice Items and Add Pagination Info"]
    Paging -->|"No"| Full["Keep All Items Intact"]
    Slice --> Save["8. Save in Memory Cache (5 min)"]
    Full --> Save
    Save --> Resp
```

---

## 7. Main Logic, Function by Function

Below are the core functions in the exact order a customer request travels through the system.

### 1. validatePaginationParams
- **What it does**: Checks optional page and limit parameters, rejects duplicates or invalid numbers, and enforces opt-in defaults.
- **Data flow**: Receives raw page and limit values from the URL; passes cleaned integer page and limit numbers (or an empty object).

```typescript
// [shortened]
export function validatePaginationParams(rawPage: any, rawLimit: any): { page?: number; limit?: number } {
  if (Array.isArray(rawPage)) throw new BadRequestException('page parameter cannot be duplicated');
  if (Array.isArray(rawLimit)) throw new BadRequestException('limit parameter cannot be duplicated');
  const hasPage = rawPage !== undefined && rawPage !== null && String(rawPage).trim() !== '';
  const hasLimit = rawLimit !== undefined && rawLimit !== null && String(rawLimit).trim() !== '';
  if (!hasPage && !hasLimit) return {};
  const pageNum = hasPage ? parseInt(String(rawPage).trim(), 10) : 1;
  if (hasPage && (!/^[1-9]\d*$/.test(String(rawPage).trim()) || pageNum < 1)) throw new BadRequestException('page must be an integer >= 1');
  const limitNum = hasLimit ? parseInt(String(rawLimit).trim(), 10) : 20;
  if (hasLimit && (!/^[1-9]\d*$/.test(String(rawLimit).trim()) || limitNum < 1 || limitNum > 50)) throw new BadRequestException('limit must be an integer between 1 and 50');
  return { page: pageNum, limit: limitNum };
}
```

### 2. State and Warehouse Checks (customerDashboardQuerySchema)
- **What it does**: Enforces that HAATZA requests provide a valid 28-state code and that LITE requests provide a valid dark store code.
- **Data flow**: Receives parsed query fields; issues validation errors to the context if requirements are breached.

```typescript
// [shortened]
if (mod === 'HAATZA') {
  const rawTerr = data.territory;
  if (!rawTerr || rawTerr.trim().length === 0) ctx.addIssue({ path: ['territory'], message: 'territory is required.' });
  else if (rawTerr !== rawTerr.trim() || !isIndianStateCode(rawTerr.trim())) ctx.addIssue({ path: ['territory'], message: 'territory must be a valid 2-letter uppercase Indian state code.' });
}
if (mod === 'LITE') {
  const whId = (data.warehouseId || data.warehouse_id || '').trim();
  if (!whId) ctx.addIssue({ path: ['warehouseId'], message: 'warehouseId is required for LITE module' });
  else if (!isLiteWarehouseId(whId)) ctx.addIssue({ path: ['warehouseId'], message: `warehouseId must be one of: ${LITE_WAREHOUSES.join(', ')}.` });
}
```

### 3. buildKey
- **What it does**: Constructs a standardized cache key string combining module, placement, category, location, and page numbers.
- **Data flow**: Receives module, placement, categoryId, territory, warehouseId, page, and limit; passes a unique string key to the cache service.

```typescript
public buildKey(
  module: string, placement: string, categoryId: string,
  territory?: string, warehouseId?: string, page?: number, limit?: number,
): string {
  const mod = module.toUpperCase().trim();
  const plc = (placement || '').toUpperCase().trim();
  const cat = categoryId.trim();
  const hasPagination = page !== undefined || limit !== undefined;
  const paginationSuffix = hasPagination ? `:p${page && page >= 1 ? page : 1}:l${limit && limit >= 1 ? limit : 20}` : '';
  if (mod === 'LITE') {
    return `dashboard:LITE:${plc}:${cat}:${(warehouseId || '').trim()}${paginationSuffix}`;
  }
  return `dashboard:HAATZA:${plc}:${cat}:${(territory || '').trim()}${paginationSuffix}`;
}
```

### 4. getOrSet
- **What it does**: Retrieves existing data from memory or executes the database loader function, sharing the in-flight promise across concurrent requests.
- **Data flow**: Receives the cache key and a database loader callback; passes the resolved dashboard response back to the caller.

```typescript
// [shortened]
public async getOrSet<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const cached = this.get<T>(key);
  if (cached !== null) return cached;
  const existingPromise = this.inFlight.get(key);
  if (existingPromise) return existingPromise as Promise<T>;
  const promise = loader()
    .then((data) => { this.set(key, data); this.inFlight.delete(key); return data; })
    .catch((err) => { this.inFlight.delete(key); throw err; });
  this.inFlight.set(key, promise);
  return promise;
}
```

### 5. get
- **What it does**: Looks up an entry in the memory map, removes it if expired, and updates its LRU position if still fresh.
- **Data flow**: Receives the string cache key; passes the stored data object or null back to getOrSet.

```typescript
public get<T>(key: string): T | null {
  const entry = this.cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    this.cache.delete(key);
    return null;
  }
  this.cache.delete(key);
  this.cache.set(key, entry);
  return entry.data as T;
}
```

### 6. set
- **What it does**: Stores a freshly loaded dashboard response in memory with a 300-second expiration, evicting the oldest key if capacity is full.
- **Data flow**: Receives cache key, data payload, and optional custom lifespan; updates the internal memory map.

```typescript
public set<T>(key: string, data: T, customTtlMs?: number): void {
  if (this.cache.has(key)) {
    this.cache.delete(key);
  } else if (this.cache.size >= this.maxEntries) {
    const lruKey = this.cache.keys().next().value;
    if (lruKey !== undefined) this.cache.delete(lruKey);
  }
  const expiresAt = Date.now() + (customTtlMs ?? this.ttlMs);
  this.cache.set(key, { data, expiresAt });
}
```

### 7. India-Time Day Boundaries
- **What it does**: Converts the server's current timestamp to India Standard Time (UTC+05:30) and calculates start and end of today in IST.
- **Data flow**: Reads the current system clock; passes the start and end of today timestamps to the database date filter.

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

### 8. Database Query
- **What it does**: Queries the single table for active rows matching category, placement, and location, ordering by sequence then widgetId.
- **Data flow**: Receives validated search filters; passes raw database records to the duplicate-handling block.

```typescript
const where: any = {
  module: { equals: rawModule, mode: 'insensitive' },
  categoryId: { equals: categoryId },
  placement: { equals: placement },
  status: true,
  effectiveFrom: { lte: endOfTodayIst },
  effectiveTo: { gte: startOfTodayIst },
  ...(rawModule === 'HAATZA' ? { territory: { in: [territory, 'ALL'] } } : { warehouseId: { equals: warehouseId } }),
};

const records = await this.prisma.dashboard.findMany({
  where,
  orderBy: [{ sequence: 'asc' }, { widgetId: 'asc' }],
});
```

### 9. The Duplicate-Handling Block
- **What it does**: Deduplicates rows sharing the same sequence number by letting exact state beat ALL on HAATZA, and lowest widgetId win on LITE.
- **Data flow**: Receives ordered database records; passes a deduplicated list of records to the response formatter.

```typescript
// [shortened]
const selectedMap = new Map<number, any>();
for (const record of records) {
  const existing = selectedMap.get(record.sequence);
  if (!existing) {
    selectedMap.set(record.sequence, record);
  } else if (rawModule === 'HAATZA' && record.territory === territory && existing.territory !== territory) {
    selectedMap.set(record.sequence, record); // Exact state beats ALL
  } else if (rawModule === 'LITE' && record.widgetId.localeCompare(existing.widgetId) < 0) {
    selectedMap.set(record.sequence, record); // Lowest widget_id wins
  }
}
```

### 10. formatDashboardResponse
- **What it does**: Assembles the clean customer response envelope, applies optional in-memory pagination slicing, and attaches metadata.
- **Data flow**: Receives raw deduplicated records, pagination settings, and query parameters; passes the final API response envelope.

```typescript
// [shortened]
export function formatDashboardResponse(module: string, categoryId: string, territory: string | undefined, rawWidgets: any[], warehouseId?: string, page?: number, limit?: number): CustomerDashboardResponse {
  const cleanWidgets: CleanDashboardWidget[] = rawWidgets.map(formatCleanWidget);
  cleanWidgets.sort((a, b) => a.sequence - b.sequence || a.widget_id.localeCompare(b.widget_id));
  if (page !== undefined || limit !== undefined) {
    const p = page && page >= 1 ? page : 1, l = limit && limit >= 1 ? limit : 20, start = (p - 1) * l;
    for (const w of cleanWidgets) if (w.items.length > l) {
      const total = w.items.length;
      w.items = w.items.slice(start, start + l);
      w.pagination = { page: p, limit: l, total_items: total, total_pages: Math.ceil(total / l), returned: w.items.length, has_next: p < Math.ceil(total / l), has_prev: p > 1 };
    }
  }
  return { success: true, module: module.toUpperCase() as any, categoryId, ...(module.toUpperCase() === "LITE" ? { warehouseId } : { territory }), count: cleanWidgets.length, widgets: cleanWidgets };
}
```

### 11. formatCleanWidget
- **What it does**: Strips internal database columns, applies standard field defaults, and processes all items inside the widget.
- **Data flow**: Receives a single raw database record; passes a clean widget object with normalized properties.

```typescript
// [shortened]
export function formatCleanWidget(raw: any): CleanDashboardWidget {
  const widgetId = normalizeString(raw.widget_id ?? raw.widgetId, FIELD_DEFAULTS.WIDGET.widget_id);
  const widgetName = normalizeString(raw.widget_name ?? raw.widgetName, FIELD_DEFAULTS.WIDGET.widget_name);
  const sequence = normalizeInt(raw.sequence, FIELD_DEFAULTS.WIDGET.sequence);
  const widgetRedirectTo = normalizeString(raw.widget_redirect_to ?? raw.widgetRedirectTo, 'NONE') || 'NONE';
  const redirectCategoryId = normalizeString(raw.redirect_category_id ?? raw.redirectCategoryId, '');
  const redirectProductId = normalizeString(raw.redirect_product_id ?? raw.redirectProductId, '');
  const formattedItems = (Array.isArray(raw.items) ? raw.items : []).map((item: any) => formatWidgetItem(item, getWidgetItemType(widgetName)));
  return {
    widget_id: widgetId, widget_name: widgetName, sequence, widget_redirect_to: widgetRedirectTo,
    redirect_category_id: redirectCategoryId, redirect_product_id: redirectProductId, items: formattedItems,
  };
}
```

### 12. getWidgetItemType
- **What it does**: Examines the widget name to decide whether its cards should be formatted as banners, category tiles, or products.
- **Data flow**: Receives a widget name string; passes the determined item type enum string (`BANNER`, `CATEGORY_TILE`, or `PRODUCT`).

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

### 13. formatWidgetItem
- **What it does**: Normalizes card attributes according to item type and replaces null or undefined fields with safe fallbacks.
- **Data flow**: Receives a raw item object and item type; passes a clean item dictionary with zero nulls.

```typescript
// [shortened]
export function formatWidgetItem(item: any, itemType: WidgetItemType): any {
  if (!item || typeof item !== "object") return item; const f: Record<string, any> = { ...item };
  if (itemType === "BANNER") {
    f.banner_image = normalizeString(f.banner_image ?? "", ""); f.title = normalizeString(f.title, "");
    f.redirect_url = normalizeString(f.redirect_url ?? "", ""); f.content = normalizeString(f.content ?? "", "");
  } else if (itemType === "CATEGORY_TILE") {
    f.category_name = normalizeString(f.category_name ?? "", ""); f.category_image = normalizeString(f.category_image ?? "", "");
  } else if (itemType === "PRODUCT") {
    f.product_title = normalizeString(f.product_title ?? "", ""); f.mrp = normalizeDecimal(f.mrp, 0);
    f.discount_price = normalizeDecimal(f.discount_price ?? 0, 0); f.is_add_to_cart = normalizeBoolean(f.is_add_to_cart ?? false, false);
  }
  for (const [k, v] of Object.entries(f)) if (v === null || v === undefined) f[k] = ""; return f;
}
```

---

## 8. Database in Simple Words

### The Single Table (`dashboard`)

All widgets and cards live in one PostgreSQL table named `dashboard`. The server never performs database joins with the Products, Categories, or Inventory tables.

### Important Columns

- `widget_id`: The unique row identifier in the table (e.g. `w0001`).
- `widget_name`: The section title displayed to shoppers (e.g. "Hero Banner", "Category Products").
- `sequence`: The vertical display position on screen (1, 2, 3...).
- `placement`: The screen viewport (`DESKTOP` or `MOBILE`).
- `module`: The platform type (`HAATZA` or `LITE`).
- `category_id`: The shopping department this widget belongs to.
- `territory`: State code on HAATZA (`AP`, `TN`, `KA`, or `ALL` for nationwide fallback).
- `warehouse_id`: Dark store code on LITE (`WAREHOUSE001` through `WAREHOUSE005`).
- `items`: A JSON column holding the cards shown inside this section.
- `status`: A true/false flag to publish or unpublish the section.
- `effective_from` & `effective_to`: Date range when the section should appear on the storefront.

### How the `items` Column Stores Content

All card details are stored directly inside the `items` JSON column in one of three formats:
1. **Banners (`BANNER`)**: Promotional graphic slides containing `title`, `content`, `banner_image`, `redirect_category_id`, and `redirect_url`.
2. **Category Tiles (`CATEGORY_TILE`)**: Visual shortcut icons containing `category_name`, `category_image`, and `category_id`.
3. **Products (`PRODUCT`)**: Shopping items containing `product_id`, `product_title`, `product_image`, `category_id`, `mrp`, `discount_price`, `discount_percentage`, and `is_add_to_cart`.

---

## 9. Cache and Pagination in Simple Words

### How the Cache Works

- **In-Memory Storage**: The server holds up to 500 completed responses directly in its working memory.
- **5-Minute Lifespan (TTL)**: Each saved response stays in memory for 300 seconds (5 minutes). After 5 minutes, it expires and is refreshed on the next shopper request.
- **Fast Hit**: A cached response returns in less than 1 millisecond without querying the database.
- **Same-Request Sharing**: If dozens of shoppers request the exact same uncached screen at the exact same moment, the server executes only one database query. All waiting shoppers share the same result, preventing the database from slowing down.

### How Pagination Works

- **Opt-In**: Pagination is turned off by default. If neither `page` nor `limit` is passed in the URL, all widgets return all their items in full with no pagination field.
- **Automatic Defaults**: Sending `limit` alone defaults `page` to 1. Sending `page` alone defaults `limit` to 20.
- **Allowed Limit**: You can request between 1 and 50 items per page.
- **Only Long Widgets Are Sliced**: A widget is sliced only if its item count is greater than the limit. Small widgets (like top banners with 2 images) are never sliced and do not have a pagination object.
- **Done in Server Memory**: The server reads the full widget from the database and slices the items array in memory. Because widgets generally have between 2 and 30 items, in-memory slicing takes less than 0.01 milliseconds.

---

## 10. Things to Remember When Changing This Later

### How to Add Configuration

- **Add a State Code**: Add the new 2-letter uppercase state code into the allowed state list in the dashboard configuration. The validation rules will immediately recognize and accept it for HAATZA.
- **Add a Warehouse**: Add the new warehouse identifier (e.g. `WAREHOUSE006`) into the allowed warehouse list in the dashboard configuration. The validation rules will immediately accept it for LITE.
- **Add a Category**: Define the new category ID in the configuration constants and insert corresponding widget rows into the database table for each required placement and warehouse.
- **Update Widget Items**: Update the `items` JSON column for the matching rows in the database table. Because LITE duplicates widgets across 5 warehouses and 2 placements, remember to update all matching rows so all viewports and stores stay consistent.
- **Why Cache Needs Clearing**: After updating rows in the database, the server will continue serving older saved data for up to 5 minutes unless the cache is explicitly cleared or the 300-second timer expires.

### Known Limits

- **Cache is Per Server**: Memory caching runs inside a single server process. If the application is scaled across multiple server containers, each server instance keeps its own separate memory cache.
- **`widget_id` Must Not Be Saved by Client Apps**: The `widget_id` is an internal database primary key that differs across dark stores and screen viewports for the same logical widget. Client apps must use `widget_id` only as a temporary list key for the received response. To identify a visual section reliably, apps should use `widget_name` combined with `sequence`.

---

## 11. Rules to Remember

1. **Placement is mandatory and uppercase**: Requests must specify `placement=DESKTOP` or `placement=MOBILE` in exact uppercase.
2. **Territory is required only for HAATZA**: HAATZA requests must include a valid 2-letter uppercase Indian state code to support regional campaigns.
3. **LITE ignores territory**: LITE delivery is determined strictly by neighborhood dark stores, so territory is never required, never validated, and never causes an error.
4. **widget_id is only a list key**: Client apps must use `widget_id` only as a temporary rendering key for the current response; never save it or use it to identify widget types across viewports or warehouses.
5. **Pagination is opt-in**: If neither `page` nor `limit` is passed, the API returns all items in all widgets without a pagination field.
6. **No nulls in responses**: Missing or empty values are defaulted to safe fallbacks (`""`, `0`, or `false`) so client applications never encounter null pointer crashes.

---

## 12. Items That Could Not Be Verified

- **Upstream Cache Purge Triggers**: How and when external admin systems or automated CMS pipelines trigger cache flushes could not be verified from the customer dashboard code alone.
- **Client App Storage Practices**: How third-party mobile apps or external website codebases store or cache widgets could not be verified from this backend repository.
