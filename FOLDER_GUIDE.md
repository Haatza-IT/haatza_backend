# Haatza Backend — Folder & File Guide

This guide explains every folder and file in `haatza_backend` using simple words.

---

## 1. How One API Request Travels

When a mobile app or website calls an API, the request moves in this order:

```text
Request (from phone or browser)
  -> main.ts             (starts server, sets CORS, Helmet security, JSON parser, error filter)
  -> app.module.ts       (connects all feature modules)
  -> controller          (matches the URL path and HTTP method like GET or POST)
  -> guard               (runs FIRST before validation: global rate limit + x-admin-key check on admin routes)
  -> pipe / schema (Zod) (runs AFTER guards: checks if inputs are valid; stops bad requests with 400 error)
  -> service             (runs business rules, cache checks, and builds the response)
  -> database (Prisma)   (runs SQL queries on PostgreSQL on Neon)
  -> response (JSON)     (sends clean JSON back to the app)
```

---

## 2. Folder Tree (What Each Folder Is For)

| Folder | What it is for | Do I edit it? |
|---|---|---|
| `src/` | All backend TypeScript source code | **Yes** (most work happens here) |
| `src/category-header/` | `GET /api/v1/category-header` API (Haatza + Lite top categories) | **Yes** |
| `src/common/` | Shared helpers used across many APIs | Sometimes |
| `src/common/filters/` | Catches errors and formats error JSON | Rarely |
| `src/common/guards/` | Checks admin API keys before running a route | Rarely |
| `src/common/pipes/` | Runs Zod schemas automatically on request data | Rarely |
| `src/common/utils/` | Small helper tools (hashing, cookies, null cleanup, errors) | Sometimes |
| `src/common/validations/` | Shared Zod rules (phone, email, PIN code, PAN, GSTIN, IFSC) | Sometimes |
| `src/database/` | Connects to PostgreSQL via Prisma 7 | Rarely |
| `src/generated/prisma/` | Auto-built Prisma database client code | **No** (auto-created by `prisma generate`) |
| `src/modules/` | All other feature APIs, one folder per feature | **Yes** |
| `src/modules/auth/` | Refresh token and logout APIs | When changing auth |
| `src/modules/dashboard/` | Home screen widgets API (`/api/dashboard`) | **Yes** |
| `src/modules/dashboard/data/` | Static seed widget data for Haatza and Lite | Only for seed data |
| `src/modules/employees/` | Employee role update API | When changing employees |
| `src/modules/health/` | Server health check and Render keep-alive ping | Rarely |
| `src/modules/member-auth/` | Customer login, OTP, and forgot-password APIs | When changing login |
| `src/modules/members/` | Member signup API | When changing signup |
| `src/modules/nest-areas/` | Nest service area management APIs (admin) | When changing Nest areas |
| `src/modules/nest-experts/` | Nest expert role update API | When changing Nest experts |
| `src/modules/products/` | Product CRUD and category product APIs | When changing products |
| `src/modules/sellers/` | Seller onboarding API | When changing sellers |
| `prisma/` | Database table schema and SQL migration history | **Yes** (when DB tables change) |
| `prisma/migrations/` | Saved SQL changes run on the database in order | Auto-created by Prisma migrate |
| `scripts/` | Manual helper scripts (seeding, backups, old test runners) | Only for manual tasks |
| `docs/` | Markdown guides and documentation files | Optional (docs only) |
| `backups/` | Local JSON backup files | **No** (gitignored) |
| `scratch/` | Temporary test/debug scripts and dumps (799 files) | **No** (gitignored) |
| `dist/` | Compiled JavaScript output from `npm run build` | **No** (auto-created) |
| `node_modules/` | Installed npm packages | **No** (auto-created by `npm install`) |
| `.agents/`, `.claude/`, `.windsurf/` | AI coding assistant rules and skills | **No** (tooling only) |
| `.git/` | Git version history | **No** (managed by Git) |

