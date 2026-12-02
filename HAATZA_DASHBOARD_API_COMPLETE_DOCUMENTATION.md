# HAATZA Dashboard API: Complete Technical Architecture & Implementation Documentation

---

## Document Control & Executive Metadata

- **Document Name:** HAATZA Dashboard API Complete Technical Documentation
- **File Path:** `HAATZA_DASHBOARD_API_COMPLETE_DOCUMENTATION.md`
- **Application:** Haatza E-Commerce & Quick-Commerce Backend Platform
- **Framework:** NestJS 12.0.11 + TypeScript 5.7.3 `[Confirmed in code]`
- **ORM & Database:** Prisma ORM 7.10.1 + PostgreSQL (Neon Tech Serverless Postgres) `[Confirmed in code]`
- **Primary Route Handlers:** `GET /api/dashboard`, `GET /api/dashboard/customer` `[Confirmed in code]`
- **Supported Retail Modules:** `HAATZA` (National E-Commerce), `LITE` (Hyper-Local Quick-Commerce) `[Confirmed in code]`
- **Document Version:** 3.0.0
- **Status:** Production Reference & Engineering Manual
- **Verification Level:** Code-Audited & Verified against Test Suite (61 passed, 1 failing due to outdated test fixture; HTTP status paths 401, 403, 413, 429, 500, live network-drop recovery, and AdminAuthGuard HTTP pipeline are untested/unverified as detailed in Section 16).

---

## Table of Contents

