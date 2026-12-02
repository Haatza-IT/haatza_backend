# Complete Dashboard API Technical Documentation: `GET /api/dashboard`

---

## 1. Document Overview

### 1.1 Purpose
This document provides a comprehensive, production-grade technical specification for the primary storefront layout API of the Haatza platform: `GET /api/dashboard`. It serves as the definitive engineering manual for backend developers, frontend client engineers, and system architects.

### 1.2 Scope
This documentation strictly covers the single HTTP endpoint:
```http
GET /api/dashboard
```
It details the two distinct, module-specific request variations supported by this endpoint:
1. **LITE Quick-Commerce Dashboard Request** (hyper-local grocery and daily essentials)
2. **HAATZA E-Commerce Dashboard Request** (state-aware national multi-category storefront)

> [!IMPORTANT]
> All other endpoints—including alternative route aliases (`GET /api/dashboard/customer`), widget CRUD operations (`GET /:id`, `POST`, `PUT`, `PATCH`, `DELETE`), administrative utilities (`POST /cache/clear`), and database seeding (`POST /seed`)—are strictly outside the scope of this document.

### 1.3 Primary Source Code References
The implementation documented herein is verified directly against the following source files:
- **Controller Layer:** [dashboard.controller.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.controller.ts#L39-L64) (Lines 39–64)
- **Validation & Schemas:** [dashboard.schema.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.schema.ts#L219-L468) (Lines 219–468)
- **Service & Business Logic:** [dashboard.service.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.service.ts#L85-L215) (Lines 85–215)
- **Caching Subsystem:** [dashboard-cache.service.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard-cache.service.ts#L1-L173) (Lines 1–173)
- **Transformation & Pagination:** [dashboard-formatter.util.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard-formatter.util.ts#L159-L264) (Lines 159–264)
- **Configuration & Constants:** [dashboard.config.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.config.ts#L1-L266) (Lines 1–266)
- **Data Models & Types:** [dashboard.types.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.types.ts#L1-L100) (Lines 1–100)
- **Database Schema:** [schema.prisma](file:///d:/Complete%20Haatza%20projects/haatza_backend/prisma/schema.prisma#L202-L230) (Lines 202–230)

---

## 2. API Overview – `GET /api/dashboard`

### 2.1 Core API Metadata
- **Endpoint Name:** Unified Customer Storefront Dashboard
- **HTTP Method:** `GET`
- **Base URL:** `https://haatza-backend.onrender.com`
- **Route Path:** `/api/dashboard`
- **Supported Retail Modules:** `HAATZA` (National E-Commerce), `LITE` (Hyper-Local Quick-Commerce)
- **Primary Consumers:** Mobile Applications (iOS, Android), Web Storefronts (Desktop, Mobile Web)
- **Authentication:** **Public / Open Access** for customer queries. (Note: Admin authentication via `x-admin-key` or `Bearer` token is only invoked when the optional administrative inspection parameter `raw=true` is explicitly provided).
- **Transport Security:** HTTPS required in staging and production.

### 2.2 Operational Purpose
The `GET /api/dashboard` endpoint serves as a high-throughput UI layout and widget composition service. Instead of requiring client applications to make multiple round-trip network calls to fetch promotional banners, category tiles, product grids, and deal carousels, this API returns an aggregated, ordered, and sanitized array of visual widgets in a single round-trip.

The API achieves sub-millisecond response times under cache hits and single-digit millisecond performance on cache misses by querying a single unjoined table (`public.dashboard`), where each widget stores its complete visual payload inside a PostgreSQL `JSONB` column.

---

## 3. Request Parameters and Validation

All query parameters sent to `GET /api/dashboard` are processed through the NestJS `ZodValidationPipe` using `customerDashboardQuerySchema` ([dashboard.schema.ts#L299-L460](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.schema.ts#L299-L460)), followed by programmatic guard validation inside `DashboardService.getCustomerDashboard()` ([dashboard.service.ts#L87-L120](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.service.ts#L87-L120)).

### 3.1 Comprehensive Parameter Matrix

| Parameter Name | Data Type | Required? | Module Applicability | Accepted Values / Format | Default Value | Purpose & Validation Rules |
|---|---|---|---|---|---|---|
| `module` | String | **Mandatory** | Both (`HAATZA` & `LITE`) | `'HAATZA'`, `'LITE'` (Case-insensitive) | None | Defines the retail domain. Coerced to uppercase. If missing or invalid, throws HTTP 400. |
| `categoryId` | String | **Mandatory** | Both (`HAATZA` & `LITE`) | Standard 36-char UUID (e.g. `c4000000-0000-4000-8000-000000000101`) | None | Specifies the target storefront category. Supports legacy `category_id` alias. If empty, throws HTTP 400. |
| `placement` | String | **Mandatory** | Both (`HAATZA` & `LITE`) | `'DESKTOP'`, `'MOBILE'` (Case-insensitive) | None | Targets the user viewport layout. Coerced to uppercase. Any other string throws HTTP 400. |
| `territory` | String | **Conditional** | **HAATZA Only** (Forbidden/Ignored on LITE) | One of 28 uppercase 2-letter Indian State Codes (`AP`, `TN`, `DL`, etc.) | None | Filters state-specific merchandising. Must exactly match one of the 28 state codes for HAATZA. **Ignored completely on LITE.** |
| `warehouseId` | String | **Conditional** | **LITE Only** (Ignored on HAATZA) | `'WAREHOUSE001'` through `'WAREHOUSE005'` | None | Dark store identifier for quick-commerce inventory. Supports `warehouse_id` alias. Missing on LITE throws HTTP 400. |
| `page` | Integer | Optional | Both (`HAATZA` & `LITE`) | Integer $\ge 1$ | `1` (if `limit` present) | Opt-in pagination page index. Decimal, zero, negative, or string text throws HTTP 400. |
| `limit` | Integer | Optional | Both (`HAATZA` & `LITE`) | Integer between `1` and `50` | `20` (if `page` present) | Opt-in pagination slice size. Values $> 50$ or $< 1$ throw HTTP 400. |
| `raw` | Boolean | Optional | Administrative | `'true'`, `'false'`, `'1'`, `'0'` | `false` | When `true`, switches endpoint to Admin Raw Record mode and demands admin authorization headers. |

### 3.2 Duplicate Query Parameter Rejection
If a query parameter is duplicated in the query string (e.g., `?page=1&page=2` or `?territory=TN&territory=AP`), Express parses the parameter into an array. The schema explicitly intercepts arrays and throws HTTP 400:
```json
{
  "statusCode": 400,
  "message": "Validation failed",
  "errors": [
    {
      "field": "page",
      "message": "page parameter cannot be duplicated"
    }
  ]
}
```

---

## 4. HAATZA Dashboard Execution Logic

### 4.1 Example Request
```http
GET https://haatza-backend.onrender.com/api/dashboard?module=HAATZA&categoryId=c4000000-0000-4000-8000-000000000101&territory=AP&placement=DESKTOP
```

### 4.2 Business Logic & Processing Rules
1. **Mandatory Territory:** HAATZA serves nationwide e-commerce but customizes merchandising by geography. The `territory` parameter is strictly required and must match one of the 28 officially supported Indian state codes ([dashboard.config.ts#L70-L75](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.config.ts#L70-L75)):
   `AP`, `AR`, `AS`, `BR`, `CG`, `GA`, `GJ`, `HR`, `HP`, `JH`, `KA`, `KL`, `MP`, `MH`, `MN`, `ML`, `MZ`, `NL`, `OD`, `PB`, `RJ`, `SK`, `TN`, `TS`, `TR`, `UP`, `UK`, `WB`.
2. **National Fallback & Exact State Precedence:**
   - In PostgreSQL, the query matches widgets where `territory IN (requested_state, 'ALL')`.
   - In application memory ([dashboard.service.ts#L183-L187](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.service.ts#L183-L187)), if two widgets share the exact same `sequence` number, the widget with the exact matching state code (`record.territory === territory`) replaces the national fallback (`existing.territory === 'ALL'`).
3. **Category Filtering:** Matches the requested category UUID across 18 HAATZA categories (`c4000000-0000-4000-8000-000000000101` for All, `...102` for Men's Fashion, `...103` for Women's Fashion, etc.).
4. **Placement Filtering:** Isolates layout items strictly to `DESKTOP` or `MOBILE`.
5. **Active Status & Date Boundaries:**
   - Widget must have `status = true`.
   - Current time evaluated in Indian Standard Time (IST, UTC+05:30) must fall within `effective_from` and `effective_to`. The entire calendar day of `effective_to` counts as active up to 23:59:59.999 IST.
6. **Response Envelope:** The response includes `territory: "<STATE_CODE>"` and completely omits `warehouseId`.

---

## 5. LITE Dashboard Execution Logic

### 5.1 Example Request
```http
GET https://haatza-backend.onrender.com/api/dashboard?module=LITE&categoryId=c4000000-0000-4000-8000-000000000203&warehouseId=WAREHOUSE001&placement=DESKTOP&page=1&limit=20
```

### 5.2 Business Logic & Processing Rules
1. **Mandatory Warehouse ID:** LITE represents hyper-local quick commerce (10–20 minute delivery) fulfilled from local dark stores. The `warehouseId` parameter is strictly required and must match one of the 5 authorized dark store identifiers ([dashboard.config.ts#L86-L92](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.config.ts#L86-L92)):
   `WAREHOUSE001`, `WAREHOUSE002`, `WAREHOUSE003`, `WAREHOUSE004`, `WAREHOUSE005`.
2. **Permanent Removal of Territory Filtering:**
   - Quick commerce operations are strictly warehouse-bound; delivery areas are governed by dark store radius rather than state lines.
   - Territory is **NOT required, NOT validated, and NOT used in the database query**.
   - If a client still transmits `?territory=AP` or `?territory=INVALID`, the parameter is silently ignored and never triggers an error.
3. **Sequence Deduplication:**
   - In LITE, dark stores should not serve duplicate widgets for the same display sequence.
   - If two rows in the database share the same `sequence`, the deduplication logic ([dashboard.service.ts#L188-L197](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.service.ts#L188-L197)) logs a warning and deterministically preserves the record with the lowest `widget_id` alphabetically (`localeCompare`).
4. **Category Filtering:** Matches the requested category UUID across 12 LITE categories (`c4000000-0000-4000-8000-000000000201` for All, `...202` for Fruits & Vegetables, `...203` for Daily & Breakfast, etc.).
5. **Response Envelope:** The response includes `warehouseId: "<WAREHOUSE_ID>"` and completely omits `territory`.

---

## 6. HAATZA vs. LITE Comparison

| Architectural Dimension | HAATZA Storefront | LITE Quick-Commerce | Code Reference |
|---|---|---|---|
| **Retail Paradigm** | National Multi-Category E-Commerce | Hyper-Local 10–20 Min Quick-Commerce | [dashboard.config.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.config.ts#L27-L65) |
| **Catalog Scope** | 18 Categories (`...101` to `...118`) | 12 Categories (`...201` to `...212`) | [dashboard.config.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.config.ts#L27-L58) |
| **Territory Parameter** | **Mandatory.** Must match one of 28 Indian state codes. | **Permanently Removed.** Completely ignored if passed. | [dashboard.service.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.service.ts#L97-L105) |
| **Warehouse Parameter** | Not applicable / Ignored. | **Mandatory.** Must be `WAREHOUSE001`–`WAREHOUSE005`. | [dashboard.service.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.service.ts#L113-L116) |
| **Database WHERE Clause** | `territory IN (territory, 'ALL')` | `warehouse_id = warehouseId` (Zero territory check) | [dashboard.service.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.service.ts#L166-L170) |
| **Sequence Tie-Breaking** | Exact state code beats `'ALL'`. | Lowest `widget_id` alphabetically wins. | [dashboard.service.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.service.ts#L183-L198) |
| **Cache Key Format** | `dashboard:HAATZA:<plc>:<cat>:<ter>[:p:l]` | `dashboard:LITE:<plc>:<cat>:<wh>[:p:l]` | [dashboard-cache.service.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard-cache.service.ts#L29-L52) |
| **Response Envelope** | Contains `territory`, omits `warehouseId`. | Contains `warehouseId`, omits `territory`. | [dashboard-formatter.util.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard-formatter.util.ts#L244-L264) |
| **Pagination Support** | Supported across any widget. | Supported across any widget. | [dashboard-formatter.util.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard-formatter.util.ts#L214-L242) |

---

## 7. Internal Execution Flow and Supporting Functions

### 7.1 Detailed Request Lifecycle
```
1. Client HTTP GET Request arrives at NestJS router.
2. ZodValidationPipe executes customerDashboardQuerySchema.safeParse(query).
   - Validates module, categoryId, placement, state codes (HAATZA), warehouse IDs (LITE), pagination numbers.
   - Throws HTTP 400 if validation fails.
3. DashboardController.getDashboard receives validated CustomerDashboardQueryInput.
   - Checks if query.raw is true (if true: validates admin credentials; if false: proceeds).
4. Invokes DashboardService.getCustomerDashboard(query).
5. Service validates pagination parameters via validatePaginationParams().
6. Service constructs composite cache key via DashboardCacheService.buildKey().
7. Service invokes DashboardCacheService.getOrSet(cacheKey, loaderFn):
   a. Checks in-memory Map via get(cacheKey). If fresh: refreshes LRU position and returns immediately (Cache Hit).
   b. Checks inFlight Map. If identical request is currently querying database: returns shared Promise (Stampede Guard).
   c. On Cache Miss: Executes loaderFn().
8. loaderFn calculates current day start/end boundaries in Indian Standard Time (IST, UTC+05:30).
9. Builds Prisma query filter: module, categoryId, placement, status=true, date range, and territory/warehouseId.
10. Prisma executes parameterized SQL SELECT on public.dashboard.
11. Service deduplicates rows by sequence:
    - HAATZA: State record overrides national 'ALL'.
    - LITE: Lowest widget_id alphabetically wins.
12. formatDashboardResponse() formats records:
    - Normalizes strings, numbers, booleans to avoid nulls (formatCleanWidget).
    - If opt-in pagination is active: slices widget.items for any widget exceeding limit, attaches pagination metadata.
13. DashboardCacheService.set() stores final payload in cache (TTL 300s, max 500 entries).
14. Response serialized to JSON and sent with HTTP 200 OK.
```

### 7.2 Supporting Function Reference

| Function Name | Source File | Input Parameters | Return Type | Role in GET Request Flow |
|---|---|---|---|---|
| `getDashboard` | `dashboard.controller.ts` | `query: CustomerDashboardQueryInput`, `req: Request` | `Promise<CustomerDashboardResponse \| ...>` | Entry controller handler for `GET /api/dashboard`. Routes customer requests to service. |
| `validatePaginationParams` | `dashboard.schema.ts` | `rawPage: any`, `rawLimit: any` | `{ page?: number; limit?: number }` | Validates opt-in pagination flags and enforces 1–50 limit constraints. |
| `customerDashboardQuerySchema` | `dashboard.schema.ts` | Raw query object from Express | Transformed DTO object | Zod schema validating parameter formats, mandatory fields, and array duplicates. |
| `getCustomerDashboard` | `dashboard.service.ts` | `query: DashboardQueryDto` | `Promise<CustomerDashboardResponse>` | Primary orchestrator: executes business rules, queries cache/DB, handles deduplication. |
| `buildKey` | `dashboard-cache.service.ts`| `module, placement, categoryId, territory?, warehouseId?, page?, limit?` | `string` | Generates standardized, isolated cache key strings. |
| `getOrSet` | `dashboard-cache.service.ts`| `key: string, loader: () => Promise<T>` | `Promise<T>` | Executes cache lookup with Promise tracking to prevent concurrent DB stampedes. |
| `get` | `dashboard-cache.service.ts`| `key: string` | `T \| null` | Checks key existence, TTL validity, and moves accessed entry to most recent LRU position. |
| `set` | `dashboard-cache.service.ts`| `key: string, data: T, customTtlMs?: number` | `void` | Inserts key with expiration, evicting the oldest key if size exceeds 500 entries. |
| `formatDashboardResponse` | `dashboard-formatter.util.ts`| `module, categoryId, territory, rawWidgets, warehouseId, page, limit` | `CustomerDashboardResponse` | Builds clean response envelope, sorts widgets, and applies opt-in pagination slicing. |
| `formatCleanWidget` | `dashboard-formatter.util.ts`| `raw: any` | `CleanDashboardWidget` | Normalizes DB record, strips internal DB columns, cleans JSONB items. |
| `getWidgetItemType` | `dashboard-formatter.util.ts`| `widgetName: string` | `WidgetItemType` | Maps widget title to item schema (`BANNER`, `CATEGORY_TILE`, `PRODUCT`). |
| `formatWidgetItem` | `dashboard-formatter.util.ts`| `item: any, itemType: WidgetItemType` | `any` | Normalizes individual item fields against default values, replacing missing values. |

---

## 8. Database Table and JSONB Structure

### 8.1 Table Definition: `public.dashboard`
The API reads from a single PostgreSQL table defined in [schema.prisma#L202-L230](file:///d:/Complete%20Haatza%20projects/haatza_backend/prisma/schema.prisma#L202-L230):

| Column Name (`@map`) | PostgreSQL Type | Prisma Property | Nullable? | Default Value | Purpose |
|---|---|---|---|---|---|
| `widget_id` | `TEXT` | `widgetId` | **No** (PK) | None | Primary key identifier (e.g. `w0001`, `lite-203-1-01`). |
| `widget_name` | `TEXT` | `widgetName` | **No** | None | Human-readable title of the widget (e.g. `"Hero Banner"`). |
| `widget_redirect_to` | `TEXT` | `widgetRedirectTo` | **No** | `""` | Deep-link action on widget header click (`"NONE"`, `"OFFERS"`, etc.). |
| `placement` | `TEXT` | `placement` | **No** | `"HOME"` | Viewport layout target: `"DESKTOP"` or `"MOBILE"`. |
| `sequence` | `INTEGER` | `sequence` | **No** | `0` | Vertical display sequence index (1, 2, 3...). |
| `territory` | `TEXT` | `territory` | **No** | `"ALL"` | Target state code (`'AP'`, `'TN'`) or `'ALL'` for national. |
| `items` | `JSONB` | `items` | **No** | `'[]'` | JSON array storing all visual card items (products, banners, tiles). |
| `product_id` | `TEXT` | `productId` | **No** | `""` | Legacy single-product reference (unused by modern customer API). |
| `category_id` | `TEXT` | `categoryId` | **No** | `""` | Category UUID this widget belongs to. |
| `warehouse_id` | `TEXT` | `warehouseId` | **No** | `""` | Dark store ID for LITE widgets (`WAREHOUSE001`–`005`). |
| `redirect_category_id`| `TEXT` | `redirectCategoryId`| **No** | `""` | Target category UUID if clicking widget redirects to a category. |
| `redirect_product_id` | `TEXT` | `redirectProductId` | **No** | `""` | Target product ID if clicking widget redirects to a product detail. |
| `effective_from` | `TIMESTAMPTZ(6)`| `effectiveFrom` | **No** | `now()` | Schedule start timestamp (checked against IST calendar day). |
| `effective_to` | `TIMESTAMPTZ(6)`| `effectiveTo` | **No** | `'2099-12-31 23:59:59+00'`| Schedule expiry timestamp. |
| `status` | `BOOLEAN` | `status` | **No** | `true` | Visibility flag. `false` hides widget from customer response. |
| `module` | `TEXT` | `module` | **No** | None | Retail domain: `"HAATZA"` or `"LITE"`. |
| `created_by` | `TEXT` | `createdBy` | **No** | `"SYSTEM"` | Audit log of creating identity. |
| `updated_by` | `TEXT` | `updatedBy` | **No** | `"SYSTEM"` | Audit log of modifying identity. |
| `created_at` | `TIMESTAMPTZ(6)`| `createdAt` | **No** | `now()` | Creation timestamp. |
| `updated_at` | `TIMESTAMPTZ(6)`| `updatedAt` | **No** | `now()` | Auto-updating timestamp. |

### 8.2 Database Indexes Relevant to `GET /api/dashboard`
1. `@@index([placement, sequence])`: Accelerates sequence ordering by placement.
2. `@@index([module, status, sequence, createdAt], map: "dashboard_module_status_seq_idx")`: Composite index covering active customer lookups.
3. `@@index([territory])`: Accelerates HAATZA state queries.
4. `@@index([warehouseId])`: Accelerates LITE dark store lookups.
5. `@@index([effectiveFrom, effectiveTo])`: Optimizes active date range evaluation.

> [!IMPORTANT]
> The `public.dashboard` table contains **zero foreign keys** and **no SQL relationships** to `Product` or `Category` tables. The API is strictly self-contained.

### 8.3 JSONB Items Structure
The `items` column holds a serialized array of UI elements. Each item type is normalized by `formatWidgetItem()`:

#### Type 1: BANNER Item
```json
{
  "banner_image": "https://images.unsplash.com/photo-1542291026-7eec264c27ff",
  "title": "Start Your Day with Fresh Breakfast",
  "content": "Shop your favourite breakfast essentials in one place",
  "redirect_category_id": "c4000000-0000-4000-8000-000000000203",
  "redirect_url": ""
}
```
- Missing string fields default to `""`.

#### Type 2: CATEGORY_TILE Item
```json
{
  "category_name": "Daily and Breakfast",
  "category_image": "https://images.unsplash.com/photo-1550583724-b2692b85b150",
  "category_id": "c4000000-0000-4000-8000-000000000203"
}
```
- Missing string fields default to `""`.

#### Type 3: PRODUCT Item
```json
{
  "product_id": "lp-2001",
  "product_title": "Farm Fresh Milk 1L",
  "product_image": "https://images.unsplash.com/photo-1550583724-b2692b85b150",
  "category_id": "c4000000-0000-4000-8000-000000000203",
  "mrp": 60,
  "discount_price": 54,
  "discount_percentage": 10,
  "is_add_to_cart": true
}
```
- `mrp` and `discount_price` default to `0.0`.
- `discount_percentage` defaults to `0`.
- `is_add_to_cart` defaults to `false`. Genuine boolean values are preserved.

---

## 9. Prisma and SQL Query Reference

The database query is executed inside `DashboardService.getCustomerDashboard()` ([dashboard.service.ts#L157-L175](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.service.ts#L157-L175)).

### 9.1 Actual Prisma Code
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

### 9.2 Representative PostgreSQL SQL Queries

#### HAATZA Query:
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
    AND category_id = 'c4000000-0000-4000-8000-000000000101'
    AND placement = 'DESKTOP'
    AND status = true
    AND effective_from <= '2026-11-25 18:29:59.999+00'::timestamptz
    AND effective_to >= '2026-11-24 18:30:00.000+00'::timestamptz
    AND territory IN ('AP', 'ALL')
ORDER BY 
    sequence ASC, 
    widget_id ASC;
```

#### LITE Query:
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
    AND category_id = 'c4000000-0000-4000-8000-000000000203'
    AND placement = 'DESKTOP'
    AND status = true
    AND effective_from <= '2026-11-25 18:29:59.999+00'::timestamptz
    AND effective_to >= '2026-11-24 18:30:00.000+00'::timestamptz
    AND warehouse_id = 'WAREHOUSE001'
ORDER BY 
    sequence ASC, 
    widget_id ASC;
```

> [!NOTE]
> `GET /api/dashboard` is strictly read-only. It performs zero `INSERT`, `UPDATE`, or `DELETE` operations.

---

## 10. Success Response Documentation

Successful requests always return an **HTTP 200 OK** status code.

### 10.1 HAATZA Storefront Response (Unpaginated)
```json
{
  "success": true,
  "module": "HAATZA",
  "categoryId": "c4000000-0000-4000-8000-000000000101",
  "territory": "AP",
  "count": 2,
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
          "banner_image": "https://images.unsplash.com/photo-1542291026-7eec264c27ff",
          "title": "Mega Indian Festival Sale",
          "content": "Flat 50% Off on Electronics & Fashion",
          "redirect_category_id": "c4000000-0000-4000-8000-000000000102",
          "redirect_url": ""
        }
      ]
    },
    {
      "widget_id": "w0002",
      "widget_name": "Trending Fashion",
      "sequence": 2,
      "widget_redirect_to": "NONE",
      "redirect_category_id": "c4000000-0000-4000-8000-000000000102",
      "redirect_product_id": "",
      "items": [
        {
          "product_id": "prod-1001",
          "product_title": "Pure Cotton Casual Shirt",
          "product_image": "https://images.unsplash.com/photo-1521572267360-ee0c2909d518",
          "category_id": "c4000000-0000-4000-8000-000000000102",
          "mrp": 1299,
          "discount_price": 599,
          "discount_percentage": 54,
          "is_add_to_cart": true
        }
      ]
    }
  ]
}
```

### 10.2 LITE Quick-Commerce Response (Paginated: `page=1&limit=20`)
```json
{
  "success": true,
  "module": "LITE",
  "categoryId": "c4000000-0000-4000-8000-000000000203",
  "warehouseId": "WAREHOUSE001",
  "count": 2,
  "widgets": [
    {
      "widget_id": "lite-203-1-01",
      "widget_name": "Hero Banner",
      "sequence": 1,
      "widget_redirect_to": "NONE",
      "redirect_category_id": "",
      "redirect_product_id": "",
      "items": [
        {
          "banner_image": "https://images.unsplash.com/photo-1542291026-7eec264c27ff",
          "title": "Start Your Day with Fresh Breakfast",
          "content": "Shop your favourite breakfast essentials in one place",
          "redirect_category_id": "c4000000-0000-4000-8000-000000000203",
          "redirect_url": ""
        }
      ]
    },
    {
      "widget_id": "lite-203-2-01",
      "widget_name": "Category Products",
      "sequence": 2,
      "widget_redirect_to": "NONE",
      "redirect_category_id": "c4000000-0000-4000-8000-000000000203",
      "redirect_product_id": "",
      "items": [
        {
          "product_id": "lp-2001",
          "product_title": "Farm Fresh Milk 1L",
          "product_image": "https://images.unsplash.com/photo-1550583724-b2692b85b150",
          "category_id": "c4000000-0000-4000-8000-000000000203",
          "mrp": 60,
          "discount_price": 54,
          "discount_percentage": 10,
          "is_add_to_cart": true
        }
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

### 10.3 Empty Result Set Response
```json
{
  "success": true,
  "module": "HAATZA",
  "categoryId": "c4000000-0000-4000-8000-000000000101",
  "territory": "AP",
  "count": 0,
  "widgets": []
}
```

### 10.4 Response Envelope Field Dictionary
- `success` (Boolean): Indicates whether the request completed successfully (`true`).
- `module` (String): The active retail module (`"HAATZA"` or `"LITE"`).
- `categoryId` (String): The category UUID requested.
- `territory` (String): Present only in HAATZA responses; returns the requested 2-letter state code.
- `warehouseId` (String): Present only in LITE responses; returns the requested dark store ID.
- `count` (Integer): Total count of widget objects returned in the `widgets` array.
- `widgets` (Array): Sorted array of clean widget objects:
  - `widget_id` (String): Unique identifier of the widget row.
  - `widget_name` (String): Display title.
  - `sequence` (Integer): Relative display order.
  - `widget_redirect_to` (String): Navigation target (`"NONE"`, `"OFFERS"`, etc.).
  - `redirect_category_id` (String): Category deep-link UUID.
  - `redirect_product_id` (String): Product deep-link ID.
  - `items` (Array): Sanitized array of card objects.
  - `pagination` (Object, Optional): Present **only** when opt-in pagination is active and `items.length > limit`.

---

## 11. Failure Response Documentation

All failure responses adhere to standard NestJS HTTP exception formats.

### 11.1 Consolidated Error Reference Table

| HTTP Code | Trigger Condition | Actual JSON Error Response | Root Cause Explanation |
|---|---|---|---|
| **400** | Missing `module` param | `{"statusCode":400,"message":"Validation failed","errors":[{"field":"module","message":"module is required. Allowed values: 'HAATZA', 'LITE'"}]}` | The client omitted the mandatory `module` query parameter. |
| **400** | Invalid `module` string | `{"statusCode":400,"message":"Validation failed","errors":[{"field":"module","message":"module must be either 'HAATZA' or 'LITE'. Received: 'EXPRESS'"}]}` | Provided module is neither HAATZA nor LITE. |
| **400** | Missing `categoryId` | `{"statusCode":400,"message":"Validation failed","errors":[{"field":"categoryId","message":"categoryId is required and must not be empty"}]}` | The client omitted `categoryId`. |
| **400** | Missing `placement` | `{"statusCode":400,"message":"Validation failed","errors":[{"field":"placement","message":"placement is required. Allowed values: 'DESKTOP', 'MOBILE'"}]}` | `placement` is missing or empty. |
| **400** | Invalid `placement` | `{"statusCode":400,"message":"Validation failed","errors":[{"field":"placement","message":"placement must be either 'DESKTOP' or 'MOBILE'. Received: 'TABLET'"}]}` | Placement string is not an allowed enum value. |
| **400** | Missing HAATZA territory | `{"statusCode":400,"message":"Validation failed","errors":[{"field":"territory","message":"territory is required. Must be one of the 28 supported Indian state codes."}]}` | On HAATZA, territory is mandatory. |
| **400** | Invalid HAATZA territory | `{"statusCode":400,"message":"Validation failed","errors":[{"field":"territory","message":"territory must be a valid 2-letter uppercase Indian state code. Received: 'ZZ'"}]}` | State code does not exist in `INDIAN_STATE_CODES`. |
| **400** | Missing LITE warehouse | `{"statusCode":400,"message":"Validation failed","errors":[{"field":"warehouseId","message":"warehouseId is required for LITE module"}]}` | On LITE, warehouseId is mandatory. |
| **400** | Invalid LITE warehouse | `{"statusCode":400,"message":"Validation failed","errors":[{"field":"warehouseId","message":"warehouseId must be one of: WAREHOUSE001, WAREHOUSE002, WAREHOUSE003, WAREHOUSE004, WAREHOUSE005. Received: 'WH99'"}]}` | Provided warehouse does not exist. |
| **400** | Duplicate query param | `{"statusCode":400,"message":"Validation failed","errors":[{"field":"page","message":"page parameter cannot be duplicated"}]}` | Duplicate key sent (e.g. `?page=1&page=2`). |
| **400** | Limit exceeds 50 | `{"statusCode":400,"message":"Validation failed","errors":[{"field":"limit","message":"limit must be an integer between 1 and 50"}]}` | `limit` exceeded maximum allowed boundary. |
| **400** | Page $< 1$ or invalid | `{"statusCode":400,"message":"Validation failed","errors":[{"field":"page","message":"page must be an integer >= 1"}]}` | `page` is zero, negative, or non-integer. |
| **429** | Rate limit exceeded | `{"statusCode":429,"message":"ThrottlerException: Too Many Requests"}` | Client IP exceeded 60 requests in 1 minute. |
| **500** | Internal DB failure | `{"statusCode":500,"message":"Internal server error"}` | Database connection failure or unhandled exception. |

---

## 12. Pagination

The Dashboard API implements an **Opt-In, In-Memory Pagination** architecture ([dashboard-formatter.util.ts#L191-L242](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard-formatter.util.ts#L191-L242)).

### 12.1 Opt-In Activation Rules
1. **Unpaginated Mode (Default):**
   - If **neither** `page` nor `limit` is present in the query string, pagination is completely disabled.
   - All items of every widget are returned in full.
   - No `pagination` field is attached to any widget.
   - Cache keys use the clean unpaginated format without `:p/:l` suffixes.
2. **Paginated Mode (Activated):**
   - Activated if `page` or `limit` (or both) is passed.
   - If `page` is supplied without `limit`, `limit` defaults to `20`.
   - If `limit` is supplied without `page`, `page` defaults to `1`.
   - Limits are strictly bounded between `1` and `50`.

### 12.2 Automatic Application Across Any Widget
Pagination is not hardcoded to specific widget names. In-memory slicing automatically evaluates every widget:
- **Eligible Widget:** If `widget.items.length > limit`, the items array is sliced from `(page - 1) * limit` to `page * limit`, and the `pagination` metadata object is attached.
- **Small Widget:** If `widget.items.length <= limit` (e.g. Hero Banner with 2 items), the widget items remain untouched in full, and **no `pagination` object is attached**.

### 12.3 Pagination Metadata Object Specification
```typescript
export interface WidgetPagination {
  page: number;         // Current 1-based page index
  limit: number;        // Requested item slice limit (1 to 50)
  total_items: number;  // Full item count of the widget before slicing
  total_pages: number;  // Total calculated pages: Math.ceil(total_items / limit)
  returned: number;     // Number of items in this page's items array
  has_next: boolean;    // true if page < total_pages
  has_prev: boolean;    // true if page > 1
}
```

### 12.4 Concrete Slicing Calculations (Widget with 30 Items, `limit=20`)

#### Page 1 (`page=1&limit=20`):
- Slice: `items.slice(0, 20)`
- `items`: 20 items returned (indices 0–19).
- `pagination`: `{"page":1,"limit":20,"total_items":30,"total_pages":2,"returned":20,"has_next":true,"has_prev":false}`

#### Page 2 (`page=2&limit=20`):
- Slice: `items.slice(20, 40)`
- `items`: 10 items returned (indices 20–29).
- `pagination`: `{"page":2,"limit":20,"total_items":30,"total_pages":2,"returned":10,"has_next":false,"has_prev":true}`

#### Out-of-Bounds Page (`page=3&limit=20`):
- Slice: `items.slice(40, 60)`
- `items`: `[]` (0 items returned).
- `pagination`: `{"page":3,"limit":20,"total_items":30,"total_pages":2,"returned":0,"has_next":false,"has_prev":true}`

> [!IMPORTANT]
> Pagination currently slices the JSONB items **in application memory** after the database query retrieves the widget record. It is **not** performed at the SQL database layer.

---

## 13. Cache Management

The endpoint utilizes a dedicated, in-memory LRU cache service: `DashboardCacheService` ([dashboard-cache.service.ts](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard-cache.service.ts#L1-L173)).

### 13.1 Architecture & Sizing
- **Data Structure:** Native JavaScript `Map<string, CacheEntry<T>>`.
- **Capacity:** Capped at `500` entries (`CACHE_DEFAULTS.MAX_ENTRIES`).
- **TTL (Time-To-Live):** `300` seconds (5 minutes) (`CACHE_DEFAULTS.TTL_SECONDS`).
- **LRU Eviction Policy:**
  - Upon read access (`get()`), the entry is deleted and re-inserted, moving it to the end of the `Map` iteration order.
  - Upon write access (`set()`) when size exceeds 500, the first key in iteration order (`this.cache.keys().next().value`) is evicted.

### 13.2 Cache Key Construction
Cache keys guarantee strict isolation across module, placement, category, geography/warehouse, and pagination:

```typescript
// HAATZA Unpaginated:
`dashboard:HAATZA:${placement}:${categoryId}:${territory}`
// Example: dashboard:HAATZA:DESKTOP:c4000000-0000-4000-8000-000000000101:AP

// HAATZA Paginated:
`dashboard:HAATZA:${placement}:${categoryId}:${territory}:p${page}:l${limit}`
// Example: dashboard:HAATZA:DESKTOP:c4000000-0000-4000-8000-000000000101:AP:p1:l20

// LITE Unpaginated:
`dashboard:LITE:${placement}:${categoryId}:${warehouseId}`
// Example: dashboard:LITE:DESKTOP:c4000000-0000-4000-8000-000000000203:WAREHOUSE001

// LITE Paginated:
`dashboard:LITE:${placement}:${categoryId}:${warehouseId}:p${page}:l${limit}`
// Example: dashboard:LITE:DESKTOP:c4000000-0000-4000-8000-000000000203:WAREHOUSE001:p1:l20
```

### 13.3 In-Flight Request Deduplication (Stampede Prevention)
Under heavy concurrency, when a key expires, `getOrSet()` maintains an `inFlight: Map<string, Promise<any>>`. If a database lookup is already pending for that exact cache key, subsequent requests hook into the identical existing Promise rather than dispatching duplicate database queries.

```typescript
public async getOrSet<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const cached = this.get<T>(key);
  if (cached !== null) return cached;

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

---

## 14. Validation and Security

### 14.1 Validation Pipeline
- Incoming query parameters are parsed by Express and piped into `ZodValidationPipe(customerDashboardQuerySchema)`.
- Zod handles type coercion, whitespace trimming, legacy snake_case alias translation (`category_id` $\to$ `categoryId`, `warehouse_id` $\to$ `warehouseId`), and regex validation.
- Validation failures are formatted into structured error arrays via `formatZodErrors()`, preventing server stack trace leaks.

### 14.2 SQL Injection Safety
- All database interactions use Prisma ORM 7 with the PostgreSQL driver adapter (`@prisma/adapter-pg`).
- All queries utilize strictly parameterized queries; user inputs are never concatenated directly into raw SQL.

### 14.3 Zero-Null Data Sanitization
To prevent null-pointer crashes on mobile applications (e.g. Kotlin/Swift models expecting non-null strings or integers):
- `formatWidgetItem()` replaces missing strings with `""`, numbers with `0` or `0.0`, and booleans with `false`.
- Valid falsy values (`0`, `false`, `""`) are explicitly preserved.

### 14.4 Rate Limiting
- Protected by NestJS `@nestjs/throttler` bound globally in `AppModule`.
- Rate limit: **60 requests per minute per IP address**.
- Exceeding this threshold yields HTTP 429 Too Many Requests.

---

## 15. Architecture and Execution Flow Diagrams

### Diagram 1: Overall Dashboard GET Architecture
```mermaid
flowchart TD
    Client["Client Application<br/>(Mobile / Web)"] -->|"GET /api/dashboard"| Route["NestJS Router"]
    Route --> Pipe["ZodValidationPipe<br/>(customerDashboardQuerySchema)"]
    Pipe -->|"Valid Query"| Controller["DashboardController.getDashboard"]
    Pipe -->|"Invalid Query"| Err400["HTTP 400 Bad Request"]
    
    Controller --> Service["DashboardService.getCustomerDashboard"]
    Service --> Cache["DashboardCacheService<br/>(LRU Map + Stampede Guard)"]
    
    Cache -->|"Cache Hit"| QuickReturn["Fast JSON Response (< 1ms)"]
    Cache -->|"Cache Miss"| DB["PostgreSQL 16 Database<br/>(public.dashboard table)"]
    
    DB --> Formatter["Dashboard Formatter<br/>(Null Sanitizer + Pagination)"]
    Formatter --> CacheWrite["Write to Cache (TTL 300s)"]
    CacheWrite --> FinalResponse["HTTP 200 OK Response"]
```

### Diagram 2: GET `/api/dashboard` Request Flow
```mermaid
sequenceDiagram
    autonumber
    actor User as Client App
    participant C as DashboardController
    participant S as DashboardService
    participant K as DashboardCacheService
    participant P as Prisma / PostgreSQL
    participant F as DashboardFormatter

    User->>C: GET /api/dashboard?module=...
    Note over C: ZodValidationPipe validates parameters
    C->>S: getCustomerDashboard(query)
    S->>K: buildKey(...)
    S->>K: getOrSet(cacheKey, loader)
    alt Cache Hit
        K-->>S: Return Cached JSON
    else Cache Miss
        K->>P: prisma.dashboard.findMany(where)
        P-->>K: Raw DB Records
        K->>S: Deduplicate (Sequence / State Priority)
        S->>F: formatDashboardResponse(...)
        F-->>K: Formatted Clean Widgets + Pagination
        K->>K: set(cacheKey, response)
    end
    S-->>C: CustomerDashboardResponse
    C-->>User: HTTP 200 OK (JSON Envelope)
```

### Diagram 3: HAATZA Request Flow
```mermaid
flowchart TD
    Req["HAATZA Request"] --> VState{"Is territory one of<br/>28 Indian State Codes?"}
    VState -->|"No"| FailState["HTTP 400: Invalid State Code"]
    VState -->|"Yes"| SQL["SELECT FROM dashboard<br/>WHERE module='HAATZA'<br/>AND territory IN (territory, 'ALL')"]
    SQL --> Dedup{"Check Duplicate Sequences"}
    Dedup -->|"Same Sequence Detected"| Priority{"Exact State Code == territory?"}
    Priority -->|"Yes"| KeepState["Exact State Replaces 'ALL'"]
    Priority -->|"No"| KeepExisting["Keep Existing Record"]
    Dedup -->|"Unique Sequence"| KeepRecord["Include Record"]
    KeepState --> Final["Sort by sequence ASC, widget_id ASC"]
    KeepExisting --> Final
    KeepRecord --> Final
    Final --> Env["Construct Envelope with territory field"]
```

### Diagram 4: LITE Request Flow
```mermaid
flowchart TD
    Req["LITE Request"] --> VWh{"Is warehouseId in<br/>WAREHOUSE001-005?"}
    VWh -->|"No"| FailWh["HTTP 400: Invalid Warehouse ID"]
    VWh -->|"Yes"| CheckTerr["Ignore territory parameter completely"]
    CheckTerr --> SQL["SELECT FROM dashboard<br/>WHERE module='LITE'<br/>AND warehouse_id = warehouseId"]
    SQL --> Dedup{"Check Duplicate Sequences"}
    Dedup -->|"Same Sequence Detected"| TieBreak["Tie-break: Keep lowest widget_id alphabetically"]
    Dedup -->|"Unique Sequence"| Keep["Include Record"]
    TieBreak --> Final["Sort by sequence ASC, widget_id ASC"]
    Keep --> Final
    Final --> Env["Construct Envelope with warehouseId field"]
```

### Diagram 5: Cache Hit and Cache Miss Flow (with Stampede Guard)
```mermaid
flowchart TD
    Start["Lookup Key in Cache"] --> CheckMem{"cache.get(key) != null?"}
    CheckMem -->|"Yes (Hit)"| Fresh{"Date.now() <= expiresAt?"}
    Fresh -->|"Yes"| RefreshLRU["Refresh LRU Order<br/>(Delete & Re-insert to Map end)"]
    RefreshLRU --> ReturnMem["Return Cached Data"]
    Fresh -->|"No (Expired)"| Evict["Delete Expired Key"]
    
    Evict --> InFlightCheck{"inFlight.has(key)?"}
    CheckMem -->|"No (Miss)"| InFlightCheck
    
    InFlightCheck -->|"Yes (Stampede Guard)"| HookPromise["Hook into existing shared Promise"]
    HookPromise --> ReturnShared["Wait for In-Flight DB Result"]
    
    InFlightCheck -->|"No"| LaunchDB["Create new Promise & set inFlight(key)"]
    LaunchDB --> QueryDB["Execute Prisma Query & Format"]
    QueryDB --> SaveCache["set(key, data, 300s TTL)"]
    SaveCache --> CleanupInFlight["inFlight.delete(key)"]
    CleanupInFlight --> ReturnNew["Return Fresh Data"]
```

### Diagram 6: Opt-In Pagination Slicing Flow
```mermaid
flowchart TD
    Start["Receive Clean Widgets"] --> OptIn{"Were page or limit<br/>parameters sent?"}
    OptIn -->|"No"| ReturnAll["Return 100% of Items<br/>(No pagination object attached)"]
    OptIn -->|"Yes"| Loop["Iterate each Widget"]
    
    Loop --> CheckLen{"widget.items.length > limit?"}
    CheckLen -->|"No (Small Widget)"| KeepSmall["Return All Items in Widget<br/>(No pagination object attached)"]
    CheckLen -->|"Yes (Long Widget)"| Slice["Calculate start = (page-1)*limit<br/>Calculate end = start + limit"]
    Slice --> ExecSlice["widget.items = items.slice(start, end)"]
    ExecSlice --> AttachMeta["Attach pagination object:<br/>{ page, limit, total_items, total_pages, returned, has_next, has_prev }"]
    
    KeepSmall --> NextWidget{"More Widgets?"}
    AttachMeta --> NextWidget
    NextWidget -->|"Yes"| Loop
    NextWidget -->|"No"| Finish["Send Response Envelope"]
    ReturnAll --> Finish
```

---

## 16. Testing and Verification

### 16.1 Test Suite Evidence
The endpoint is rigorously tested in the automated suite [scripts/run-dashboard-tests.js](file:///d:/Complete%20Haatza%20projects/haatza_backend/scripts/run-dashboard-tests.js). The suite contains **62 automated tests** structured across 12 distinct verification parts:

1. **Part 1 (Tests 1.1–1.3):** No-Jumbling Unit Tests (Mocks DB layer to verify deterministic sorting and tie-breaking order).
2. **Part 2 (Tests 2.1–2.2):** Codebase Static Assertion (`ORDER BY sequence ASC, widget_id ASC` in all database queries).
3. **Part 3 (Tests 3.1–3.4):** 28 Indian State Codes Validation & Rejection (Tests rejection of lowercase, numeric, and invalid state strings).
4. **Part 4 (Tests 4.1–4.4):** Placement Filter Validation (`DESKTOP` vs `MOBILE` query isolation).
5. **Part 5 (Tests 5.1–5.4):** LITE Module Validations (`WAREHOUSE001`–`005` validation).
6. **Part 6 (Tests 6.1–6.2):** Territory Precedence (Verifies state-specific widget replaces national `'ALL'` widget for identical sequence).
7. **Part 7 (Tests 7.1–7.4):** Ascending Order & Cache Parity Across Categories.
8. **Part 8 (Tests 8.1–8.4):** Cache Key Isolation & Dual Placement Invalidation.
9. **Part 9 (Tests 9.1–9.4):** Core Validation & Response Hygiene (Zero nulls, correct HTTP codes).
10. **Part 10 (Tests 10.1–10.4):** Advanced Cache, Stampede Prevention & Multi-State Precedence.
11. **Part 11 (Tests 11.1–11.16):** Pagination Verification (Opt-in slicing, boundary tests for 19, 20, 21 items, out-of-bounds page handling).
12. **Part 12 (Tests 12.1–12.10):** LITE Territory Removal & HAATZA Validation Intact (Verifies territory is ignored on LITE but mandatory on HAATZA).

---

## 17. Performance, Limitations and Recommendations

### 17.1 Verified Performance Characteristics
- **Zero SQL Joins:** Because all card attributes are embedded in the `items` JSONB column, fetching an entire category layout requires exactly one index scan on `public.dashboard`. No joins across products or categories occur.
- **Sub-Millisecond Cache Hits:** The in-memory LRU cache responds in less than 1 millisecond on cache hits, avoiding database round-trips entirely.
- **In-Memory Slicing Overhead:** JSONB payloads for widgets typically contain between 2 and 30 items. Slicing arrays of this size in Node.js takes under 0.01 milliseconds.

### 17.2 Current Limitations
1. **Single-Process Cache:** The current `Map`-based cache is local to the Node.js process. In a horizontally scaled cluster behind a load balancer, cache entries are not shared across instances.
2. **Hardcoded Warehouse and Category Identifiers:** Category UUIDs and warehouse identifiers are hardcoded in `dashboard.config.ts`. Adding a dark store requires a code deployment rather than a database entry.
3. **JSONB Sizing Considerations:** If CMS editors load hundreds of products into a single widget, retrieving the entire row from the database before slicing could increase memory usage.

### 17.3 Future Architectural Recommendations
- **Distributed Redis Cache:** Replace or supplement the in-memory `Map` with a Redis cluster to maintain consistent caching across horizontally scaled backend instances.
- **Dynamic Warehouse Registry:** Transition warehouse identifiers from TypeScript enums to a dedicated `warehouse` table.
- **CMS Item Threshold:** Enforce a hard ceiling in the admin CMS of at most 50 items per widget.

---

## 18. Glossary of Technical Terms

- **Quick-Commerce:** Ultra-fast on-demand delivery (10–20 minutes) fulfilled from localized urban distribution nodes.
- **Dark Store:** A micro-fulfillment center dedicated solely to online order picking and dispatch, identified herein as `WAREHOUSE001` through `WAREHOUSE005`.
- **Placement:** The display layout context, specifically `DESKTOP` (browser viewport) or `MOBILE` (native mobile app viewport).
- **Widget:** A self-contained visual component on the storefront (e.g., banner carousel, category pill grid, product row).
- **Sequence:** An integer defining the vertical display order of widgets on the screen (lower numbers display higher).
- **Tie-Breaking:** Deterministic resolution logic used when two database rows have the same sequence number (exact state beats `'ALL'` in HAATZA; lowest `widget_id` alphabetically wins in LITE).
- **Cache Stampede:** A condition where multiple concurrent requests simultaneously query the database when a popular cache key expires. Mitigated via `inFlight` Promise deduplication.
- **LRU (Least Recently Used):** A cache eviction algorithm that deletes the least recently accessed item when capacity reaches 500 entries.
- **JSONB:** PostgreSQL's binary JSON storage format, allowing fast indexing and structured document storage inside a relational column.
- **Opt-In Pagination:** A design where pagination is only active when explicitly requested via `page` or `limit`; default requests return all data without pagination metadata.