---

## 3. Every File Inside `src/`

### Root of `src/`
- `src/main.ts` — Starts the NestJS server, sets CORS, Helmet headers, body parsing, timing headers, and the global error filter. (All APIs)
- `src/app.module.ts` — Root module that plugs every feature module, `PrismaModule`, and the 60 req/min `ThrottlerGuard` together. (All APIs)

### `src/category-header/`
- `src/category-header/category-header.module.ts` — Bundles the category-header controller and service. (`GET /api/v1/category-header`)
- `src/category-header/category-header.controller.ts` — Handles `GET /api/v1/category-header` and returns `{ status: false, message }` on 400 errors. (`Category Header`)
- `src/category-header/category-header.schema.ts` — Validates `module`, `territory`, `latitude`, `longitude`, `userEmail`, and `placement` with Zod. (`Category Header`)
- `src/category-header/category-header.service.ts` — Runs Haatza and Lite queries (nearest darkhouse, open hours, ETA, surge fee, nearest address, categories). (`Category Header`)

### `src/common/`
- `src/common/filters/http-exception.filter.ts` — Catches thrown errors and turns them into `{ success: false, message, errors }`. (All APIs except `category-header` 400s)
- `src/common/guards/admin-auth.guard.ts` — Verifies `x-admin-key` or `Bearer` token against `ADMIN_API_KEY`. (`employees`, `nest-areas`, `nest-experts`, `sellers`, `products` write routes, `dashboard` write routes)
- `src/common/pipes/zod-validation.pipe.ts` — Runs a Zod schema on request body/query and throws 400 if invalid. (`employees`, `members`, `member-auth`, `nest-areas`, `nest-experts`, `products`, `sellers`, `dashboard`)
- `src/common/utils/api-error.util.ts` — Turns Prisma database error codes (like duplicate email/key) into clean HTTP errors. (Used by `http-exception.filter.ts`)
- `src/common/utils/api-response.util.ts` — Formats Zod errors into a `{ field, message }` array. (Used by `zod-validation.pipe.ts`)
- `src/common/utils/cookie.util.ts` — Reads and sets/clears the HttpOnly `refreshToken` cookie. (`auth`, `member-auth`, `members`)
- `src/common/utils/null-sanitizer.util.ts` — Replaces `null` or `undefined` values with safe defaults (`""`, `0`, `[]`, `false`). (`dashboard`, `products`)
- `src/common/utils/password.util.ts` — Hashes and verifies passwords using `bcryptjs` (12 rounds). (`members`, `member-auth`, `sellers`)
- `src/common/utils/sanitizer.util.ts` — Old helper to strip password and mask bank account numbers; **not imported anywhere in `src/`**. (Unused)
- `src/common/validations/banking.validation.ts` — Validates Indian IFSC codes and bank account numbers. (`sellers`)
- `src/common/validations/common.validation.ts` — Shared Zod schemas for UUIDs, 6-digit PIN codes, and passcodes. (`employees`, `members`, `member-auth`, `nest-experts`, `products`, `sellers`)
- `src/common/validations/email.validation.ts` — Shared Zod schema that trims, lowercases, and checks emails. (`members`, `member-auth`, `sellers`)
- `src/common/validations/phone.validation.ts` — Cleans and checks 10-digit Indian mobile numbers (`+91`, `91`, `0`). (`members`, `member-auth`, `sellers`)
- `src/common/validations/tax.validation.ts` — Validates Indian PAN numbers and GSTIN with Mod-36 checksum. (`products`, `sellers`)

### `src/database/`
- `src/database/prisma.module.ts` — Marks `PrismaService` and `UserMasterRepository` as `@Global()` so every module can use them. (All database APIs)
- `src/database/prisma.service.ts` — Creates the `pg.Pool` + `@prisma/adapter-pg` connection to Neon PostgreSQL and pings every 4 minutes. (All database APIs)
- `src/database/user-master.repository.ts` — Reusable queries for the `user_masters` table. (`employees`, `members`, `member-auth`, `nest-experts`, `sellers`)