1. [What the Dashboard API Is, and What Problem It Solves](#1-what-the-dashboard-api-is-and-what-problem-it-solves)
2. [How the Frontend Uses It (HAATZA and LITE)](#2-how-the-frontend-uses-it-haatza-and-lite)
3. [Architecture: Request Flow and File Responsibilities](#3-architecture-request-flow-and-file-responsibilities)
4. [Modules: HAATZA and LITE](#4-modules-haatza-and-lite)
5. [Endpoints and Request Parameters](#5-endpoints-and-request-parameters)
6. [All Filters in Detail](#6-all-filters-in-detail)
7. [Database Table Specification](#7-database-table-specification)
8. [Step-by-Step Execution of One Request](#8-step-by-step-execution-of-one-request)
9. [Caching](#9-caching)
10. [Success Responses](#10-success-responses)
11. [Failure Responses](#11-failure-responses)
12. [Default and Empty Values (The No-Nulls Rule)](#12-default-and-empty-values-the-no-nulls-rule)
13. [Main Logic and Design Decisions](#13-main-logic-and-design-decisions)
14. [Frontend Integration Guide](#14-frontend-integration-guide)
15. [Security and Validation](#15-security-and-validation)
16. [Tests: Coverage and Gaps](#16-tests-coverage-and-gaps)
17. [Limitations, Known Problems, and Features Not Built](#17-limitations-known-problems-and-features-not-built)
18. [Quick-Reference Summary Table](#18-quick-reference-summary-table)
19. [Line-Number Citations Verification Table](#19-line-number-citations-verification-table)

---

## 1. What the Dashboard API Is, and What Problem It Solves

### 1.1 What It Is
The **HAATZA Dashboard API** is the primary storefront orchestration service for the Haatza platform `[Confirmed in code]`. Whenever a customer opens the mobile app (iOS or Android) or visits the website (Desktop or Mobile Web), the frontend client sends a single HTTP `GET` request to this API `[Confirmed in code]`. The API returns the complete, ordered list of visual sections (called widgets) needed to render the screen from top to bottom `[Confirmed in code]`.

### 1.2 What Problem It Solves
In standard e-commerce systems, showing a homepage requires the frontend to make many separate API calls:
1. One call to get promotional banners,
2. A second call to get category icons,
3. A third call to get deal carousels,
4. Multiple calls to get product cards for each carousel.

This traditional approach causes three problems:
- **Multiple Network Round-Trips:** The mobile app must wait for multiple network requests over cellular data before displaying the screen.
- **Database Load from Multi-Table Joins:** The backend has to join several database tables (`products`, `categories`, `sellers`, `inventory`, `promotions`), which slows down the database under heavy traffic.
- **Screen Layout Shifts (CLS):** When different sections load at different times, the screen jumps around while the user is looking at it.

The HAATZA Dashboard API solves these problems using an **unjoined, single-table layout design** `[Confirmed in code]`:
- All card items for each section are pre-computed and saved inside a single PostgreSQL `JSONB` column named `items` in table `public.dashboard` `[Confirmed in code]`.
- The backend executes a single database query on `public.dashboard` with **zero relational table joins** `[Confirmed in code]`.
- The formatted response is saved in an in-memory cache so subsequent requests do not hit the database at all `[Confirmed in code]`.
- The frontend gets the entire screen in one single network round-trip `[Confirmed in code]`.

---

## 2. How the Frontend Uses It (HAATZA and LITE)

The frontend uses this API to drive two retail storefronts:

### 2.1 HAATZA Shopping (National E-Commerce)
- **Storefront Scope:** Multi-category retail across India, covering fashion, electronics, home goods, beauty, and appliances `[Confirmed in code]`.
- **Location Filter:** The frontend sends the customer's Indian state code (e.g. `territory=TN`, `territory=KA`) `[Confirmed in code]`.
- **How It Renders:** The frontend receives an array of widgets sorted in vertical display order (`sequence: 1, 2, 3...`) `[Confirmed in code]`. Each widget contains an `items` array with banners, category shortcut tiles, or product cards `[Confirmed in code]`.

### 2.2 HAATZA Lite (Hyper-Local Quick-Commerce)
- **Storefront Scope:** Quick delivery of groceries, fresh produce, dairy, and daily essentials `[Confirmed in code]`.
- **Location Filter:** The frontend sends a dark-store warehouse identifier (e.g. `warehouseId=WAREHOUSE001`) `[Confirmed in code]`. Territory is omitted and ignored on LITE `[Confirmed in code]`.
- **How It Renders:** The frontend renders grocery banners, essentials shortcuts, and daily item grids in sequence `[Confirmed in code]`. LITE banner cards carry additional merchandising fields (`imageUrl`, `badge`, `subtitle`, `buttonText`, `redirectUrl`, `redirectType`) `[Confirmed in code]`.

### 2.3 Opt-in Item Pagination
- For widgets that contain many items (e.g. a category product grid with 30 items), the frontend can pass `page` and `limit` query parameters `[Confirmed in code]`.
- The API slices long widgets into pages and attaches pagination metadata (`page`, `limit`, `total_items`, `total_pages`, `has_next`, `has_prev`) `[Confirmed in code]`.
- Short widgets with items $\le limit$ (such as hero banners) are returned in full with no pagination block attached `[Confirmed in code]`.

---

## 3. Architecture: Request Flow and File Responsibilities

### 3.1 Architecture Flow Diagram

```mermaid
flowchart TD
    Client["Client Application<br/>(Mobile App / Web Storefront)"] -->|"HTTP GET /api/dashboard"| Router["NestJS Route Dispatcher"]
    
    subgraph SecurityPipeline ["1. Security & Global Middleware"]
        Router --> CORS["Zero-CORS-Block Middleware<br/>(Dynamic Origin Echo, Max-Age 86400)"]
        CORS --> Timer["Response Timing Middleware<br/>(X-Response-Time, Server-Timing)"]
        Timer --> Helmet["Helmet Security Headers<br/>(noSniff, frameguard DENY)"]
        Helmet --> Throttler["ThrottlerGuard Rate Limiter<br/>(60 req/min per IP)"]
    end
    
    subgraph ValidationPipeline ["2. Validation Layer"]
        Throttler --> Pipe["ZodValidationPipe<br/>(customerDashboardQuerySchema)"]
        Pipe -->|"Invalid params"| Filter400["HttpExceptionFilter<br/>(HTTP 400 Bad Request)"]
        Pipe -->|"Valid DTO"| Controller["DashboardController<br/>(getDashboard / getCustomerDashboard)"]
    end
    
    subgraph ServicePipeline ["3. Service & Caching Subsystem"]
        Controller --> Service["DashboardService<br/>(getCustomerDashboard)"]
        Service --> Guards{"Programmatic Guard Checks<br/>(module, placement, territory/warehouseId)"}
        Guards -->|"Failed"| Throw400["Throw BadRequestException (HTTP 400)"]
        Guards -->|"Passed"| KeyGen["DashboardCacheService.buildKey()<br/>(Standardized Cache Key)"]
        KeyGen --> CacheCheck{"DashboardCacheService.get(key)<br/>In-Memory LRU Cache"}
        
        CacheCheck -->|"Cache Hit"| TouchLRU["LRU Read-Refresh<br/>(Re-insert key to tail)"]
        TouchLRU --> ReturnJSON["Return JSON Response"]
        
        CacheCheck -->|"Cache Miss"| InFlightCheck{"Is identical key<br/>already in flight?"}
        InFlightCheck -->|"Yes (Stampede)"| AwaitInFlight["Await shared active Promise<br/>(Zero DB execution)"]
        AwaitInFlight --> ReturnJSON
        
        InFlightCheck -->|"No"| RegisterInFlight["Register key in inFlight Map<br/>& Execute DB Loader"]
    end
    
    subgraph DatabasePipeline ["4. Database Layer (Zero Joins)"]
        RegisterInFlight --> CalcIST["Calculate IST Date Range<br/>(startOfTodayIst & endOfTodayIst)"]
        CalcIST --> PrismaQuery["PrismaService.dashboard.findMany()<br/>Single-Table Query"]
        PrismaQuery --> Postgres[("PostgreSQL Database<br/>public.dashboard<br/>(Zero Table Joins)")]
        Postgres --> RawRows["Raw Dashboard Rows<br/>(JSONB items)"]
    end
    
    subgraph FormattingPipeline ["5. Formatting & Response Slicing"]
        RawRows --> Precedence{"Module Precedence Resolution"}
        Precedence -->|"HAATZA"| StatePrecedence["Exact State Code beats 'ALL'<br/>on duplicate sequence"]
        Precedence -->|"LITE"| WarehouseDedupe["Lowest widget_id wins<br/>on duplicate sequence"]
        
        StatePrecedence --> Formatter["formatDashboardResponse()<br/>(dashboard-formatter.util.ts)"]
        WarehouseDedupe --> Formatter
        
        Formatter --> CleanWidget["formatCleanWidget()<br/>- Strip internal DB columns<br/>- Section 12 Null Sanitization<br/>- Preserve custom item keys"]
        CleanWidget --> PagingCheck{"Are page or limit<br/>parameters sent?"}
        PagingCheck -->|"Yes"| SliceItems["Slice items for widgets > limit<br/>Attach pagination metadata"]
        PagingCheck -->|"No"| FullItems["Keep all items in full<br/>No pagination field"]
        
        SliceItems --> SetCache["cacheService.set(key, envelope)<br/>(TTL: 300s, Max: 500 keys)"]
        FullItems --> SetCache
        SetCache --> CleanupInFlight["Delete key from inFlight Map"]
        CleanupInFlight --> ReturnJSON
    end
    
    ReturnJSON --> FinalResponse["HTTP 200 OK<br/>CustomerDashboardResponse JSON"]
    Filter400 --> Client
    Throw400 --> Filter400
```

### 3.2 Component and File Responsibility Table

| File Path | Component | Responsibility | Status |
|---|---|---|:---:|
| `prisma/schema.prisma` (lines 202–230) | Prisma Model `Dashboard` | Defines PostgreSQL table schema, column mappings, types, defaults, and 5 database indexes (6 in live database; GIN index on `items` exists only in the database). | `[Confirmed in code]` |
| `src/main.ts` (lines 90–237) | Application Bootstrap | Configures Helmet headers, custom CORS middleware (lines 98–132), response timers (`X-Response-Time`, `Server-Timing`, lines 135–147), body parser (100KB limit, lines 150–177), and global exception filter (line 230). | `[Confirmed in code]` |
| `src/app.module.ts` (lines 16–46) | Root Module | Configures global `ThrottlerGuard` (60 req/min limit, lines 18–26, 40–44) and registers domain modules. | `[Confirmed in code]` |
| `src/common/filters/http-exception.filter.ts` (lines 21–126) | Global Exception Filter | Normalizes all NestJS `HttpException` (lines 38–90), validation errors, Express errors (lines 92–116), and database errors (lines 118–125) into a standard `{ success: false, message, errors }` JSON format. | `[Confirmed in code]` |
| `src/common/guards/admin-auth.guard.ts` (lines 42–95) | Admin Security Guard | Protects admin endpoints using constant-time SHA-256 comparison (`timingSafeCompare`, lines 20–27; `canActivate`, lines 42–95) against `ADMIN_API_KEY`. | `[Confirmed in code]` |
| `src/common/pipes/zod-validation.pipe.ts` (lines 10–27) | Validation Pipe | Runs Zod schemas on incoming request query/body, throwing HTTP 400 Bad Request on validation failure. | `[Confirmed in code]` |
| `src/common/utils/null-sanitizer.util.ts` (lines 92–126) | Sanitizer Utility | Key sets (lines 15–90) and recursive `sanitizeNulls<T>()` (lines 92–126) converting `null` and `undefined` primitives into typed defaults (`""`, `0`, `[]`, `{}`, `false`). | `[Confirmed in code]` |
| `src/common/utils/api-error.util.ts` (lines 11–52) | Database Error Mapper | Maps Prisma error `P2002` to HTTP 409 Conflict (lines 14–40); defaults all other errors to HTTP 500 (lines 43–52). | `[Confirmed in code]` |
| `src/modules/dashboard/dashboard.controller.ts` (lines 39–225) | Controller | Routes HTTP requests for `GET /api/dashboard` (lines 54–64), `GET /api/dashboard/customer` (lines 72–77), admin endpoints, and constant-time `validateAdminAccess()` (lines 129–173). | `[Confirmed in code]` |
| `src/modules/dashboard/dashboard.service.ts` (lines 85–215, 42–71, 459–491) | Service Layer | Executes programmatic parameter checks (lines 86–120), builds cache keys (lines 122–130), runs Prisma queries (lines 172–175), handles precedence/deduplication (lines 178–202), coordinates caching (lines 133–214), formats admin records via `formatWidget()` (lines 42–71), and seeds 628 rows via `seedDashboard()` (lines 459–491). | `[Confirmed in code]` |
| `src/modules/dashboard/dashboard.schema.ts` (lines 225–288, 299–460) | Zod Schemas | Contains `validatePaginationParams()` (lines 225–288), `customerDashboardQuerySchema` (lines 299–460), and type inference (line 462). | `[Confirmed in code]` |
| `src/modules/dashboard/dashboard.config.ts` (lines 1–266) | Domain Configuration | Defines 18 HAATZA categories (lines 27–44), 28 Indian state codes (lines 70–75), 5 LITE warehouses (lines 86–92), placements (lines 103–106), and `CACHE_DEFAULTS` (lines 254–257). | `[Confirmed in code]` |
| `src/modules/dashboard/dashboard.types.ts` (lines 1–153) | TypeScript Types | Interfaces for item cards (lines 10–33), `WidgetPagination` (lines 35–43), `CleanDashboardWidget` (lines 45–54), `CustomerDashboardResponse` (lines 56–64), and `DashboardQueryDto` (lines 66–75). | `[Confirmed in code]` |
| `src/modules/dashboard/dashboard-cache.service.ts` (lines 10–173) | In-Memory Cache | Manages cache Map (lines 10–22), key generation via `buildKey()` (lines 29–52), LRU reads/writes (lines 58–89), in-flight stampede protection via `getOrSet()` (lines 95–121), and invalidations (lines 126–165). | `[Confirmed in code]` |
| `src/modules/dashboard/dashboard-formatter.util.ts` (lines 47–132, 159–264) | Response Formatter | Formats items via `formatWidgetItem()` (lines 47–132), formats clean widgets via `formatCleanWidget()` (lines 159–189), and orchestrates sorting/opt-in slicing via `formatDashboardResponse()` (lines 200–264). | `[Confirmed in code]` |
| `src/modules/dashboard/territory.util.ts` (lines 1–260) | Utility | PIN code prefix mapper. *(Dead / unused in customer API flow).* | `[Confirmed in code]` |
| `src/modules/dashboard/dashboard-resolver.service.ts` (lines 1–14) | Legacy Service | Deprecated wrapper around `formatCleanWidget()`. | `[Confirmed in code]` |
| `src/modules/dashboard/dashboard-seed.util.ts` (lines 71–98, 75–94) | Database Seeder | Generates 628 production dashboard rows; outer loop spans lines 71–98 and specific row literal configuring `territory = 'ALL'` spans lines 75–94. | `[Confirmed in code]` |
| `scripts/seed-dashboard-169.ts` (lines 1–78) | Seeder CLI | CLI script inserting rows with `ON CONFLICT (widget_id) DO NOTHING` (lines 31–42). | `[Confirmed in code]` |
| `scripts/run-dashboard-tests.js` (lines 1–1667) | Test Runner | Standalone verification script executing 62 automated tests across 12 functional parts. | `[Confirmed in code]` |

---

## 4. Modules: HAATZA and LITE

### 4.1 HAATZA (National E-Commerce)
- **Catalog Scope:** General merchandise across apparel, electronics, beauty, appliances, and home goods `[Confirmed in code]`.
- **Category Structure:** Features **18 categories** (`c4000000-0000-4000-8000-000000000101` through `...0118`) `[Confirmed in code]`:
  - Category 1 (All: `...0101`): 16 widgets (sequences 1 through 16) across all 28 Indian states `[Confirmed in code]` `[Confirmed by live call]`.
  - Categories 2 through 18 (`...0102` to `...0118`): 9 widgets each (sequences 1, 3, 4, 5, 6, 9, 10, 15, 16) `[Confirmed in code]` `[Confirmed by test]`.
- **Required Parameters:** `module=HAATZA`, `categoryId=<UUID>`, `placement=DESKTOP|MOBILE`, `territory=<STATE_CODE>` `[Confirmed in code]`.
- **Filtering Logic:**
  - Database filter: `module = 'HAATZA'`, `categoryId = requested_category`, `placement = requested_placement`, `status = true`, valid effective dates in IST, and `territory IN (requested_state, 'ALL')` `[Confirmed in code]`.
  - In-memory precedence: If both an exact state record (`territory = requested_state`) and an `'ALL'` fallback record exist for the same sequence number, the state-specific record wins `[Confirmed in code]` `[Confirmed by test]`.

### 4.2 LITE (Hyper-Local Quick-Commerce)
- **Catalog Scope:** Groceries, dairy, produce, and daily essentials from local dark stores `[Confirmed in code]`.
- **Category Structure:** Features **12 categories** (`c4000000-0000-4000-8000-000000000201` through `...0212`) `[Confirmed in code]`:
  - Category 1 (All: `...0201`): 7 widgets (sequences 1 through 7) `[Confirmed in code]`.
  - Categories 2 through 12 (`...0202` to `...0212`): 2 widgets each (sequences 1 and 2: Banner and Category Products) `[Confirmed in code]`.
- **Required Parameters:** `module=LITE`, `categoryId=<UUID>`, `placement=DESKTOP|MOBILE`, `warehouseId=WAREHOUSE001..005` `[Confirmed in code]`.
- **Filtering Logic:**
  - Database filter: `module = 'LITE'`, `categoryId = requested_category`, `placement = requested_placement`, `warehouseId = requested_warehouse`, `status = true`, and valid effective dates in IST `[Confirmed in code]`.
  - **Territory is ignored on LITE:** If passed in the query, it is ignored `[Confirmed in code]`. The cache key and response envelope strictly omit the territory field `[Confirmed in code]` `[Confirmed by test]`.
  - Sequence deduplication: If duplicate sequence numbers exist within a warehouse, the row with the lowest `widgetId` lexicographically is retained `[Confirmed in code]` `[Confirmed by test]`.

### 4.3 Module Comparison Table

| Dimension | HAATZA | LITE | Status |
|---|---|---|:---:|
| **Retail Model** | National E-Commerce | Hyper-Local Quick-Commerce | `[Confirmed in code]` |
| **Catalog Breadth** | General merchandise, apparel, electronics | Fresh produce, dairy, groceries, daily essentials | `[Confirmed in code]` |
| **Number of Categories** | 18 Categories (`c4000000...0101` to `...0118`) | 12 Categories (`c4000000...0201` to `...0212`) | `[Confirmed in code]` |
| **Category 1 Widget Count** | 16 Widgets (Sequences 1 through 16) | 7 Widgets (Sequences 1 through 7) | `[Confirmed in code]` |
| **Department Categories (2–N)** | 9 Widgets per category | 2 Widgets per category (sequences 1 & 2) | `[Confirmed in code]` |
| **Required Parameters** | `module`, `categoryId`, `placement`, `territory` | `module`, `categoryId`, `placement`, `warehouseId` | `[Confirmed in code]` |
| **Territory Handling** | **Mandatory** (One of 28 Indian State Codes) | **Strictly Omitted & Ignored** | `[Confirmed in code]` |
| **Warehouse Handling** | Ignored / Omitted | **Mandatory** (`WAREHOUSE001`–`WAREHOUSE005`) | `[Confirmed in code]` |
| **Geographic Precedence** | Exact State Code beats `'ALL'` on duplicate sequence | Warehouse-scoped; lowest `widget_id` tiebreaker | `[Confirmed in code]` |
| **Cache Key Pattern** | `dashboard:HAATZA:<placement>:<cat>:<territory>[:p:l]` | `dashboard:LITE:<placement>:<cat>:<warehouseId>[:p:l]` | `[Confirmed in code]` |
| **Response Envelope** | Contains `territory: "<STATE>"` | Contains `warehouseId: "<WH_ID>"`, **NO territory** | `[Confirmed in code]` |
| **Total Production Rows** | 338 rows (169 Desktop + 169 Mobile) | 290 rows (5 warehouses x 2 placements x 29 widgets) | `[Confirmed in code]` |

### 4.4 Data Change Log (Manual Database Edit: Category 101 Desktop TN to ALL)

- **Date of Change:** `2026-11-30` `[Confirmed in database]`
- **Executed By:** Manual administrative intervention via pgAdmin on table `public.dashboard` `[Confirmed by user instruction]`.
- **Exact SQL Executed:**
  ```sql
  UPDATE public.dashboard
  SET territory = 'ALL', updated_by = 'MANUAL_FIX', updated_at = now()
  WHERE module = 'HAATZA'
    AND category_id = 'c4000000-0000-4000-8000-000000000101'
    AND placement = 'DESKTOP'
    AND sequence IN (1, 4)
    AND territory = 'TN';
  ```
- **Why It Was Done:** In the previous database state, `w0001` (Hero Banner, seq 1) and `w0004` (Suggested for You, seq 4) had `territory = 'TN'` without an `'ALL'` fallback row. Tamil Nadu got 16 widgets, but all other 27 states got only 14 widgets with no hero banner `[Confirmed in database]`.
- **Before vs. After Widget Counts:**
  - **Before:** DESKTOP had 14 `'ALL'` rows and 2 `'TN'` rows (`w0001`, `w0004`). TN got 16 widgets; other states got 14 widgets `[Confirmed in database]`.
  - **After:** All 16 DESKTOP rows have `territory = 'ALL'` `[Confirmed in database]`.
- **Live Verification:**
  - Grouped query on Category 101 shows: `DESKTOP`: 16 rows (`ALL`), `MOBILE`: 16 rows (`ALL`) `[Confirmed in database]`.
  - Checking `w0001` and `w0004`: `territory = 'ALL'`, `updated_by = 'MANUAL_FIX'`, `updated_at = 2026-11-30T07:36:21.388Z` `[Confirmed in database]`.
  - Across all HAATZA categories (101 to 118), 0 rows have `territory != 'ALL'` with no `'ALL'` fallback `[Confirmed in database]`.
  - Live API calls verified for 4 states: `TN` (16 widgets), `AP` (16 widgets), `KA` (16 widgets), and `MH` (16 widgets) `[Confirmed by live call]`. The other 24 states follow from the data (all rows are `'ALL'`) but were not individually called `[Not verified]`.
- **Impact on Automated Tests:** Test 12.6 in `scripts/run-dashboard-tests.js` hardcodes the legacy assumption that `TN gives 16, AP gives 14`. Because AP now receives 16 widgets, Test 12.6 fails `[Confirmed by test]`. Per engineering rules, the test file was not modified.

---

## 5. Endpoints and Request Parameters

The Dashboard controller ([dashboard.controller.ts#L39](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.controller.ts#L39)) defines customer and admin endpoints under `@Controller(['api/dashboard', 'dashboard'])`.

### 5.1 Customer Endpoints

#### 1. Primary Storefront Layout Endpoint
- **HTTP Method:** `GET` `[Confirmed in code]`
- **Route Path:** `/api/dashboard` (and `/dashboard`) `[Confirmed in code]`
- **Purpose:** Fetches the customer widget layout `[Confirmed in code]`.
- **Authentication:** Public access (unless `raw=true` is sent, which requires admin auth) `[Confirmed in code]`.

#### 2. Explicit Customer Storefront Layout Endpoint
- **HTTP Method:** `GET` `[Confirmed in code]`
- **Route Path:** `/api/dashboard/customer` (and `/dashboard/customer`) `[Confirmed in code]`
- **Purpose:** Alias endpoint returning customer layout envelope without supporting `raw=true` `[Confirmed in code]`.
- **Authentication:** Public access `[Confirmed in code]`.

### 5.2 Query Parameters Specification (`GET /api/dashboard`)

```http
GET /api/dashboard?module={module}&categoryId={categoryId}&placement={placement}[&territory={territory}][&warehouseId={warehouseId}][&page={page}][&limit={limit}][&raw={raw}]
```

| Parameter | Type | Required? | Module Applicability | Accepted Values | Validation Rule | Status |
|---|---|---|---|---|---|:---:|
| `module` | String | **Mandatory** | Both (`HAATZA` & `LITE`) | `'HAATZA'`, `'LITE'` (Case-insensitive; coerced to uppercase) | Missing or invalid value throws HTTP 400. | `[Confirmed in code]` `[Confirmed by test]` |
| `categoryId` | String | **Mandatory** | Both (`HAATZA` & `LITE`) | Standard 36-char UUID (e.g. `c4000000-0000-4000-8000-000000000101`). Also accepts `category_id`. | Missing/empty throws HTTP 400. Unknown UUID returns HTTP 200 with empty widgets array. | `[Confirmed in code]` `[Confirmed by test]` |
| `placement` | String | **Mandatory** | Both (`HAATZA` & `LITE`) | `'DESKTOP'`, `'MOBILE'` (Strict uppercase) | Missing, lowercase (`desktop`), or unapproved values (`TABLET`) throw HTTP 400. | `[Confirmed in code]` `[Confirmed by test]` |
| `territory` | String | **Conditional** | **HAATZA Only** (Ignored on LITE) | Exactly one of 28 uppercase 2-letter Indian State Codes | Must be valid state code on HAATZA. PINs (`560001`) or numbers (`56`) throw HTTP 400. | `[Confirmed in code]` `[Confirmed by test]` |
| `warehouseId` | String | **Conditional** | **LITE Only** (Ignored on HAATZA) | `'WAREHOUSE001'` through `'WAREHOUSE005'`. Also accepts `warehouse_id`. | Missing or unapproved values on LITE throw HTTP 400. | `[Confirmed in code]` `[Confirmed by test]` |
| `page` | Integer | Optional | Both (`HAATZA` & `LITE`) | Integer $\ge 1$ (Defaults to `1` if `limit` sent) | Values $\le 0$, decimals, text, or duplicate `page` throw HTTP 400. | `[Confirmed in code]` `[Confirmed by test]` |
| `limit` | Integer | Optional | Both (`HAATZA` & `LITE`) | Integer between `1` and `50` (Defaults to `20` if `page` sent) | Values $< 1$, $> 50$, decimals, text, or duplicate `limit` throw HTTP 400. | `[Confirmed in code]` `[Confirmed by test]` |
| `raw` | Boolean | Optional | Admin only | `'true'`, `'false'`, `'1'`, `'0'` (Defaults to `false`) | When `true`, demands admin authentication and returns raw database rows. | `[Confirmed in code]` |

### 5.3 Administrative Endpoints

Guarded by `@UseGuards(AdminAuthGuard)` and requiring an `x-admin-key: <KEY>` or `Authorization: Bearer <KEY>` header `[Confirmed in code]`:

| Method | Path | Purpose | Request Body / Params | Status Code | Status |
|---|---|---|---|:---:|:---:|
| `POST` | `/api/dashboard/cache/clear` | Flushes all in-memory cache entries immediately | None | `200 OK` | `[Confirmed in code]` |
| `POST` | `/api/dashboard/seed` | Seeds 628 production rows using `ON CONFLICT DO NOTHING` | None | `200 OK` | `[Confirmed in code]` |
| `POST` | `/api/dashboard` | Creates a new dashboard widget row | JSON body (`CreateDashboardDto`) | `201 Created` | `[Confirmed in code]` |
| `GET` | `/api/dashboard/:id` | Fetches a raw dashboard widget by `widget_id` | Path parameter `:id` | `200 OK` | `[Confirmed in code]` |
| `PUT` | `/api/dashboard/:id` | Replaces an existing widget row | Path parameter `:id`, JSON body | `200 OK` | `[Confirmed in code]` |
| `PATCH` | `/api/dashboard/:id` | Partially updates an existing widget row | Path parameter `:id`, JSON body | `200 OK` | `[Confirmed in code]` |
| `DELETE` | `/api/dashboard/:id` | Deletes a widget row by `widget_id` | Path parameter `:id` | `200 OK` | `[Confirmed in code]` |

---

## 6. All Filters in Detail

The queries executed by `DashboardService.getCustomerDashboard()` ([dashboard.service.ts#L157-L175](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.service.ts#L157-L175)) execute separate SQL queries for each module.

> [!IMPORTANT]
> **SEPARATE MODULE QUERIES:**
> Territory and warehouse filters are **never combined with OR** `[Confirmed in code]`. HAATZA queries execute with `territory IN ($7, $8)` and no warehouse condition; LITE queries execute with `warehouse_id = $7` and no territory condition `[Confirmed in code]`.

### 6.1 Real SQL Queries Logged by Prisma

#### Real SQL Query for HAATZA `[Confirmed by live call]`
```sql
SELECT 
    "public"."dashboard"."widget_id", "public"."dashboard"."widget_name", 
    "public"."dashboard"."widget_redirect_to", "public"."dashboard"."placement", 
    "public"."dashboard"."sequence", "public"."dashboard"."territory", 
    "public"."dashboard"."items", "public"."dashboard"."product_id", 
    "public"."dashboard"."category_id", "public"."dashboard"."warehouse_id", 
    "public"."dashboard"."redirect_category_id", "public"."dashboard"."redirect_product_id", 
    "public"."dashboard"."effective_from", "public"."dashboard"."effective_to", 
    "public"."dashboard"."status", "public"."dashboard"."module", 
    "public"."dashboard"."created_by", "public"."dashboard"."updated_by", 
    "public"."dashboard"."created_at", "public"."dashboard"."updated_at" 
FROM "public"."dashboard" 
WHERE (
    "public"."dashboard"."module" ILIKE $1 
    AND "public"."dashboard"."category_id" = $2 
    AND "public"."dashboard"."placement" = $3 
    AND "public"."dashboard"."status" = $4 
    AND "public"."dashboard"."effective_from" <= $5 
    AND "public"."dashboard"."effective_to" >= $6 
    AND "public"."dashboard"."territory" IN ($7, $8)
) 
ORDER BY "public"."dashboard"."sequence" ASC, "public"."dashboard"."widget_id" ASC 
OFFSET $9;
```
- **Parameters:** `["HAATZA", "c4000000-0000-4000-8000-000000000101", "DESKTOP", true, "2026-11-30T18:29:59.999Z", "2026-11-29T18:30:00.000Z", "TN", "ALL", "0"]` `[Confirmed by live call]`

#### Real SQL Query for LITE `[Confirmed by live call]`
```sql
SELECT 
    "public"."dashboard"."widget_id", "public"."dashboard"."widget_name", 
    "public"."dashboard"."widget_redirect_to", "public"."dashboard"."placement", 
    "public"."dashboard"."sequence", "public"."dashboard"."territory", 
    "public"."dashboard"."items", "public"."dashboard"."product_id", 
    "public"."dashboard"."category_id", "public"."dashboard"."warehouse_id", 
    "public"."dashboard"."redirect_category_id", "public"."dashboard"."redirect_product_id", 
    "public"."dashboard"."effective_from", "public"."dashboard"."effective_to", 
    "public"."dashboard"."status", "public"."dashboard"."module", 
    "public"."dashboard"."created_by", "public"."dashboard"."updated_by", 
    "public"."dashboard"."created_at", "public"."dashboard"."updated_at" 
FROM "public"."dashboard" 
WHERE (
    "public"."dashboard"."module" ILIKE $1 
    AND "public"."dashboard"."category_id" = $2 
    AND "public"."dashboard"."placement" = $3 
    AND "public"."dashboard"."status" = $4 
    AND "public"."dashboard"."effective_from" <= $5 
    AND "public"."dashboard"."effective_to" >= $6 
    AND "public"."dashboard"."warehouse_id" = $7
) 
ORDER BY "public"."dashboard"."sequence" ASC, "public"."dashboard"."widget_id" ASC 
OFFSET $8;
```
- **Parameters:** `["LITE", "c4000000-0000-4000-8000-000000000201", "DESKTOP", true, "2026-11-30T18:29:59.999Z", "2026-11-29T18:30:00.000Z", "WAREHOUSE001", "0"]` `[Confirmed by live call]`

### 6.2 Filter Breakdown

1. **Module Filter:** Coerced to uppercase (`rawModule = query.module.trim().toUpperCase()`). Prisma generates `module ILIKE $1` `[Confirmed in code]`.
2. **Category Filter & Missing Index Notice:** Exact string match (`categoryId: { equals: categoryId }`) `[Confirmed in code]`.
   - ⚠️ **Indexing Audit Finding (Scaling concern, no current impact):** In `prisma/schema.prisma` lines 224–228, **no database index covers `category_id`** either independently or as a composite index with `module` `[Confirmed in code]`. (There are 5 indexes in `prisma/schema.prisma`, 6 in the live database, and the GIN index exists only in the database). With 628 rows currently in the database, there is no noticeable performance impact, but as the table grows significantly larger, the lack of an index represents a scaling concern `[Confirmed in code]`.
3. **Placement Filter & Isolation:** Exact string match (`placement: { equals: placement }`) `[Confirmed in code]`.
   - For **HAATZA**, desktop rows occupy `w0001`..`w0169` and mobile rows occupy `w0460`..`w0628` `[Confirmed in code]`. Desktop requests never return mobile widget IDs `[Confirmed by test]`.
   - For **LITE**, desktop and mobile rows are interleaved across `w0170`..`w0459` (5 warehouses $\times$ 2 placements $\times$ 29 rows) `[Confirmed in code]`.
4. **Territory Filter (HAATZA Only):** Must be one of the **28 Indian State Codes** `[Confirmed in code]`. Prisma uses `territory: { in: [territory, 'ALL'] }` `[Confirmed in code]`. In memory, an exact state match replaces an `'ALL'` record for the same sequence `[Confirmed in code]`.
5. **Warehouse Filter (LITE Only):** Must be one of `WAREHOUSE001`..`005` `[Confirmed in code]`. Prisma uses `warehouseId: { equals: warehouseId }` `[Confirmed in code]`. Duplicate sequences within a warehouse keep the lowest `widgetId` lexicographically `[Confirmed in code]`.
6. **Status Filter:** Hardcoded to `status: true` `[Confirmed in code]`. Inactive widgets are excluded at the SQL level `[Confirmed in code]`.
7. **Effective Date Filter & 5-Minute Midnight Cache Boundary:**
   - Evaluated in **India Standard Time (IST, UTC+05:30)** `[Confirmed in code]`:
     - `startOfTodayIst`: Start of today at 00:00:00 IST.
     - `endOfTodayIst`: End of today at 23:59:59.999 IST.
   - Evaluated as: `effectiveFrom <= endOfTodayIst` AND `effectiveTo >= startOfTodayIst` `[Confirmed in code]`.
   - ⚠️ **Cache Boundary Notice:** Because the cache has a 300-second (5-minute) TTL, a response generated at 23:58 IST on the last day of a campaign remains cached in memory until 00:03 IST the next morning. The 300s cache can serve widgets up to 5 minutes past the IST midnight boundary `[Confirmed in code]`.
8. **Sequence Sorting & Tie-Breaking:**
   - Database level: `ORDER BY sequence ASC, widget_id ASC` `[Confirmed in code]`.
   - Application level: `cleanWidgets.sort((a, b) => a.sequence - b.sequence || a.widget_id.localeCompare(b.widget_id))` `[Confirmed in code]` `[Confirmed by test]`.
9. **Pagination Filter:** Opt-in slicing for widgets where `items.length > limit` `[Confirmed in code]`. Sliced to `[(page-1)*limit, page*limit]` `[Confirmed in code]`.

---

## 7. Database Table Specification

PostgreSQL table: `public.dashboard` ([prisma/schema.prisma#L202-L230](file:///d:/Complete%20Haatza%20projects/haatza_backend/prisma/schema.prisma#L202-L230)).

### 7.1 Column Definitions

| Column Name | DB Type | Prisma Type | Nullable | Default Value | Purpose & Usage | Example | Conflict Flag | Status |
|---|---|---|:---:|---|---|---|---|:---:|
| `widget_id` | `text` | `String` | **NO** | *None (PK)* | Unique row primary key. Tie-breaker in sequence sorting. | `'w0001'` | None | `[Confirmed in code]` |
| `widget_name` | `text` | `String` | **NO** | *None* | Title of the widget. Determines item type (`BANNER`, `CATEGORY_TILE`, `PRODUCT`). | `'Hero Banner'` | None | `[Confirmed in code]` |
| `widget_redirect_to` | `text` | `String` | **NO** | `''::text` | Navigation target on tapping widget header (`'NONE'`, `'OFFERS'`, `'CATEGORY'`). | `'NONE'` | None | `[Confirmed in code]` |
| `placement` | `text` | `String` | **NO** | `'HOME'::text` | Layout viewport filter (`'DESKTOP'` or `'MOBILE'`). | `'DESKTOP'` | ⚠️ **DB default `'HOME'` conflicts with API** (API only accepts `'DESKTOP'` or `'MOBILE'`; no rows currently use `placement = 'HOME'`). | `[Confirmed in database]` |
| `sequence` | `integer` | `Int` | **NO** | `0` | Vertical display order on customer screen ($1, 2, 3\dots$). | `1` | None | `[Confirmed in code]` |
| `territory` | `text` | `String` | **NO** | `'ALL'::text` | State-level merchandising target (`'AP'`, `'TN'`, or fallback `'ALL'`). | `'ALL'` | ⚠️ **DB default `'ALL'` is rejected if sent in HAATZA query** (API demands 2-letter state code). | `[Confirmed in code]` |
| `items` | `jsonb` | `Json` | **NO** | `'[]'::jsonb` | **Sole source of visual card items.** Fully hydrated array of cards. Zero joins to product tables. | `[{"banner_image": "..."}]` | None | `[Confirmed in code]` |
| `product_id` | `text` | `String` | **NO** | `''::text` | Internal DB reference. Excluded from customer API response. | `''` | None | `[Confirmed in code]` |
| `category_id` | `text` | `String` | **NO** | `''::text` | Storefront category UUID that owns this widget row. | `'c4000000...0101'` | None | `[Confirmed in code]` |
| `warehouse_id` | `text` | `String` | **NO** | `''::text` | Dark store hub ID for quick-commerce filtering on LITE. | `'WAREHOUSE001'` | None | `[Confirmed in code]` |
| `redirect_category_id` | `text` | `String` | **NO** | `''::text` | Category UUID opened if widget header is tapped. | `''` | None | `[Confirmed in code]` |
| `redirect_product_id` | `text` | `String` | **NO** | `''::text` | Product UUID opened if widget header is tapped. | `''` | None | `[Confirmed in code]` |
| `effective_from` | `timestamptz(6)`| `DateTime` | **NO** | `CURRENT_TIMESTAMP` | Campaign activation start timestamp (evaluated in IST). | `'2026-11-01 00:00:00+05:30'` | None | `[Confirmed in code]` |
| `effective_to` | `timestamptz(6)`| `DateTime` | **NO** | `'2099-12-31 23:59:59+00'::timestamptz` | Campaign expiration end timestamp (evaluated in IST). | `'2099-12-31 23:59:59+00'` | ⚠️ **Stripped to `""` in admin widget formatting (`formatWidget()` in `dashboard.service.ts#L42-L71`, lines 45–48) if equal to perpetual date (`2099-12-31T23:59:59.000Z`)**. Excluded from customer response. | `[Confirmed in code]` |
| `status` | `boolean` | `Boolean` | **NO** | `true` | Active/Inactive switch. Inactive widgets are ignored. | `true` | None | `[Confirmed in code]` |
| `module` | `text` | `String` | **NO** | *None* | Retail domain: `'HAATZA'` or `'LITE'`. | `'HAATZA'` | None | `[Confirmed in code]` |
| `created_by` | `text` | `String` | **NO** | `'SYSTEM'::text` | Admin audit field. Excluded from customer API response. | `'admin1'` | None | `[Confirmed in code]` |
| `updated_by` | `text` | `String` | **NO** | `'SYSTEM'::text` | Admin audit field. Excluded from customer API response. | `'admin1'` | None | `[Confirmed in code]` |
| `created_at` | `timestamptz(6)`| `DateTime` | **NO** | `CURRENT_TIMESTAMP` | Timestamp of row creation. Excluded from customer response. | `'2026-11-25 04:03:41+00'` | None | `[Confirmed in code]` |
| `updated_at` | `timestamptz(6)`| `DateTime` | **NO** | `CURRENT_TIMESTAMP` | Timestamp of last modification. Excluded from customer response.| `'2026-11-25 04:03:41+00'` | None | `[Confirmed in code]` |

### 7.2 Database Constraints & Indexes
- **Primary Key:** `dashboard_pkey` on `(widget_id)` `[Confirmed in code]`.
- **Database Indexes in `prisma/schema.prisma` (5 indexes declared):**
  1. `dashboard_placement_sequence_idx` btree `(placement, sequence)` `[Confirmed in code]`.
  2. `dashboard_module_status_seq_idx` btree `(module, status, sequence, created_at)` `[Confirmed in code]`.
  3. `dashboard_territory_idx` btree `(territory)` `[Confirmed in code]`.
  4. `dashboard_warehouse_id_idx` btree `(warehouse_id)` `[Confirmed in code]`.
  5. `dashboard_effective_dates_idx` btree `(effective_from, effective_to)` `[Confirmed in code]`.
  *(Note: No index on `category_id`)* `[Confirmed in code]`.
- **Index Count Reconciliation:** There are **5 indexes in `prisma/schema.prisma`**, **6 in the live database**, and the **GIN index exists only in the database**. Specifically, `prisma/schema.prisma` lines 224–228 defines 5 indexes, while the live PostgreSQL catalog (`pg_indexes`) contains an additional GIN index `dashboard_items_gin_idx` on `(items)`.

### 7.3 Preservation of Custom Keys in Items
Inspection of `formatWidgetItem()` in `dashboard-formatter.util.ts` line 53 (`const formatted: Record<string, any> = { ...item };`) confirms that **all unmapped or custom keys are retained and passed through to the response** `[Confirmed in code]`. For example, in LITE banners, custom fields like `id`, `badge`, `imageUrl`, `subtitle`, `buttonText`, `redirectUrl`, and `redirectType` are fully preserved alongside standard Section 12 fields `[Confirmed in code]`.

---

## 8. Step-by-Step Execution of One Request

Here is the exact step-by-step lifecycle when a client requests `GET /api/dashboard?module=HAATZA&categoryId=c4000000-0000-4000-8000-000000000101&placement=DESKTOP&territory=TN`:

1. **Frontend Call:** Client sends HTTP `GET /api/dashboard?...` `[Confirmed in code]`.
2. **CORS Middleware:** Dynamic origin echo middleware in `main.ts` lines 98–132 sets `Access-Control-Allow-Origin: <origin>` and `Access-Control-Allow-Credentials: true` `[Confirmed in code]`.
3. **Response Timing Middleware:** `main.ts` lines 135–147 starts a high-resolution timer via `performance.now()` `[Confirmed in code]`.
4. **Helmet Headers:** `main.ts` lines 181–194 attaches `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `HSTS`, and removes `X-Powered-By` `[Confirmed in code]`.
5. **Rate Limiting Check:** `ThrottlerGuard` in `app.module.ts` verifies client has not exceeded 60 req/min `[Confirmed in code]`.
6. **Route Dispatching:** Express routes request to `@Controller(['api/dashboard', 'dashboard'])` in `dashboard.controller.ts` line 55 `[Confirmed in code]`.
7. **Validation Pipe:** `ZodValidationPipe` runs `customerDashboardQuerySchema.safeParse(req.query)`:
   - Validates parameter presence, uppercase placement, module values, and Indian state code `[Confirmed in code]`.
   - If validation fails, throws `BadRequestException` (HTTP 400) immediately `[Confirmed by test]`.
8. **Admin Branching:** Controller checks `if (query.raw)`. Since `raw` is false/omitted, continues customer flow `[Confirmed in code]`.
9. **Service Invocation:** Controller calls `DashboardService.getCustomerDashboard(query)` `[Confirmed in code]`.
10. **Service Guard Checks:** `dashboard.service.ts` re-validates mandatory parameters and runs `validatePaginationParams(page, limit)` `[Confirmed in code]`.
11. **Cache Key Construction:** Calls `cacheService.buildKey()`, generating `dashboard:HAATZA:DESKTOP:c4000000-0000-4000-8000-000000000101:TN` `[Confirmed in code]` `[Confirmed by test]`.
12. **Cache Check:** `cacheService.get(key)` checks in-memory `Map`:
    - **If Hit:** Refreshes LRU position (delete and re-insert to tail) and returns cached JSON immediately `[Confirmed in code]` `[Confirmed by test]`.
    - **If Miss:** Moves to in-flight stampede check `[Confirmed in code]`.
13. **In-Flight Stampede Check:** `cacheService.getOrSet()` checks `inFlight` Map:
    - **If already in flight:** Reuses and awaits the active Promise `[Confirmed in code]` `[Confirmed by test]`.
    - **If not in flight:** Registers key in `inFlight` and executes the database loader `[Confirmed in code]`.
14. **IST Date Range Calculation:** `dashboard.service.ts` lines 135–147 calculates `startOfTodayIst` (00:00:00) and `endOfTodayIst` (23:59:59.999) `[Confirmed in code]`.
15. **Prisma Query Execution:** `prisma.dashboard.findMany({ where, orderBy })` executes a single-table SQL query on PostgreSQL (zero table joins) `[Confirmed in code]`.
16. **Precedence Resolution:**
    - For HAATZA: If duplicate sequence numbers exist, exact matching state code (`TN`) replaces `'ALL'` `[Confirmed in code]` `[Confirmed by test]`.
    - For LITE: Lowest `widgetId` lexicographically breaks ties on duplicate sequence numbers `[Confirmed in code]` `[Confirmed by test]`.
17. **Response Formatting:** `formatDashboardResponse()` strips internal DB columns, applies Section 12 defaults, and preserves custom item keys `[Confirmed in code]`.
18. **Opt-in Item Pagination:** If `page` and/or `limit` were sent, widgets where `items.length > limit` are sliced in memory and pagination metadata is attached `[Confirmed in code]` `[Confirmed by test]`.
19. **Cache Storage:** Formatted response is saved in cache `Map` with 300s TTL (evicting oldest entry if cache size $\ge 500$) `[Confirmed in code]` `[Confirmed by test]`.
20. **Final Dispatch:** Key deleted from `inFlight`, timing headers (`X-Response-Time`, `Server-Timing`) attached, and HTTP 200 OK returned to the client `[Confirmed in code]`.

---

## 9. Caching

### 9.1 Mechanism and Parameters
- **Mechanism:** In-process key-value store using JavaScript `Map` in `DashboardCacheService` ([dashboard-cache.service.ts#L10-L173](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard-cache.service.ts#L10-L173)) `[Confirmed in code]`.
- **TTL (Time-to-Live):** Configured via `CACHE_DEFAULTS.TTL_SECONDS` (**300 seconds / 5 minutes**) `[Confirmed in code]`.
- **Max Cache Size:** Hard cap of **500 entries** (`CACHE_DEFAULTS.MAX_ENTRIES = 500`) `[Confirmed in code]`.
- **LRU Eviction:** When cache reaches 500 entries, the oldest unaccessed entry (first key in Map iterator) is evicted `[Confirmed in code]` `[Confirmed by test]`.
- **LRU Read-Refresh:** Calling `get()` on an unexpired key deletes and re-inserts it, moving it to the tail (most-recently-used) `[Confirmed in code]` `[Confirmed by test]`.

### 9.2 Standardized Cache Key Formats
Implemented in `DashboardCacheService.buildKey()` ([dashboard-cache.service.ts#L29-L52](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard-cache.service.ts#L29-L52)):

#### HAATZA Cache Key
- Unpaginated: `dashboard:HAATZA:<placement>:<categoryId>:<territory>` `[Confirmed in code]` `[Confirmed by test]`
- Paginated: `dashboard:HAATZA:<placement>:<categoryId>:<territory>:p<page>:l<limit>` `[Confirmed in code]` `[Confirmed by test]`
- *Example:* `dashboard:HAATZA:DESKTOP:c4000000-0000-4000-8000-000000000101:TN` `[Confirmed by live call]`

#### LITE Cache Key
- Unpaginated: `dashboard:LITE:<placement>:<categoryId>:<warehouseId>` `[Confirmed in code]` `[Confirmed by test]`
- Paginated: `dashboard:LITE:<placement>:<categoryId>:<warehouseId>:p<page>:l<limit>` `[Confirmed in code]` `[Confirmed by test]`
- *Example:* `dashboard:LITE:DESKTOP:c4000000-0000-4000-8000-000000000201:WAREHOUSE001` `[Confirmed by live call]`

### 9.3 In-Flight Stampede Shielding
`DashboardCacheService.getOrSet()` prevents cache stampedes:
- Concurrent requests for an expired or missing key share a single active Promise stored in `inFlight: Map<string, Promise<any>>` `[Confirmed in code]`.
- Only **one** database query executes. When it finishes, all waiting callers resolve with the identical result `[Confirmed in code]` `[Confirmed by test]`.

### 9.4 Cache Invalidation Triggers
- `clearAll()`: Flushes all cache keys. Triggered on `createWidget()`, `updateWidget()`, `deleteWidget()`, `seedDashboard()`, and `POST /api/dashboard/cache/clear` `[Confirmed in code]`.
- `invalidateCategory(module, categoryId)`: Purges keys matching `dashboard:<module>:<placement>:<categoryId>:*` for both `DESKTOP` and `MOBILE` `[Confirmed in code]` `[Confirmed by test]`.
- `invalidateModule(module)`: Purges all keys starting with `dashboard:<module>:*` `[Confirmed in code]`.

---

## 10. Success Responses

The following examples were captured live via HTTP calls over local TCP sockets on 2026-11-30:

### 10.1 Real HAATZA Success Response (Desktop, Tamil Nadu, All Category - Truncated to first 2 widgets)
*(Captured live on 2026-11-30, via HTTP. Truncated to first 2 widgets. Live HTTP API calls verified count: 16. The remaining 24 Indian states follow directly from database records having territory = 'ALL', but were not individually called over HTTP `[Not verified]`)*.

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
  ]
}
```

### 10.2 Real LITE Success Response (Desktop, Warehouse 001 - Truncated to first 2 widgets)
*(Captured live on 2026-11-30, via HTTP. Truncated to first 2 widgets. Strictly omits territory, includes warehouseId, and preserves custom item keys)*.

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
          "id": "lite-hero-1",
          "badge": "10 Min Delivery",
          "title": "Groceries Delivered in 10 Minutes",
          "imageUrl": "https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=1200&q=80",
          "subtitle": "Fresh farm veggies, milk, fruits & daily staples at wholesale prices",
          "buttonText": "Order Now",
          "redirectUrl": "/lite/category/c4000000-0000-4000-8000-000000000201",
          "redirectType": "CATEGORY",
          "banner_image": "https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=1200&q=80",
          "content": "Fresh farm veggies, milk, fruits & daily staples at wholesale prices",
          "redirect_category_id": "",
          "redirect_url": "/lite/category/c4000000-0000-4000-8000-000000000201"
        }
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
        },
        {
          "mrp": 50,
          "product_id": "lp-3002",
          "category_id": "c4000000-0000-4000-8000-000000000208",
          "product_image": "https://upload.wikimedia.org/wikipedia/commons/3/33/Fresh_made_bread_05.jpg",
          "product_title": "Brown Bread 400g",
          "discount_price": 45,
          "is_add_to_cart": true,
          "discount_percentage": 10
        },
        {
          "mrp": 90,
          "product_id": "lp-3003",
          "category_id": "c4000000-0000-4000-8000-000000000203",
          "product_image": "https://upload.wikimedia.org/wikipedia/commons/2/26/Egg_collection.jpg",
          "product_title": "Farm Fresh Eggs 6pcs",
          "discount_price": 78,
          "is_add_to_cart": true,
          "discount_percentage": 13
        },
        {
          "mrp": 60,
          "product_id": "lp-3004",
          "category_id": "c4000000-0000-4000-8000-000000000203",
          "product_image": "https://images.unsplash.com/photo-1589985270826-4b7bb135bc9d?auto=format&fit=crop&w=600&q=80",
          "product_title": "Curd 500g",
          "discount_price": 55,
          "is_add_to_cart": true,
          "discount_percentage": 8
        },
        {
          "mrp": 55,
          "product_id": "lp-3005",
          "category_id": "c4000000-0000-4000-8000-000000000209",
          "product_image": "https://images.unsplash.com/photo-1584270354949-c26b0d5b4a0c?auto=format&fit=crop&w=600&q=80",
          "product_title": "Sugar 1kg",
          "discount_price": 48,
          "is_add_to_cart": true,
          "discount_percentage": 13
        },
        {
          "mrp": 30,
          "product_id": "lp-3006",
          "category_id": "c4000000-0000-4000-8000-000000000209",
          "product_image": "https://images.unsplash.com/photo-1518110925495-5fe2fda0442c?auto=format&fit=crop&w=600&q=80",
          "product_title": "Iodised Salt 1kg",
          "discount_price": 27,
          "is_add_to_cart": true,
          "discount_percentage": 10
        }
      ]
    }
  ]
}
```

### 10.3 Real Paginated Widget Response (LITE Category 202, page=1, limit=5)
*(Captured live on 2026-11-30, via HTTP. Truncated to first 2 widgets)*.

```json
{
  "success": true,
  "module": "LITE",
  "categoryId": "c4000000-0000-4000-8000-000000000202",
  "warehouseId": "WAREHOUSE001",
  "count": 2,
  "widgets": [
    {
      "widget_id": "w0177",
      "widget_name": "Hero Banner",
      "sequence": 1,
      "widget_redirect_to": "NONE",
      "redirect_category_id": "",
      "redirect_product_id": "",
      "items": [
        {
          "title": "Fresh Fruits",
          "content": "Enjoy fresh and juicy fruits at great prices",
          "banner_image": "https://i.pinimg.com/736x/ff/5d/a3/ff5da3ca53789e33510f3c7bf32894a2.jpg",
          "redirect_url": "",
          "redirect_category_id": "c4000000-0000-4000-8000-000000000202"
        },
        {
          "title": "Fresh Vegetables",
          "content": "Shop fresh and healthy vegetables delivered to your doorsteps",
          "banner_image": "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRqHk9rUod0s5Tib3eku3maTlqKRbrAf1wggQOemExyJw&s=10",
          "redirect_url": "",
          "redirect_category_id": "c4000000-0000-4000-8000-000000000202"
        }
      ]
    },
    {
      "widget_id": "w0178",
      "widget_name": "Category Products",
      "sequence": 2,
      "widget_redirect_to": "NONE",
      "redirect_category_id": "",
      "redirect_product_id": "",
      "items": [
        {
          "mrp": 60,
          "product_id": "lp-1001",
          "category_id": "c4000000-0000-4000-8000-000000000202",
          "product_image": "https://marketplace.canva.com/Pk_Vc/MAFsWnPk_Vc/1/tl/canva-red-apple-fruit-MAFsWnPk_Vc.png",
          "product_title": "Apples",
          "discount_price": 49,
          "is_add_to_cart": true,
          "discount_percentage": 18
        },
        {
          "mrp": 180,
          "product_id": "lp-1002",
          "category_id": "c4000000-0000-4000-8000-000000000202",
          "product_image": "https://upload.wikimedia.org/wikipedia/commons/8/8a/Banana-Single.jpg",
          "product_title": "Banana",
          "discount_price": 150,
          "is_add_to_cart": true,
          "discount_percentage": 17
        },
        {
          "mrp": 100,
          "product_id": "lp-1003",
          "category_id": "c4000000-0000-4000-8000-000000000202",
          "product_image": "https://media.gettyimages.com/id/185284489/photo/orange.jpg?s=612x612&w=gi&k=20&c=HZYbLyTgUgxD1WE-O-ltBo_Lui6pX6rQLHQJdYdyl_g=",
          "product_title": "Oranges",
          "discount_price": 90,
          "is_add_to_cart": true,
          "discount_percentage": 10
        },
        {
          "mrp": 80,
          "product_id": "lp-1004",
          "category_id": "c4000000-0000-4000-8000-000000000202",
          "product_image": "https://www.dole.com/sites/default/files/styles/1024w768h-80/public/media/2025-01/grapes.png?itok=YugivX6G-5BSFx78-",
          "product_title": "Grapes",
          "discount_price": 50,
          "is_add_to_cart": true,
          "discount_percentage": 38
        },
        {
          "mrp": 200,
          "product_id": "lp-1005",
          "category_id": "c4000000-0000-4000-8000-000000000202",
          "product_image": "https://images.ctfassets.net/2fp0gqefx40t/6thedjyTTErzkwTQ75DEVS/c667f3fe9af032cb7301ad495aa34019/ANPomegranateHeader.jpg",
          "product_title": "Pomegranate",
          "discount_price": 170,
          "is_add_to_cart": true,
          "discount_percentage": 15
        }
      ],
      "pagination": {
        "page": 1,
        "limit": 5,
        "total_items": 30,
        "total_pages": 6,
        "returned": 5,
        "has_next": true,
        "has_prev": false
      }
    }
  ]
}
```

---

## 11. Failure Responses

> [!NOTE]
> Examples 1 to 22 were not captured from live HTTP calls. They are from code reading, or from a test that checks only the status. (Exceptions: Examples 1, 5, and 7 were verified and captured live via HTTP on 2026-11-30).

All error responses from the Dashboard API follow this JSON shape `[Confirmed in code]`:
```json
{
  "success": false,
  "message": "Error description",
  "errors": [
    {
      "field": "parameter_name",
      "message": "Specific failure description"
    }
  ]
}
```

### 11.1 Error Response Examples

#### 1. Missing module (HTTP 400) *(Captured live on 2026-11-30, via HTTP)*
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

#### 2. Invalid module (HTTP 400) *(From code reading)*
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "module",
      "message": "module must be either 'HAATZA' or 'LITE'. Received: 'FOOD'"
    }
  ]
}
```

#### 3. Missing categoryId (HTTP 400) *(Test checks only the 400 status; message from code reading - Test 9.1)*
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

#### 4. Missing placement (HTTP 400) *(Test checks only the 400 status; message from code reading - Test 4.1)*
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

#### 5. Invalid placement value `TABLET` (HTTP 400) *(Captured live on 2026-11-30, via HTTP)*
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "placement",
      "message": "placement must be either 'DESKTOP' or 'MOBILE'. Received: 'TABLET'"
    }
  ]
}
```

#### 6. Lowercase placement `desktop` (HTTP 400) *(Test checks only the 400 status; message from code reading - Test 4.3)*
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

#### 7. Missing territory on HAATZA (HTTP 400) *(Captured live on 2026-11-30, via HTTP)*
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

#### 8. Numeric PIN code `560001` on HAATZA (HTTP 400) *(Test checks only the 400 status; message from code reading - Test 3.2)*
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "territory",
      "message": "territory must be a valid 2-letter uppercase Indian state code. Received: '560001'"
    }
  ]
}
```

#### 9. Old 2-digit territory `56` on HAATZA (HTTP 400) *(Test checks only the 400 status; message from code reading - Test 3.3)*
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "territory",
      "message": "territory must be a valid 2-letter uppercase Indian state code. Received: '56'"
    }
  ]
}
```

#### 10. Lowercase territory `ap` on HAATZA (HTTP 400) *(Test checks only the 400 status; message from code reading - Test 3.4)*
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "territory",
      "message": "territory must be a valid 2-letter uppercase Indian state code. Received: 'ap'"
    }
  ]
}
```

#### 11. Territory `ALL` in customer query (HTTP 400) *(Test checks only the 400 status; message from code reading - Test 3.5)*
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "territory",
      "message": "territory must be a valid 2-letter uppercase Indian state code. Received: 'ALL'"
    }
  ]
}
```

#### 12. Non-existent state code `ZZ` (HTTP 400) *(Test checks only the 400 status; message from code reading - Test 3.6)*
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

#### 13. Missing warehouseId on LITE (HTTP 400) *(Test checks only the 400 status; message from code reading - Test 5.1)*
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

#### 14. Invalid warehouseId `WH_99` on LITE (HTTP 400) *(Test checks only the 400 status; message from code reading - Test 5.2)*
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "warehouseId",
      "message": "warehouseId must be one of: WAREHOUSE001, WAREHOUSE002, WAREHOUSE003, WAREHOUSE004, WAREHOUSE005. Received: 'WH_99'"
    }
  ]
}
```

#### 15. Invalid page `0` or negative (HTTP 400) *(Test checks only the 400 status; message from code reading - Test 11.1)*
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

#### 16. Invalid limit $> 50$ (HTTP 400) *(Test checks only the 400 status; message from code reading - Test 11.2)*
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

#### 17. Duplicate query parameter (HTTP 400) *(Test checks only the 400 status; message from code reading - Test 11.4)*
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

#### 18. Missing Admin Key (HTTP 401 Unauthorized) *(From code reading)*
```json
{
  "success": false,
  "message": "Authentication required: Admin API key is missing. Provide x-admin-key or Authorization Bearer header.",
  "errors": []
}
```

#### 19. Invalid Admin Key (HTTP 403 Forbidden) *(From code reading)*
```json
{
  "success": false,
  "message": "Forbidden: Insufficient permissions",
  "errors": []
}
```

#### 20. Payload Too Large $> 100\text{ KB}$ (HTTP 413) *(From code reading)*
```json
{
  "success": false,
  "message": "Payload too large: Request body exceeds the 100KB size limit",
  "errors": []
}
```

#### 21. Rate Limit Exceeded (HTTP 429 Too Many Requests) *(From code reading)*
```json
{
  "success": false,
  "message": "ThrottlerException: Too Many Requests",
  "errors": []
}
```

#### 22. Database Error / Query Failure (HTTP 500) *(From code reading)*
```json
{
  "success": false,
  "message": "An unexpected error occurred while processing your request",
  "errors": []
}
```

### 11.2 Failure Scenario and Test Coverage Matrix

| Scenario | HTTP Status | DB Reached? | Cached? | Test Coverage Status |
|---|:---:|:---:|:---:|---|
| **Missing module** | 400 | **NO** | **NO** | **No test in suite** `[Confirmed in code]`; *Captured live via HTTP on 2026-11-30* |
| **Invalid module** | 400 | **NO** | **NO** | **No test** `[Confirmed in code]` |
| **Missing categoryId** | 400 | **NO** | **NO** | Covered by **Test 9.1** *(Test checks only 400 status; message from code reading)* |
| **Missing placement** | 400 | **NO** | **NO** | Covered by **Test 4.1** *(Test checks only 400 status; message from code reading)* |
| **Invalid placement (`TABLET`)** | 400 | **NO** | **NO** | Covered by **Test 4.2** *(Test checks only 400 status)*; *Captured live via HTTP on 2026-11-30* |
| **Lowercase placement (`desktop`)** | 400 | **NO** | **NO** | Covered by **Test 4.3** *(Test checks only 400 status; message from code reading)* |
| **Numeric PIN code (`560001`)** | 400 | **NO** | **NO** | Covered by **Test 3.2** *(Test checks only 400 status; message from code reading)* |
| **Old 2-digit territory (`56`)** | 400 | **NO** | **NO** | Covered by **Test 3.3** *(Test checks only 400 status; message from code reading)* |
| **Lowercase territory (`ap`)** | 400 | **NO** | **NO** | Covered by **Test 3.4** *(Test checks only 400 status; message from code reading)* |
| **Territory = ALL (`ALL`)** | 400 | **NO** | **NO** | Covered by **Test 3.5** *(Test checks only 400 status; message from code reading)* |
| **Invalid non-state territory (`ZZ`)** | 400 | **NO** | **NO** | Covered by **Test 3.6** *(Test checks only 400 status; message from code reading)* |
| **Missing territory on HAATZA** | 400 | **NO** | **NO** | Covered by **Test 12.5** *(Test checks only 400 status)*; *Captured live via HTTP on 2026-11-30* |
| **Missing warehouseId on LITE** | 400 | **NO** | **NO** | Covered by **Test 5.1** *(Test checks only 400 status; message from code reading)* |
| **Invalid warehouseId on LITE** | 400 | **NO** | **NO** | Covered by **Test 5.2** *(Test checks only 400 status; message from code reading)* |
| **Invalid page (`0`, negative, text)** | 400 | **NO** | **NO** | Covered by **Test 11.1** *(Test checks only 400 status; message from code reading)* |
| **Invalid limit ($<1$, $>50$, text)** | 400 | **NO** | **NO** | Covered by **Test 11.2** *(Test checks only 400 status; message from code reading)* |
| **Duplicate query parameters** | 400 | **NO** | **NO** | Covered by **Test 11.4** *(Test checks only 400 status; message from code reading)* |
| **Missing Admin API Key (401)** | 401 | **NO** | **NO** | **No test** `[Not verified]` |
| **Invalid Admin API Key (403)** | 403 | **NO** | **NO** | **No test** `[Not verified]` |
| **Payload Too Large (413)** | 413 | **NO** | **NO** | **No test** `[Not verified]` |
| **Rate Limit Exceeded (429)** | 429 | **NO** | **NO** | **No test** `[Not verified]` |
| **Database Connection Failure (500)**| 500 | **YES** | **NO** | **No test** `[Not verified]` |

---

## 12. Default and Empty Values (The No-Nulls Rule)

A strict rule of the Haatza platform is that **no customer response envelope may contain `null` or `undefined` values** `[Confirmed in code]` `[Confirmed by test]`.

### 12.1 Primitive Mapping Rules
Implemented in `src/modules/dashboard/dashboard-formatter.util.ts` lines 15–45:
- **String:** Replaced with empty string `""` (`normalizeString()`) `[Confirmed in code]`.
- **Integer:** Replaced with `0` (`normalizeInt()`) `[Confirmed in code]`.
- **Decimal / Float:** Replaced with `0.0` rounded to two decimal places (`normalizeDecimal()`) `[Confirmed in code]`.
- **Boolean:** Replaced with `false` (`normalizeBoolean()`) `[Confirmed in code]`.
- **Array:** Replaced with empty array `[]` `[Confirmed in code]`.
- **Object:** Replaced with empty object `{}` `[Confirmed in code]`.

### 12.2 JSON Decimal Serialization Notice
In JavaScript and JSON, numbers are 64-bit floating point. When `Math.round(n * 100) / 100` runs on an integer price like `60.00`, JavaScript stores it as `60`. When serialized by `JSON.stringify()`, trailing fractional zeroes are truncated (`"discount_price": 60` rather than `"60.00"`) `[Confirmed in code]`. Frontend applications displaying currency must format these numeric fields using `.toFixed(2)` on the client side `[Confirmed in code]`.

---

## 13. Main Logic and Design Decisions

| Technical Decision | Confirmed Behavior (Code & DB) | Reason for Decision | Status |
|---|---|---|:---:|
| **One API Serves Two Modules (`HAATZA` & `LITE`)** | `dashboard.controller.ts` routes both modules through `getCustomerDashboard()`. Both use the same database table `public.dashboard`, sequence sorting mechanism, and response envelope shape. `[Confirmed in code]` | Eliminates the maintenance cost of running separate backend microservices for quick-commerce vs national commerce. Frontend clients reuse a single layout rendering component hierarchy across both retail flows. | `[Inferred reasoning]` |
| **Dedicated Category UUIDs (`c4000000...`)** | `dashboard.config.ts` lines 4–6 hardcodes 18 HAATZA and 12 LITE category UUIDs starting with `c4000000-...`. No foreign key constraint links `category_id` in `public.dashboard` to the relational `categories` table. `[Confirmed in code]` | Completely decouples storefront presentation and promotional layout trees from deep transactional category catalog trees, preventing schema changes in the product taxonomy from breaking customer storefront screens. | `[Inferred reasoning]` |
| **28 State Codes for HAATZA (No PIN codes)** | `dashboard.schema.ts` strictly validates `territory` against the 28 uppercase 2-letter Indian state codes in `dashboard.config.ts`. Numeric PIN codes (`560001`) and numeric codes (`56`) are rejected with HTTP 400. `territory.util.ts` is unused in customer flow. `[Confirmed in code]` `[Confirmed by test]` | Indian e-commerce merchandising and festive campaigns operate at state boundaries. Limiting to 28 states bounds the in-memory cache footprint ($28 \times 18 \times 2 = 1,008$ possible keys), whereas supporting individual postal PIN codes would cause high cache churn and fragmentation. | `[Inferred reasoning]` |
| **Mandatory Warehouse ID for LITE (`WAREHOUSE001`..`005`)** | `dashboard.schema.ts` and `dashboard.service.ts` enforce that `warehouseId` is mandatory for LITE and must be one of the 5 configured IDs. `territory` is completely ignored on LITE. `[Confirmed in code]` `[Confirmed by test]` | Quick-commerce operates via localized fulfillment dark stores. Inventory, perishables stock, and hyper-local pricing are physically bound to each dark store hub, making physical warehouse partitioning necessary. | `[Inferred reasoning]` |
| **Single-Table JSONB Layout (Zero Relational Joins)** | `dashboard.service.ts` executes a single `findMany` query against `public.dashboard`. No joins or lookups to `products`, `categories`, `sellers`, or `inventory` tables exist. All card items are pre-rendered into the `items` JSONB column. `[Confirmed in code]` | Eliminates complex relational multi-table SQL joins during high-concurrency peak traffic events. Minimizes database connection pool utilization and query serialization latency. | `[Inferred reasoning]` |
| **Deterministic Ascending Sequence Sorting** | Compound ordering `ORDER BY sequence ASC, widget_id ASC` in SQL, and sorted in memory via `a.sequence - b.sequence || a.widget_id.localeCompare(b.widget_id)` in `dashboard-formatter.util.ts`. `[Confirmed in code]` `[Confirmed by test]` | Ensures visual layouts never jumble, flicker, or shift between page reloads, preventing Cumulative Layout Shift (CLS) on client devices. | `[Inferred reasoning]` |
| **IST Date Range Evaluation (UTC+05:30)** | `dashboard.service.ts` computes `startOfTodayIst` and `endOfTodayIst` by shifting UTC timestamps by +05:30. Evaluated as `effectiveFrom <= endOfTodayIst` AND `effectiveTo >= startOfTodayIst`. `[Confirmed in code]` | Commercial campaigns, flash sales, and marketing banners in India launch and expire at midnight India Standard Time. | `[Inferred reasoning]` |
| **Active Status Filter (`status = true`)** | Hardcoded in database query (`status: true`). Inactive rows are filtered out at the SQL layer. `[Confirmed in code]` | Provides operations teams an immediate kill-switch to deactivate broken, out-of-stock, or emergency promotions without deleting historical audit records or deploying code. | `[Inferred reasoning]` |
| **In-Memory LRU Caching & In-Flight Stampede Shielding** | `DashboardCacheService` implements an in-memory Map with 300s TTL, LRU eviction at 500 keys, and Promise deduplication via `inFlight` Map. `[Confirmed in code]` `[Confirmed by test]` | Storefront homepages represent the vast majority of all read traffic in retail applications. In-memory caching shields PostgreSQL from repetitive reads, while in-flight deduplication protects the database during cache invalidations. | `[Inferred reasoning]` |
| **Strict Zero-Nulls Policy** | `dashboard-formatter.util.ts` and `null-sanitizer.util.ts` convert null/undefined primitives into `""`, `0`, `0.0`, `false`, `[]`, or `{}`. `[Confirmed in code]` `[Confirmed by test]` | Protects native mobile apps (React Native, Swift, Kotlin) from fatal `NullPointerException` or `TypeError: Cannot read properties of null` runtime crashes during layout hydration. | `[Inferred reasoning]` |

---

## 14. Frontend Integration Guide

### 14.1 TypeScript Interfaces for Clients

```typescript
// Base item allowing custom/unmapped backend keys
export interface BaseWidgetItem {
  [key: string]: any;
}

export interface BannerItem extends BaseWidgetItem {
  banner_image: string;
  title: string;
  content: string;
  redirect_category_id: string;
  redirect_url: string;
}

export interface CategoryTileItem extends BaseWidgetItem {
  category_name: string;
  category_image: string;
  category_id: string;
}

export interface ProductItem extends BaseWidgetItem {
  product_id: string;
  product_title: string;
  product_image: string;
  category_id: string;
  mrp: number;
  discount_price: number;
  discount_percentage: number;
  is_add_to_cart: boolean;
}

export interface WidgetPagination {
  page: number;
  limit: number;
  total_items: number;
  total_pages: number;
  returned: number;
  has_next: boolean;
  has_prev: boolean;
}

export interface DashboardWidget {
  widget_id: string;
  widget_name: string;
  sequence: number;
  widget_redirect_to: string;
  redirect_category_id: string;
  redirect_product_id: string;
  items: (BannerItem | CategoryTileItem | ProductItem | BaseWidgetItem)[];
  pagination?: WidgetPagination;
}

export interface CustomerDashboardResponse {
  success: boolean;
  module: 'HAATZA' | 'LITE';
  categoryId: string;
  territory?: string;
  warehouseId?: string;
  count: number;
  widgets: DashboardWidget[];
}
```

### 14.2 React Integration Example (Loading, Empty, Error, Multi-Widget Rendering)

```tsx
import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { CustomerDashboardResponse, DashboardWidget } from './dashboard.types';

interface DashboardViewProps {
  module: 'HAATZA' | 'LITE';
  categoryId: string;
  territory?: string;   // e.g. "TN", "KA" (HAATZA only)
  warehouseId?: string; // e.g. "WAREHOUSE001" (LITE only)
  placement: 'DESKTOP' | 'MOBILE';
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  module,
  categoryId,
  territory,
  warehouseId,
  placement,
}) => {
  const [data, setData] = useState<CustomerDashboardResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    setLoading(true);
    setError(null);

    const params: Record<string, string> = {
      module,
      categoryId,
      placement,
    };

    if (module === 'HAATZA' && territory) {
      params.territory = territory;
    } else if (module === 'LITE' && warehouseId) {
      params.warehouseId = warehouseId;
    }

    axios
      .get<CustomerDashboardResponse>('https://haatza-backend.onrender.com/api/dashboard', { params })
      .then((res) => {
        if (isMounted) {
          setData(res.data);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (isMounted) {
          const errMsg = err.response?.data?.message || 'Failed to load storefront';
          setError(errMsg);
          setLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [module, categoryId, territory, warehouseId, placement]);

  // 1. Loading State
  if (loading) return <div className="spinner">Loading Storefront...</div>;

  // 2. Error State
  if (error) return <div className="error-alert">Error: {error}</div>;

  // 3. Empty State
  if (!data || data.widgets.length === 0) {
    return <div className="empty-view">No products or banners available in this category.</div>;
  }

  // 4. Multi-Widget Rendering strictly preserving sequence order
  return (
    <div className="storefront-container">
      {data.widgets.map((widget: DashboardWidget) => (
        <section key={widget.widget_id} className={`widget-section sequence-${widget.sequence}`}>
          <h2>{widget.widget_name}</h2>
          {renderWidgetItems(widget)}
        </section>
      ))}
    </div>
  );
};

function renderWidgetItems(widget: DashboardWidget) {
  // Infer item type from widget title keywords or item keys
  if (widget.widget_name.toLowerCase().includes('banner')) {
    return (
      <div className="banner-carousel">
        {widget.items.map((item: any, idx) => (
          <div key={idx} className="banner-slide">
            <img src={item.banner_image || item.imageUrl} alt={item.title} />
            {item.title && <h3>{item.title}</h3>}
          </div>
        ))}
      </div>
    );
  }

  if (widget.widget_name.toLowerCase().includes('categories')) {
    return (
      <div className="category-grid">
        {widget.items.map((item: any, idx) => (
          <div key={idx} className="category-tile">
            <img src={item.category_image} alt={item.category_name} />
            <span>{item.category_name}</span>
          </div>
        ))}
      </div>
    );
  }

  // Default Product Grid
  return (
    <div className="product-grid">
      {widget.items.map((item: any) => (
        <div key={item.product_id || item.id} className="product-card">
          <img src={item.product_image} alt={item.product_title} />
          <h4>{item.product_title}</h4>
          <p className="price">₹{Number(item.discount_price).toFixed(2)} <span className="mrp">₹{Number(item.mrp).toFixed(2)}</span></p>
          {item.is_add_to_cart && <button>Add to Cart</button>}
        </div>
      ))}
    </div>
  );
}
```

### 14.3 Frontend Contract Weaknesses
1. **No Explicit `item_type` Discriminator in Response:**
   - *Weakness:* The response items array does not include an explicit discriminator field like `"item_type": "PRODUCT"`.
   - *Workaround:* Identify item types by checking widget title keywords (e.g. `widget_name.toLowerCase().includes('banner')`) or inspecting property signatures (e.g. `'banner_image' in item` vs `'product_id' in item`).
2. **Decimal Precision Display:**
   - JSON numbers serialize `49.00` as `49`. Frontend clients must use `.toFixed(2)` when displaying currency.

---

## 15. Security and Validation

### 15.1 Implemented Security Measures
- **Zod Input Validation:** Validates query parameters against `customerDashboardQuerySchema`. Disallows array injection (e.g. `?page=1&page=2`) and unapproved string values `[Confirmed in code]` `[Confirmed by test]`.
- **SQL Injection Immunity:** Prisma 7 uses parameterized queries with bind variables (`$1, $2, $3...`). No dynamic SQL string concatenation is used `[Confirmed in code]`.
- **Rate Limiting:** Managed globally by `@nestjs/throttler` in `app.module.ts`. Capped at **60 requests per minute per IP address** `[Confirmed in code]`.
- **HTTP Security Headers:** Managed via Helmet middleware in `main.ts` (`noSniff`, `frameguard: DENY`, `hidePoweredBy`, and 1-year `HSTS`) `[Confirmed in code]`.
- **Constant-Time Admin Authentication:** `AdminAuthGuard` hashes supplied keys using SHA-256 and compares them via `crypto.timingSafeEqual()`, completely preventing timing side-channel attacks `[Confirmed in code]`.

> [!NOTE]
> **Resource Limits (In-Memory Cache Bounds):**
> `DashboardCacheService` enforces a strict capacity limit of 500 keys with LRU eviction and 300s TTL to prevent unbounded memory growth in the Node.js process `[Confirmed in code]` `[Confirmed by test]`.

### 15.2 Security Risks & Recommendations

| Item | Risk Level | Description & Recommendation | Status |
|---|:---:|---|:---:|
| **Permissive Universal CORS with Credentials** | **Medium/High** | *Implemented:* In `src/main.ts` lines 98–132, the custom CORS middleware reflects any incoming `Origin` header directly into `Access-Control-Allow-Origin` while setting `Access-Control-Allow-Credentials: true`. This allows any arbitrary third-party website visited by a user to issue credentialed cross-origin AJAX requests to the backend.<br/>*Recommendation, not implemented:* Replace dynamic origin echoing with a strict whitelist of verified production and staging origins (e.g. `https://haatza.com`, `https://admin.haatza.com`). | `[Confirmed in code]` |
| **Missing Reverse Proxy Trust Configuration** | **Medium (Likely on Render, not tested)** | *Implemented:* `src/main.ts` does not configure `app.set('trust proxy', 1)`. In production deployments behind reverse proxies (such as Render), if Express does not trust proxy headers, client IP evaluation may resolve to the reverse proxy's IP address rather than the client's true IP. If Throttler tracks clients by IP (note: not confirmed whether Throttler uses `req.ip` in this setup), all users routed through the same proxy edge server could share a single 60 req/min rate limit bucket.<br/>*Recommendation, not implemented:* Configure `app.set('trust proxy', 1)` in `main.ts` and verify Throttler IP tracking behavior. | `[Confirmed in code]` `[Not verified]` |
| **Admin Mode on Public Route** | **Medium** | *Implemented:* Passing `raw=true` on the public route `/api/dashboard` switches the controller into administrative listing mode. While guarded by `validateAdminAccess()`, combining public and administrative behaviors on one route increases attack surface.<br/>*Recommendation, not implemented:* Separate administrative raw listings into a dedicated route (e.g. `GET /api/admin/dashboard/raw`). | `[Confirmed in code]` |

---

## 16. Tests: Coverage and Gaps

The test runner was executed via:
```bash
node scripts/run-dashboard-tests.js
```

### 16.1 Raw Console Output Summary
- **Execution Date:** `2026-11-30` `[Confirmed by test]`
- **Overall Result:** **61 PASSED, 1 FAILED out of 62 total tests** `[Confirmed by test]`.
- **SHA-256 of Raw Output:** `12623c95b5c943f447cd8a6ddb21b38ab9a48227dd82047883cc0e016bbe4770` `[Confirmed by test]`.

### 16.2 Analysis of the Test 12.6 Failure (Outdated Test Fixture)
- **Observed Result:** `[❌ FAIL] Test 12.6: HAATZA TN vs AP Precedence: Cat 101 with TN gives 16 widgets (w0001 & w0004 present), AP gives 14 widgets` `[Confirmed by test]`.
  `Details: TN count: 16 (has w0001: true), AP count: 16 (has w0001: true)` `[Confirmed by test]`.
- **Root Cause:** In the original database seeding, rows `w0001` (Hero Banner, seq 1) and `w0004` (Suggested for You, seq 4) were seeded with `territory = 'TN'` without an `'ALL'` fallback. Test 12.6 hardcoded this legacy defect as its expected behavior (`AP count: 14`). On `2026-11-30`, an administrative database fix updated `w0001` and `w0004` to `territory = 'ALL'` so all 28 states receive 16 widgets. Because AP now receives 16 widgets, the test assertion failed. The test file was **not** edited per project rules.

### 16.3 Test Execution Architecture Disclosures
- **Direct Service Invocation (Not HTTP):** The test suite `scripts/run-dashboard-tests.js` tests `DashboardService.getCustomerDashboard()` directly by bootstrapping the NestJS application context `[Confirmed in code]`. It does not issue HTTP requests over network sockets or test the Express routing pipeline.
- **Mocked & Static Parts:**
  - **Part 1 (Tests 1.1 & 1.2):** Automated sorting assertions run against in-memory mocked DB arrays without touching the live database `[Confirmed in code]`.
  - **Part 2 (Tests 2.1, 2.2, 2.3):** Static codebase assertions inspecting source code strings for explicit `ORDER BY` clauses and sort implementations `[Confirmed in code]`.
- **LITE Tests 12.1–12.3 Fixture Limitation:** Tests 12.1 through 12.3 query LITE using a HAATZA category ID (`c4000000-0000-4000-8000-000000000101`) `[Confirmed in code]`. Because Category 101 contains 0 LITE widgets in the database, the API returns 0 widgets (`Widgets returned: 0`). Consequently, while these tests confirm that passing `territory` on LITE does not throw validation errors, they do **not** test territory independence against real LITE merchandising rows `[Not verified]`.

### 16.4 Explicit List of Unverified Areas
1. **AdminAuthGuard in HTTP Pipeline (No test):** `AdminAuthGuard` is **not tested** in `scripts/run-dashboard-tests.js`. No automated tests verify constant-time comparison or bearer token validation over HTTP `[Not verified]`.
2. **Error Status Codes 401, 403, 413, 429, 500 (No test):** No automated test cases exist in `run-dashboard-tests.js` for these failure paths *(marked "No test" in Section 11.2)* `[Not verified]`.
3. **Database Network Disconnection Recovery (Not verified):** Live socket drops, serverless connection timeouts, and connection pool reconnect behavior under network failure are handled by pg-pool and Prisma, but are not verified via automated test cases `[Not verified]`.

---

## 17. Limitations, Known Problems, and Features Not Built

### 17.1 Mismatches with Expected Design
1. **Territory Parameter Mismatch:**
   - *Design Expectation:* PIN-code prefix matching (e.g. `56` for Karnataka) documented in older design guides.
   - *Actual Code Implementation:* `dashboard.schema.ts` strictly rejects numeric PIN codes and numeric territory strings (e.g. `'56'`), requiring exclusively 2-letter uppercase Indian State Codes (`AP`, `KA`, `TN`, etc.) `[Confirmed in code]` `[Confirmed by test]`. The file `territory.util.ts` contains PIN-code resolution logic that is **dead / unused** by the customer validation pipe `[Confirmed in code]`.
2. **PostgreSQL Column Default Conflicts:**
   - In `public.dashboard`, column `placement` defaults to `'HOME'`. However, the customer API only accepts `'DESKTOP'` or `'MOBILE'`. Any row created with `'HOME'` will never be returned to customer storefronts `[Confirmed in code]`. (Verified: no rows currently use `placement = 'HOME'`) `[Confirmed in database]`.
   - In `public.dashboard`, column `territory` defaults to `'ALL'`. However, passing `'ALL'` in customer queries is rejected with HTTP 400 Bad Request `[Confirmed in code]` `[Confirmed by test]`.
3. **Seed Script vs. Database Discrepancy & Re-Seeding Behavior:**
   - *Seed Generator Code:* Inspection of `src/modules/dashboard/dashboard-seed.util.ts` lines 75–94 confirms that `generate628DashboardRows()` configures rows `w0001` (Hero Banner) and `w0004` (Suggested for You) with `territory = 'ALL'` `[Confirmed in code]`.
   - *Database Seeding Logic:* `DashboardService.seedDashboard()` ([dashboard.service.ts#L459-L491](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard.service.ts#L459-L491)) and `scripts/seed-dashboard-169.ts` execute row insertion using `ON CONFLICT (widget_id) DO NOTHING` (line 478) `[Confirmed in code]`.
   - *Operational Consequence:* The seeder does **not** update or overwrite existing rows in `public.dashboard`. Queries previously confirmed that `w0001` and `w0004` existed in the database with `territory = 'TN'`. The origin of how those `TN` rows were originally introduced into the database is **Not verified**. Calling `POST /api/dashboard/seed` on the existing database does not overwrite existing records. If the table were dropped or truncated and reseeded from code, `dashboard-seed.util.ts` would seed them with `territory = 'ALL'` `[Confirmed in code]`.

### 17.2 Known Edge Cases
1. **Day-Level Effective Date Granularity & 5-Minute Cache Window:**
   - Effective dates are evaluated against full calendar day boundaries in IST (`startOfTodayIst` 00:00:00 to `endOfTodayIst` 23:59:59.999) `[Confirmed in code]`. A widget scheduled to expire at 12:00 PM will remain visible until 23:59:59 IST.
   - Furthermore, because the in-memory cache has a 300-second (5-minute) TTL, widgets expiring at midnight IST can continue to be served from cache up to 5 minutes past midnight (00:05 IST) `[Confirmed in code]`.
2. **Missing Index on `category_id` (Scaling concern, no current impact):**
   - In `prisma/schema.prisma` lines 224–228, `public.dashboard` has 5 indexes declared: `(placement, sequence)`, `(module, status, sequence, createdAt)`, `(territory)`, `(warehouse_id)`, and `(effective_from, effective_to)`, but **no index covers `category_id`** either independently or as a composite index with `module` `[Confirmed in code]`. (Note: There are 5 indexes in `prisma/schema.prisma`, 6 in the live database, and the GIN index exists only in the database).
   - With 628 rows currently in the database, there is no noticeable performance impact. However, as the table grows significantly larger, the absence of an index on `category_id` (or composite `(module, category_id, placement)`) represents a scaling concern `[Confirmed in code]`.
3. **Unpaginated Delivery of Small Widgets During Pagination Requests:**
   - Opt-in item pagination applies **only** to individual widgets where `items.length > limit` ([dashboard-formatter.util.ts#L221-L241](file:///d:/Complete%20Haatza%20projects/haatza_backend/src/modules/dashboard/dashboard-formatter.util.ts#L221-L241)) `[Confirmed in code]`.
   - For widgets where `items.length <= limit` (e.g. `w0001` Hero Banner with 2 items, or Category Tiles with 10 items), the complete `items` array is returned in full on page 1, page 2, page 3, etc., with **no** `pagination` block attached `[Confirmed in code]` `[Confirmed by test]`. Clients requesting `page=2` for a paginated product grid will still receive the complete unpaginated banner items on that screen `[Confirmed by test]`.
4. **Indian Union Territories Not Supported:**
   - Union Territories (`DL`, `CH`, `PY`, `JK`, `LA`, etc.) are not present in `INDIAN_STATE_CODES` and cannot be queried on the HAATZA storefront `[Confirmed in code]`.

### 17.3 Dead / Deprecated Code
- `src/modules/dashboard/dashboard-resolver.service.ts`: Marked as `@deprecated`. Contains a redundant wrapper around `formatCleanWidget` `[Confirmed in code]`.
- `src/modules/dashboard/territory.util.ts`: PIN code matching functions (`resolveTerritory`, `isTerritoryMatch`) are bypassed by the strict state code validation in `dashboard.schema.ts` `[Confirmed in code]`.

### 17.4 Not Implemented Features
- **Dynamic Warehouse Table:** Not Implemented. Warehouses are constrained to a static TypeScript array (`WAREHOUSE001`..`WAREHOUSE005`) `[Confirmed in code]`.
- **Distributed Caching (Redis):** Not Implemented. Caching is purely in-process `[Confirmed in code]`.
- **Real-Time Product Catalog Synchronization:** Not Implemented. Changing product prices in the `Product` table does not automatically update JSONB items in `public.dashboard` `[Confirmed in code]`.

---

## 18. Quick-Reference Summary Table

| Architectural Feature | HAATZA Specification | LITE Specification | Status |
|---|---|---|:---:|
| **API Endpoint** | `GET /api/dashboard` (or `GET /dashboard`) | `GET /api/dashboard` (or `GET /dashboard`) | `[Confirmed in code]` |
| **HTTP Method** | `GET` | `GET` | `[Confirmed in code]` |
| **Authentication** | Public access (unless `raw=true`) | Public access (unless `raw=true`) | `[Confirmed in code]` |
| **Rate Limit** | 60 requests / minute per IP | 60 requests / minute per IP | `[Confirmed in code]` |
| **Mandatory Parameters** | `module=HAATZA`<br/>`categoryId=<UUID>`<br/>`placement=DESKTOP\|MOBILE`<br/>`territory=<STATE_CODE>` | `module=LITE`<br/>`categoryId=<UUID>`<br/>`placement=DESKTOP\|MOBILE`<br/>`warehouseId=WAREHOUSE001..005` | `[Confirmed in code]` |
| **Optional Parameters** | `page` (int $\ge 1$), `limit` (int $1..50$), `raw=true` | `page` (int $\ge 1$), `limit` (int $1..50$), `raw=true` | `[Confirmed in code]` |
| **Territory Parameter** | **Mandatory** (28 Indian State Codes) | **Strictly Omitted & Ignored** | `[Confirmed in code]` |
| **Warehouse Parameter** | Omitted | **Mandatory** (`WAREHOUSE001`–`WAREHOUSE005`) | `[Confirmed in code]` |
| **Database Table** | `public.dashboard` (PostgreSQL) | `public.dashboard` (PostgreSQL) | `[Confirmed in code]` |
| **Database Joins** | **Zero Joins** (All card items from `items` JSONB) | **Zero Joins** (All card items from `items` JSONB) | `[Confirmed in code]` |
| **Cache Key Format** | `dashboard:HAATZA:<plc>:<cat>:<state>[:p:l]` | `dashboard:LITE:<plc>:<cat>:<whId>[:p:l]` | `[Confirmed in code]` |
| **Cache Mechanism** | In-Memory LRU Map with in-flight deduplication | In-Memory LRU Map with in-flight deduplication | `[Confirmed in code]` |
| **Default Cache TTL** | 300 Seconds (5 Minutes) | 300 Seconds (5 Minutes) | `[Confirmed in code]` |
| **Max Cache Entries** | 500 Keys (Strict LRU Eviction) | 500 Keys (Strict LRU Eviction) | `[Confirmed in code]` |
| **Success Status Code** | `200 OK` | `200 OK` | `[Confirmed by live call]` |
| **Common Failure Codes** | `400 Bad Request` (Validation)<br/>`401 Unauthorized` (Missing Admin Key)<br/>`403 Forbidden` (Invalid Admin Key)<br/>`413 Payload Too Large` (> 100KB)<br/>`429 Too Many Requests` (Rate Limit)<br/>`500 Internal Server Error` (Database Failure) | Same as HAATZA | `[Confirmed in code]` `[Confirmed by test]` |
| **Null Value Policy** | **Strict Zero Nulls** (Strings `""`, Ints `0`, Decimals `0.0`, Bools `false`, Arrays `[]`) | Same as HAATZA | `[Confirmed in code]` `[Confirmed by test]` |

---

## 19. Line-Number Citations Verification Table

Before finalizing this documentation, every referenced file was re-opened and inspected line-by-line to verify exact line boundaries.

| Cited File Path | Cited Lines | Code / Logic Present at Cited Lines | Match Status / Exact Found Range |
|---|---|---|---|
| `prisma/schema.prisma` | Lines 202–230 | Prisma model `Dashboard` defining columns, defaults, and 5 `@@index` mappings (5 in `prisma/schema.prisma`, 6 in the live database, and the GIN index exists only in the database) | **Opened & Confirmed:** Lines 202–230 |
| `prisma/schema.prisma` | Lines 224–228 | Database index definitions (5 `@@index` lines; confirms no index covers `category_id`; 5 in `prisma/schema.prisma`, 6 in the live database, and the GIN index exists only in the database) | **Opened & Confirmed:** Lines 224–228 |
| `src/main.ts` | Lines 90–237 | Application bootstrap function containing middleware, Helmet, CORS, and exception filter | **Opened & Confirmed:** Lines 90–237 |
| `src/main.ts` | Lines 98–132 | Zero-CORS-block middleware dynamically echoing incoming origins with `credentials: true` | **Opened & Confirmed:** Lines 98–132 |
| `src/main.ts` | Lines 135–147 | High-resolution response timing middleware adding `X-Response-Time` and `Server-Timing` | **Opened & Confirmed:** Lines 135–147 |
| `src/main.ts` | Lines 150–177 | Express body parsing with 100KB limit and trailing-comma fault tolerance | **Opened & Confirmed:** Lines 150–177 |
| `src/main.ts` | Lines 181–194 | Helmet security headers (`frameguard: deny`, `noSniff`, `hsts: 1 year`, `hidePoweredBy`) | **Opened & Confirmed:** Lines 181–194 |
| `src/main.ts` | Lines 203–227 | Global CORS configuration via `app.enableCors()` | **Opened & Confirmed:** Lines 203–227 |
| `src/main.ts` | Line 230 | Registration of global `HttpExceptionFilter` | **Opened & Confirmed:** Line 230 |
| `src/app.module.ts` | Lines 16–46 | Root `AppModule` class definition | **Opened & Confirmed:** Lines 16–46 |
| `src/app.module.ts` | Lines 18–26 | `ThrottlerModule.forRoot` configuration (limit: 60, ttl: 60s) | **Opened & Confirmed:** Lines 18–26 |
| `src/app.module.ts` | Lines 40–44 | Global provider registration of `APP_GUARD` with `ThrottlerGuard` | **Opened & Confirmed:** Lines 40–44 |
| `src/common/filters/http-exception.filter.ts` | Lines 21–126 | `HttpExceptionFilter` class definition | **Opened & Confirmed:** Lines 21–126 |
| `src/common/filters/http-exception.filter.ts` | Lines 38–90 | NestJS `HttpException` normalization branch (status, message, errors) | **Opened & Confirmed:** Lines 38–90 |
| `src/common/filters/http-exception.filter.ts` | Lines 92–116 | Express middleware error branch (normalizing 413 Payload Too Large) | **Opened & Confirmed:** Lines 92–116 |
| `src/common/filters/http-exception.filter.ts` | Lines 118–125 | Database/unexpected error branch invoking `handleDatabaseError(exception)` | **Opened & Confirmed:** Lines 118–125 |
| `src/common/guards/admin-auth.guard.ts` | Lines 20–27 | `timingSafeCompare()` hashing supplied/expected keys with SHA-256 before `timingSafeEqual()` | **Opened & Confirmed:** Lines 20–27 |
| `src/common/guards/admin-auth.guard.ts` | Lines 42–95 | `AdminAuthGuard.canActivate()` checking admin credentials | **Opened & Confirmed:** Lines 42–95 |
| `src/common/guards/admin-auth.guard.ts` | Lines 64–71 | Missing admin key check throwing `UnauthorizedException` (HTTP 401) | **Opened & Confirmed:** Lines 64–71 |
| `src/common/guards/admin-auth.guard.ts` | Lines 84–91 | Key mismatch comparison check throwing `ForbiddenException` (HTTP 403) | **Opened & Confirmed:** Lines 84–91 |
| `src/common/pipes/zod-validation.pipe.ts` | Lines 10–27 | `ZodValidationPipe.transform()` executing `schema.safeParse()` and throwing `BadRequestException` | **Opened & Confirmed:** Lines 10–27 |
| `src/common/utils/null-sanitizer.util.ts` | Lines 15–90 | Set definitions for `NUMERIC_KEYS`, `BOOLEAN_KEYS`, `ARRAY_KEYS`, and `OBJECT_KEYS` | **Opened & Confirmed:** Lines 15–90 |
| `src/common/utils/null-sanitizer.util.ts` | Lines 92–126 | Recursive `sanitizeNulls<T>()` converting null/undefined primitives into typed defaults | **Opened & Confirmed:** Lines 92–126 |
| `src/common/utils/api-error.util.ts` | Lines 11–52 | `handleDatabaseError()` function handling Prisma and unexpected errors | **Opened & Confirmed:** Lines 11–52 |
| `src/common/utils/api-error.util.ts` | Lines 14–40 | Prisma `P2002` unique constraint violation handling returning HTTP 409 | **Opened & Confirmed:** Lines 14–40 |
| `src/common/utils/api-error.util.ts` | Lines 43–52 | Default error handler returning HTTP 500 for unmapped database exceptions | **Opened & Confirmed:** Lines 43–52 |
| `src/modules/dashboard/dashboard.controller.ts` | Line 39 | `@Controller(['api/dashboard', 'dashboard'])` route decorator | **Opened & Confirmed:** Line 39 |
| `src/modules/dashboard/dashboard.controller.ts` | Lines 54–64 | `getDashboard()` handling public layout or branching to admin list on `query.raw` | **Opened & Confirmed:** Lines 54–64 |
| `src/modules/dashboard/dashboard.controller.ts` | Lines 72–77 | `getCustomerDashboard()` explicit customer storefront layout endpoint | **Opened & Confirmed:** Lines 72–77 |
| `src/modules/dashboard/dashboard.controller.ts` | Lines 84–93 | `clearCache()` admin endpoint (`POST /api/dashboard/cache/clear`) | **Opened & Confirmed:** Lines 84–93 |
| `src/modules/dashboard/dashboard.controller.ts` | Lines 101–111 | `seedDashboard()` admin endpoint (`POST /api/dashboard/seed`) | **Opened & Confirmed:** Lines 101–111 |
| `src/modules/dashboard/dashboard.controller.ts` | Lines 117–124 | `createWidget()` admin endpoint (`POST /api/dashboard`) | **Opened & Confirmed:** Lines 117–124 |
| `src/modules/dashboard/dashboard.controller.ts` | Lines 129–173 | `validateAdminAccess()` constant-time key validation (formerly cited 129–165; ends at line 173) | ⚠️ **Range Corrected:** Full method spans Lines 129–173 |
| `src/modules/dashboard/dashboard.service.ts` | Lines 42–71 | `formatWidget()` helper formatting database record for Admin/CMS (formerly cited 42–60; ends at line 71) | ⚠️ **Range Corrected:** Full method spans Lines 42–71 |
| `src/modules/dashboard/dashboard.service.ts` | Lines 45–48 | Stripping perpetual expiry date (`PERPETUAL_EXPIRY_ISO`) to `""` in admin widget response | **Opened & Confirmed:** Lines 45–48 |
| `src/modules/dashboard/dashboard.service.ts` | Lines 85–215 | `getCustomerDashboard()` core orchestration method for customer storefront layout | **Opened & Confirmed:** Lines 85–215 |
| `src/modules/dashboard/dashboard.service.ts` | Lines 86–120 | Parameter guard validation (module, categoryId, territory, placement, warehouseId, pagination) | **Opened & Confirmed:** Lines 86–120 |
| `src/modules/dashboard/dashboard.service.ts` | Lines 122–130 | Cache key generation via `this.cacheService.buildKey()` | **Opened & Confirmed:** Lines 122–130 |
| `src/modules/dashboard/dashboard.service.ts` | Lines 133–214 | `cacheService.getOrSet()` cache check and database loader execution | **Opened & Confirmed:** Lines 133–214 |
| `src/modules/dashboard/dashboard.service.ts` | Lines 135–147 | Full calendar day date range calculation in India Standard Time (`startOfTodayIst`, `endOfTodayIst`) | **Opened & Confirmed:** Lines 135–147 |
| `src/modules/dashboard/dashboard.service.ts` | Lines 157–170 | Prisma `where` clause construction with separate HAATZA (`territory IN`) and LITE (`warehouseId`) filters | **Opened & Confirmed:** Lines 157–170 |
| `src/modules/dashboard/dashboard.service.ts` | Lines 172–175 | `prisma.dashboard.findMany({ where, orderBy: [{ sequence: 'asc' }, { widgetId: 'asc' }] })` | **Opened & Confirmed:** Lines 172–175 |
| `src/modules/dashboard/dashboard.service.ts` | Lines 178–202 | In-memory sequence deduplication (exact state code beats `ALL` for HAATZA; lowest `widgetId` for LITE) | **Opened & Confirmed:** Lines 178–202 |
| `src/modules/dashboard/dashboard.service.ts` | Lines 205–213 | Final response formatting call to `formatDashboardResponse()` | **Opened & Confirmed:** Lines 205–213 |
| `src/modules/dashboard/dashboard.service.ts` | Lines 459–491 | `seedDashboard()` seeding rows using `ON CONFLICT DO NOTHING` (formerly cited 459–485; method ends line 491) | ⚠️ **Range Corrected:** Full method spans Lines 459–491 (SQL at L478) |
| `src/modules/dashboard/dashboard.schema.ts` | Lines 225–288 | `validatePaginationParams()` validating optional `page` and `limit` (formerly cited 225–292) | ⚠️ **Range Corrected:** Function body spans Lines 225–288 |
| `src/modules/dashboard/dashboard.schema.ts` | Lines 299–460 | `customerDashboardQuerySchema` Zod validation definition for incoming query parameters | **Opened & Confirmed:** Lines 299–460 |
| `src/modules/dashboard/dashboard.schema.ts` | Line 462 | `CustomerDashboardQueryInput` type inference | **Opened & Confirmed:** Line 462 |
| `src/modules/dashboard/dashboard.config.ts` | Lines 4–6 | Domain notice that dashboard uses independent `c4000000...` category UUIDs | **Opened & Confirmed:** Lines 4–6 |
| `src/modules/dashboard/dashboard.config.ts` | Lines 27–44 | Category UUID constants for HAATZA Categories 101 through 118 | **Opened & Confirmed:** Lines 27–44 |
| `src/modules/dashboard/dashboard.config.ts` | Lines 70–75 | `INDIAN_STATE_CODES` array defining the 28 supported Indian state codes | **Opened & Confirmed:** Lines 70–75 |
| `src/modules/dashboard/dashboard.config.ts` | Lines 86–92 | `LITE_WAREHOUSES` array defining warehouses `WAREHOUSE001` through `WAREHOUSE005` | **Opened & Confirmed:** Lines 86–92 |
| `src/modules/dashboard/dashboard.config.ts` | Lines 103–106 | `ALLOWED_PLACEMENTS` array defining `'DESKTOP'` and `'MOBILE'` | **Opened & Confirmed:** Lines 103–106 |
| `src/modules/dashboard/dashboard.config.ts` | Lines 254–257 | `CACHE_DEFAULTS` defining `TTL_SECONDS: 300` and `MAX_ENTRIES: 500` (formerly mis-cited as 111–114) | ⚠️ **Range Corrected:** Lines 254–257 (L111–114 defines `CategoryDefinition`) |
| `src/modules/dashboard/dashboard.types.ts` | Lines 10–33 | Item card interfaces (`BannerItem`, `CategoryTileItem`, `ProductItem`) | **Opened & Confirmed:** Lines 10–33 |
| `src/modules/dashboard/dashboard.types.ts` | Lines 35–43 | `WidgetPagination` metadata interface | **Opened & Confirmed:** Lines 35–43 |
| `src/modules/dashboard/dashboard.types.ts` | Lines 45–54 | `CleanDashboardWidget` interface | **Opened & Confirmed:** Lines 45–54 |
| `src/modules/dashboard/dashboard.types.ts` | Lines 56–64 | `CustomerDashboardResponse` envelope interface | **Opened & Confirmed:** Lines 56–64 |
| `src/modules/dashboard/dashboard.types.ts` | Lines 66–75 | `DashboardQueryDto` interface | **Opened & Confirmed:** Lines 66–75 |
| `src/modules/dashboard/dashboard-cache.service.ts` | Lines 10–22 | `DashboardCacheService` initialization with 300s TTL and 500-key capacity limit | **Opened & Confirmed:** Lines 10–22 |
| `src/modules/dashboard/dashboard-cache.service.ts` | Lines 29–52 | `buildKey()` generating standardized cache keys for HAATZA and LITE | **Opened & Confirmed:** Lines 29–52 |
| `src/modules/dashboard/dashboard-cache.service.ts` | Lines 58–71 | `get()` checking expiration and refreshing LRU order (delete and re-insert to tail) | **Opened & Confirmed:** Lines 58–71 |
| `src/modules/dashboard/dashboard-cache.service.ts` | Lines 77–89 | `set()` evicting oldest entry (`this.cache.keys().next().value`) when size $\ge 500$ | **Opened & Confirmed:** Lines 77–89 |
| `src/modules/dashboard/dashboard-cache.service.ts` | Lines 95–121 | `getOrSet()` in-flight Promise deduplication preventing cache stampedes | **Opened & Confirmed:** Lines 95–121 |
| `src/modules/dashboard/dashboard-cache.service.ts` | Lines 126–165 | Invalidation methods (`invalidateKey`, `invalidateCategory`, `invalidateModule`, `clearAll`) | **Opened & Confirmed:** Lines 126–165 |
| `src/modules/dashboard/dashboard-formatter.util.ts` | Lines 47–132 | `formatWidgetItem()` formatting item fields (formerly cited 47–118; ends at line 132; L53 `{ ...item }`) | ⚠️ **Range Corrected:** Full function spans Lines 47–132 |
| `src/modules/dashboard/dashboard-formatter.util.ts` | Lines 135–151 | `getWidgetItemType()` mapping widget title keywords to `BANNER`, `CATEGORY_TILE`, or `PRODUCT` | **Opened & Confirmed:** Lines 135–151 |
| `src/modules/dashboard/dashboard-formatter.util.ts` | Lines 159–189 | `formatCleanWidget()` stripping internal database columns and applying Section 10 defaults | **Opened & Confirmed:** Lines 159–189 |
| `src/modules/dashboard/dashboard-formatter.util.ts` | Lines 200–264 | `formatDashboardResponse()` orchestrating sorting, opt-in item slicing, and final envelope creation | **Opened & Confirmed:** Lines 200–264 |
| `src/modules/dashboard/dashboard-formatter.util.ts` | Lines 211–212 | In-memory sorting by sequence ascending with `widget_id` localeCompare tie-breaker | **Opened & Confirmed:** Lines 211–212 |
| `src/modules/dashboard/dashboard-formatter.util.ts` | Lines 214–242 | Opt-in pagination slicing items for widgets where `items.length > limit` | **Opened & Confirmed:** Lines 214–242 |
| `src/modules/dashboard/territory.util.ts` | Lines 1–260 | PIN code prefix mapping utility (dead/unused in customer API flow) | **Opened & Confirmed:** Lines 1–260 |
| `src/modules/dashboard/dashboard-resolver.service.ts` | Lines 1–14 | Deprecated wrapper around `formatCleanWidget()` | **Opened & Confirmed:** Lines 1–14 |
| `src/modules/dashboard/dashboard-seed.util.ts` | Lines 71–98 | `generate628DashboardRows()` desktop row generation loop (see explanation below) | **Opened & Confirmed:** Lines 71–98 |
| `src/modules/dashboard/dashboard-seed.util.ts` | Lines 75–94 | Specific `DashboardSeedRow` object literal configuring desktop rows with `territory = 'ALL'` | **Opened & Confirmed:** Lines 75–94 |
| `scripts/seed-dashboard-169.ts` | Lines 31–42 | Row insertion query with `ON CONFLICT (widget_id) DO NOTHING` (line 41) | **Opened & Confirmed:** Lines 31–42 |
| `scripts/run-dashboard-tests.js` | Lines 1–1667 | Standalone automated test runner executing 62 test cases across 12 parts (formerly cited 1–1668) | ⚠️ **Range Corrected:** File has 1667 lines |

#### Explanation of Dual Citations for `dashboard-seed.util.ts` (Lines 71–98 vs. Lines 75–94)
- **Lines 71–98** constitutes the complete containing **`for` loop iteration block** inside `generate628DashboardRows()`: it calculates the `widgetId` string (e.g. `w0001`..`w0169`), retrieves the items from `HAATZA_DASHBOARD_ITEMS`, constructs the seed row, pushes it into `haatzaDesktopRows` and `rows`, and increments `haatzaDesktopIndex`.
- **Lines 75–94** constitutes the **exact object literal expression** (`const row: DashboardSeedRow = { ... }`) defined within that loop: this is where `territory: 'ALL'` (line 80), `placement: 'DESKTOP'` (line 78), and `module: 'HAATZA'` (line 90) are explicitly assigned.