### `src/generated/prisma/`
- `src/generated/prisma/*` — Auto-generated Prisma 7 client files (`client.ts`, models, enums). Rebuilt when running `npm run prisma:generate` or `npm run build`.

### `src/modules/auth/`
- `src/modules/auth/auth.module.ts` — Registers `AuthController` and `AuthService`. (`auth`)
- `src/modules/auth/auth.controller.ts` — Handles `POST /api/auth/refresh`, `revoke`, and `logout`. (`auth`)
- `src/modules/auth/auth.service.ts` — Creates JWT access tokens (15 min) and rotates/revokes refresh tokens (2 hr) in DB. (`auth`, `member-auth`, `members`)
- `src/modules/auth/auth.types.ts` — TypeScript types for JWT payloads, token sessions, and audit info. (`auth`, `member-auth`, `members`)

### `src/modules/dashboard/`
- `src/modules/dashboard/dashboard.module.ts` — Registers `DashboardController`, `DashboardService`, and `DashboardCacheService`. (`dashboard`)
- `src/modules/dashboard/dashboard.controller.ts` — Exposes customer `GET /api/dashboard` and admin CRUD/cache/seed routes. (`dashboard`)
- `src/modules/dashboard/dashboard.schema.ts` — Validates customer query params, pagination, and admin widget create/update bodies. (`dashboard`)
- `src/modules/dashboard/dashboard.service.ts` — Queries `dashboard` table (`darkhouse_id`, `placement`, IST date range), deduplicates sequences, and handles admin CRUD + seeding. (`dashboard`)
- `src/modules/dashboard/dashboard.config.ts` — Holds category UUIDs, widget mappings, Indian state codes, default placement, and `normalizePlacement()`. (`dashboard`)
- `src/modules/dashboard/dashboard.types.ts` — TypeScript interfaces for widget items, responses, and DTOs. (`dashboard`)
- `src/modules/dashboard/dashboard-cache.service.ts` — In-memory LRU cache (TTL 300s, max 500 keys) with in-flight deduplication. (`dashboard`)
- `src/modules/dashboard/dashboard-formatter.util.ts` — Formats widgets cleanly for customer responses and adds item pagination when `page`/`limit` is passed. (`dashboard`)
- `src/modules/dashboard/dashboard-seed.util.ts` — Builds 628 seed rows for `POST /api/dashboard/seed`. (`dashboard` admin seed)
- `src/modules/dashboard/dashboard-resolver.service.ts` — Deprecated legacy wrapper around `formatCleanWidget`; **not imported anywhere in `src/`**. (Unused)
- `src/modules/dashboard/territory.util.ts` — PIN-code prefix to Indian state mapper; **not imported anywhere in `src/`**. (Unused)
- `src/modules/dashboard/data/haatza-dashboard-items.data.ts` — Static JSON item lists for Haatza seed widgets. (`dashboard-seed.util.ts`)
- `src/modules/dashboard/data/lite-dashboard-items.data.ts` — Static JSON item lists for Lite seed widgets. (`dashboard-seed.util.ts`)

### `src/modules/employees/`
- `src/modules/employees/employees.module.ts` — Registers `EmployeesController` and `EmployeesService`. (`employees`)
- `src/modules/employees/employees.controller.ts` — Admin-only `POST /api/haatza_employee` route (throttled to 10 req/min). (`employees`)
- `src/modules/employees/employees.schema.ts` — Zod schema checking `userId` and `isHaatzaEmployee`. (`employees`)
- `src/modules/employees/employees.service.ts` — Updates `isHaatzaEmployee` flag on a user in `user_masters`. (`employees`)
- `src/modules/employees/employees.types.ts` — TypeScript DTO and response interfaces for employees. (`employees`)

### `src/modules/health/`
- `src/modules/health/health.module.ts` — Registers `HealthController` and `KeepAliveService`. (`health`)
- `src/modules/health/health.controller.ts` — Handles `GET /health` and `GET /api/health` uptime checks. (`health`)
- `src/modules/health/keep-alive.service.ts` — Pings `/health` every 3 minutes so Render free tier stays awake. (`health`)

### `src/modules/member-auth/`
- `src/modules/member-auth/member-auth.module.ts` — Registers member login, OTP, SMS, and email services. (`member-auth`)
- `src/modules/member-auth/member-auth.controller.ts` — Exposes 8 customer login/OTP/password routes under `login_Haatza_Members`. (`member-auth`)
- `src/modules/member-auth/member-auth.schema.ts` — Zod schemas for login, OTP generate/verify/resend, and forgot/reset password. (`member-auth`)
- `src/modules/member-auth/member-auth.service.ts` — Runs login checks, encrypted OTP storage/verification, password reset, and token issue. (`member-auth`)
- `src/modules/member-auth/member-auth.types.ts` — TypeScript DTO and response types for member auth. (`member-auth`)
- `src/modules/member-auth/fast2sms.service.ts` — Sends OTP SMS messages via Fast2SMS API (or logs in mock mode). (`member-auth`)
- `src/modules/member-auth/email.service.ts` — Sends password-reset emails via Resend/SMTP (or logs in mock mode). (`member-auth`)

### `src/modules/members/`
- `src/modules/members/members.module.ts` — Registers `MembersController` and `MembersService`. (`members`)
- `src/modules/members/members.controller.ts` — Handles member signup across 5 legacy/current `POST` route aliases. (`members`)
- `src/modules/members/members.schema.ts` — Validates name, email, phone, password, and optional referral code. (`members`)
- `src/modules/members/members.service.ts` — Creates new customer in `user_masters`, hashes password, issues JWT + refresh cookie. (`members`)
- `src/modules/members/members.types.ts` — TypeScript DTO and response types for member registration. (`members`)

### `src/modules/nest-areas/`
- `src/modules/nest-areas/nest-areas.module.ts` — Registers `NestAreasController` and `NestAreasService`. (`nest-areas`)
- `src/modules/nest-areas/nest-areas.controller.ts` — Admin-only `POST /nest-areas`, `GET /nest-areas`, `GET /nest-areas/:areaName`. (`nest-areas`)
- `src/modules/nest-areas/nest-areas.schema.ts` — Validates Nest area details and duration pricing tiers. (`nest-areas`)
- `src/modules/nest-areas/nest-areas.service.ts` — Creates/lists Nest areas and durations in transactions with in-memory caching. (`nest-areas`)
- `src/modules/nest-areas/nest-areas.types.ts` — TypeScript DTOs and serialized response shapes for Nest areas. (`nest-areas`)

### `src/modules/nest-experts/`
- `src/modules/nest-experts/nest-experts.module.ts` — Registers `NestExpertsController` and `NestExpertsService`. (`nest-experts`)
- `src/modules/nest-experts/nest-experts.controller.ts` — Admin-only `POST /api/haatza_nest_experts` route (throttled to 10 req/min). (`nest-experts`)
- `src/modules/nest-experts/nest-experts.schema.ts` — Validates `userId` and `isNestExpert`. (`nest-experts`)
- `src/modules/nest-experts/nest-experts.service.ts` — Updates `isNestExpert` flag on a user in `user_masters`. (`nest-experts`)
- `src/modules/nest-experts/nest-experts.types.ts` — TypeScript DTO and response types for Nest experts. (`nest-experts`)

### `src/modules/products/`
- `src/modules/products/products.module.ts` — Registers `ProductsController` and `ProductsService`. (`products`)
- `src/modules/products/products.controller.ts` — Public `GET` and admin `POST/PUT/PATCH/DELETE` product endpoints. (`products`)
- `src/modules/products/products.schema.ts` — Validates the 59-field product payload, filters, and category query params. (`products`)
- `src/modules/products/products.service.ts` — Runs product CRUD, search, pagination, and category product queries in `products`. (`products`)
- `src/modules/products/products.types.ts` — TypeScript DTO and response interfaces for products. (`products`)

### `src/modules/sellers/`
- `src/modules/sellers/sellers.module.ts` — Registers `SellersController` and `SellersService`. (`sellers`)
- `src/modules/sellers/sellers.controller.ts` — Admin-only `POST /api/haatza_seller` onboarding route. (`sellers`)
- `src/modules/sellers/sellers.schema.ts` — Validates seller address, lat/long, bank IFSC/account, PAN, and GSTIN. (`sellers`)
- `src/modules/sellers/sellers.service.ts` — Onboards or upgrades a user as seller and masks bank account in response. (`sellers`)
- `src/modules/sellers/sellers.types.ts` — TypeScript DTO and response types for sellers. (`sellers`)

---

## 4. Every File in the Project Root

| File | What it does | Needed for Render? |
|---|---|---|
| `package.json` | Lists dependencies and `build` / `start` / `prisma` scripts | **Yes** |
| `package-lock.json` | Locks exact package versions for clean installs | **Yes** |
| `tsconfig.json` | Main TypeScript compiler settings (`src/` -> `dist/`) | **Yes** |
| `tsconfig.build.json` | Build-only TypeScript config (excludes tests) | **Yes** |
| `nest-cli.json` | Tells Nest CLI where source code lives (`src/`) | **Yes** |
| `prisma7.config.ts` | Configures Prisma 7 schema path, migrations, and Neon URL | **Yes** |
| `.node-version` | Pins Node.js version (`26.13.0`) for cloud platforms | **Yes** |
| `eslint.config.mjs` | ESLint 9 rules for `npm run lint` | Dev/CI only (not runtime) |
| `Dockerfile` | Outdated multi-stage Docker recipe (currently gitignored) | Only if using Docker deploy |
| `.dockerignore` | Excludes files from Docker builds (currently gitignored) | Only if using Docker deploy |
| `.gitignore` | Lists files Git should never commit | Git only (not Render) |
| `.env` | Your local secret keys and database URL | **No** (Render uses dashboard env vars) |
| `.env.example` | Sample template of required env variables | **No** |
| `tsconfig.tsbuildinfo` | Auto-created TypeScript incremental build cache | **No** (auto-created) |
| `tsconfig.build.tsbuildinfo` | Auto-created TypeScript incremental build cache | **No** (auto-created) |
| `AGENTS.md` | Instructions for AI coding agents working in this repo | **No** |
| `skills-lock.json` | Lockfile for installed Prisma AI skills | **No** |
| `README.md` | Project overview (still mentions Next.js 16 — outdated) | **No** |
| `EXCEL_DOCUMENTATION_README.md` | Notes about the Excel documentation files | **No** |
| `HAATZA_DASHBOARD_API_COMPLETE_DOCUMENTATION.md` | Large (108 KB) Dashboard API reference doc | **No** |
| `Haatza_Backend_Complete_Documentation.html` | Large (430 KB) HTML API doc export | **No** |
| `Haatza_Backend_Complete_Documentation.xlsx` | Excel spreadsheet of all backend APIs | **No** |
| `Haatza_Backend_Reference.xlsx` | Reference Excel workbook | **No** |
| `Employee_API_Documentation.xlsx` | Excel doc for the employee route | **No** |
| `Haatza_Employee_Route_Single_Row.xlsx` | Single-row Excel doc for the employee route | **No** |
| `haatza_user_masters_postman_collection.json` | Postman import file to test user/role APIs | **No** |

---

## 5. Files Inside `prisma/` and `scripts/`

### `prisma/`
- `prisma/schema.prisma` — Defines the Prisma models (`Category`, `Product`, `UserMaster`, `PasswordResetToken`, `RefreshToken`, `Dashboard`, `OtpStorage`, `AreaMaster`, `NestDuration`). (**Permanent**)
- `prisma/migrations/migration_lock.toml` — Records PostgreSQL as the migration provider. (**Permanent**)
- `prisma/migrations/20261110045801_create_category/migration.sql` — Creates `Category` table. (**Permanent history**)
- `prisma/migrations/20261110050757_create_product/migration.sql` — Creates `products` table. (**Permanent history**)
- `prisma/migrations/20261110112253_create_user_masters/migration.sql` — Creates `user_masters` table. (**Permanent history**)
- `prisma/migrations/20261113100500_add_audit_fields_and_refresh_tokens/migration.sql` — Adds audit columns and `refresh_tokens` table. (**Permanent history**)
- `prisma/migrations/20261113113000_add_product_details_fields/migration.sql` — Adds extra columns to `products`. (**Permanent history**)
- `prisma/migrations/20261113123500_create_dashboard/migration.sql` — Creates `dashboard` table. (**Permanent history**)
- `prisma/migrations/20261113164000_add_audit_fields_to_refresh_tokens/migration.sql` — Adds `created_by`/`updated_by` to `refresh_tokens`. (**Permanent history**)
- `prisma/migrations/20261113171000_create_otp_storage/migration.sql` — Creates `otp_storage` table. (**Permanent history**)
- `prisma/migrations/20261114140000_widen_otp_code_for_encryption/migration.sql` — Widens `otp_code` column for encrypted values. (**Permanent history**)
- `prisma/migrations/20261114150000_create_password_reset_tokens/migration.sql` — Creates `password_reset_tokens` table. (**Permanent history**)
- `prisma/migrations/20261116121500_update_dashboard_widget_schema/migration.sql` — Updates `dashboard` widget columns. (**Permanent history**)
- `prisma/migrations/20261119153000_standardize_dashboard_widgets/migration.sql` — Standardizes `dashboard` widget columns and indexes. (**Permanent history**)

### `scripts/`
- `scripts/backup-dashboard-items.js` — Connects to DB and dumps `dashboard` items to a JSON backup. (**One-time / manual tool**)
- `scripts/restore-dashboard-items.js` — Restores `dashboard` items from a JSON backup file. (**One-time / manual tool**)
- `scripts/step3_backup_169.js` — Old backup script for the original 169 Haatza dashboard rows. (**One-time script**)
- `scripts/data/mock-dashboard-data.js` — Mock items used by `update-dashboard-items.js`. (**One-time helper data**)
- `scripts/update-dashboard-items.js` — Overwrites `dashboard.items` from `mock-dashboard-data.js`. (**One-time script**)
- `scripts/generate-haatza-items-data.js` — Reads `scratch/new_169_items_unified.json` to generate TS item data. (**One-time script**)
- `scripts/seed-dashboard-169.ts` — Old seed script importing `generate169DashboardRows` (function no longer exists). (**Broken / one-time script**)
- `scripts/regenerate-api-docs.js` — Old script using `generate169DashboardRows` to regenerate docs. (**Broken / one-time script**)
- `scripts/run-dashboard-tests.js` — Old standalone script testing dashboard service against `dist/`. (**One-time test script**)
- `scripts/verify-dashboard-items-shapes.js` — Checks JSON shapes of the 169 Haatza items. (**One-time test script**)
- `scripts/verify-all-13-tests.ts` — TypeScript dashboard verification script (duplicate of `.js` below). (**One-time test script**)
- `scripts/verify-all-13-tests.js` — Compiled JS copy of `verify-all-13-tests.ts`. (**One-time test script**)

---

## 6. Simple Dictionary of Backend Words

- **Controller:** The door that receives an HTTP URL and picks which service method to run. *Example:* `CategoryHeaderController` receives `GET /api/v1/category-header`.
- **Service:** The brain that runs business logic and talks to the database. *Example:* `CategoryHeaderService` finds the nearest darkhouse and computes delivery time.
- **Schema:** A list of rules (built with Zod) that checks if incoming inputs are valid. *Example:* `categoryHeaderQuerySchema` checks that `latitude` is between `-90` and `90`.
- **Module:** A folder/box that groups a feature's controller and service together. *Example:* `DashboardModule` connects `DashboardController`, `DashboardService`, and `DashboardCacheService`.
- **DTO (Data Transfer Object):** A TypeScript type describing the shape of data sent into or out of an API. *Example:* `CreateDashboardDto` in `dashboard.types.ts`.
- **Prisma:** The tool that lets TypeScript talk to PostgreSQL safely. *Example:* `PrismaService` runs `this.prisma.dashboard.findMany(...)` and `this.prisma.$queryRaw(...)`.
- **Migration:** A saved SQL file that tracks a change to your database tables. *Example:* `prisma/migrations/20261113123500_create_dashboard/migration.sql`.
- **Guard:** A security check that runs *before* a controller method. *Example:* `AdminAuthGuard` checks the `x-admin-key` header on `POST /api/products`.
- **Filter:** A safety net that catches crashes/errors and formats the error JSON. *Example:* `HttpExceptionFilter` turns Nest errors into `{ success: false, message, errors }`.
- **Pipe:** A helper that transforms or validates request inputs before the controller runs. *Example:* `ZodValidationPipe` checks request bodies on `POST /api/haatza_seller`.
- **Cache:** Fast temporary memory that saves recent answers so the DB is hit less. *Example:* `DashboardCacheService` saves widget lists in RAM for 5 minutes.

---

## 7. What Each API Does

| HTTP Method | Route | Controller File | What it does |
|---|---|---|---|
| `GET` | `/health`, `/api/health` | `src/modules/health/health.controller.ts` | Checks if the server is running |
| `GET` | `/api/v1/category-header` | `src/category-header/category-header.controller.ts` | Returns app-bar categories, nearest darkhouse, ETA, surge fee, and user address |
| `GET` | `/api/dashboard`, `/dashboard` | `src/modules/dashboard/dashboard.controller.ts` | Returns home-screen widgets for Haatza or Lite (or raw rows if `raw=true` + admin key) |
| `GET` | `/api/dashboard/customer`, `/dashboard/customer` | `src/modules/dashboard/dashboard.controller.ts` | Explicit public endpoint for customer dashboard widgets |
| `POST` | `/api/dashboard/cache/clear`, `/dashboard/cache/clear` | `src/modules/dashboard/dashboard.controller.ts` | Admin: clears dashboard memory cache |
| `POST` | `/api/dashboard/seed`, `/dashboard/seed` | `src/modules/dashboard/dashboard.controller.ts` | Admin: inserts default dashboard seed rows |
| `POST` | `/api/dashboard`, `/dashboard` | `src/modules/dashboard/dashboard.controller.ts` | Admin: creates one dashboard widget |
| `GET` | `/api/dashboard/:id`, `/dashboard/:id` | `src/modules/dashboard/dashboard.controller.ts` | Admin: fetches one widget by `widget_id` |
| `PUT` | `/api/dashboard/:id`, `/dashboard/:id` | `src/modules/dashboard/dashboard.controller.ts` | Admin: replaces one widget by `widget_id` |
| `PATCH` | `/api/dashboard/:id`, `/dashboard/:id` | `src/modules/dashboard/dashboard.controller.ts` | Admin: updates part of one widget by `widget_id` |
| `DELETE` | `/api/dashboard/:id`, `/dashboard/:id` | `src/modules/dashboard/dashboard.controller.ts` | Admin: deletes one widget by `widget_id` |
| `POST` | `/api/haatza_members` (+ 4 legacy `/register_Haatza_Members` aliases) | `src/modules/members/members.controller.ts` | Registers a new Haatza customer and issues login tokens |
| `GET` | `/api/login_Haatza_Members/check_user` (+ without `/api`) | `src/modules/member-auth/member-auth.controller.ts` | Checks if a phone number or email is already registered |
| `POST` | `/api/login_Haatza_Members/login_email` (+ without `/api`) | `src/modules/member-auth/member-auth.controller.ts` | Logs in a customer using email and password |
| `POST` | `/api/login_Haatza_Members/login_phonenumber` (+ without `/api`) | `src/modules/member-auth/member-auth.controller.ts` | Checks phone number before starting OTP login |
| `POST` | `/api/login_Haatza_Members/generate_otp` (+ without `/api`) | `src/modules/member-auth/member-auth.controller.ts` | Creates and sends a 6-digit OTP via SMS |
| `POST` | `/api/login_Haatza_Members/verify_otp` (+ without `/api`) | `src/modules/member-auth/member-auth.controller.ts` | Verifies OTP and logs the customer in |
| `POST` | `/api/login_Haatza_Members/resend_otp` (+ without `/api`) | `src/modules/member-auth/member-auth.controller.ts` | Resends an OTP after the 30-second cooldown |
| `POST` | `/api/login_Haatza_Members/forgot_password` (+ without `/api`) | `src/modules/member-auth/member-auth.controller.ts` | Sends a password-reset link to the user's email |
| `POST` | `/api/login_Haatza_Members/reset_password` (+ without `/api`) | `src/modules/member-auth/member-auth.controller.ts` | Sets a new password using the email reset token |
| `POST` | `/api/auth/refresh` | `src/modules/auth/auth.controller.ts` | Issues a fresh access token using the refresh token |
| `POST` | `/api/auth/revoke`, `/api/auth/logout` | `src/modules/auth/auth.controller.ts` | Revokes the refresh token and clears the auth cookie |
| `POST` | `/api/haatza_seller` | `src/modules/sellers/sellers.controller.ts` | Admin: onboards a seller with bank, PAN, and GSTIN checks |
| `POST` | `/api/haatza_employee` | `src/modules/employees/employees.controller.ts` | Admin: marks an existing user as a Haatza employee |
| `POST` | `/api/haatza_nest_experts` | `src/modules/nest-experts/nest-experts.controller.ts` | Admin: marks an existing user as a Nest expert |
| `GET` | `/api/products`, `/products` | `src/modules/products/products.controller.ts` | Lists products with search, filters, and pagination |
| `GET` | `/api/products/category`, `/products/category` | `src/modules/products/products.controller.ts` | Lists sponsored product cards for one category |
| `GET` | `/api/products/:id`, `/products/:id` | `src/modules/products/products.controller.ts` | Fetches one product by ID or UUID |
| `POST` | `/api/products`, `/products` | `src/modules/products/products.controller.ts` | Admin: creates a new product |
| `PUT` | `/api/products/:id`, `/products/:id` | `src/modules/products/products.controller.ts` | Admin: updates all fields of a product |
| `PATCH` | `/api/products/:id`, `/products/:id` | `src/modules/products/products.controller.ts` | Admin: partially updates a product |
| `DELETE` | `/api/products/:id`, `/products/:id` | `src/modules/products/products.controller.ts` | Admin: deletes a product |
| `POST` | `/nest-areas` | `src/modules/nest-areas/nest-areas.controller.ts` | Admin: creates a Nest service area and duration prices |
| `GET` | `/nest-areas` | `src/modules/nest-areas/nest-areas.controller.ts` | Admin: lists Nest service areas with pagination |
| `GET` | `/nest-areas/:areaName` | `src/modules/nest-areas/nest-areas.controller.ts` | Admin: gets one Nest area and its duration prices |
