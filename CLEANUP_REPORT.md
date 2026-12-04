# Haatza Backend — Cleanup & Organization Report

This report checks every file and folder in `haatza_backend`. Nothing has been deleted or moved yet.

---

## Group A — Needed. Do Not Touch.

| Item | Proof that it is needed |
|---|---|
| `src/main.ts` | Entry point in `package.json` (`start` runs `node dist/main.js`, built from `src/main.ts`). |
| `src/app.module.ts` | Imported by `src/main.ts`; loads all 11 feature modules and `PrismaModule`. |
| `src/category-header/*` (4 files) | Imported by `src/app.module.ts` (`CategoryHeaderModule`). Powers `GET /api/v1/category-header`. |
| `src/modules/auth/*`, `members/*`, `member-auth/*`, `employees/*`, `sellers/*`, `nest-experts/*`, `nest-areas/*`, `products/*`, `health/*`, `dashboard/*` (core runtime files) | All 10 feature modules are imported in `src/app.module.ts`. |
| `src/common/filters/http-exception.filter.ts` | Used globally in `src/main.ts` (`app.useGlobalFilters(new HttpExceptionFilter())`). |
| `src/common/guards/admin-auth.guard.ts` | Imported by `employees`, `nest-areas`, `nest-experts`, `products`, `sellers`, `dashboard` controllers. |
| `src/common/pipes/zod-validation.pipe.ts` | Imported by `employees`, `members`, `member-auth`, `nest-areas`, `nest-experts`, `products`, `sellers`, `dashboard` controllers. |
| `src/common/utils/api-error.util.ts` | Imported by `src/common/filters/http-exception.filter.ts`. |
| `src/common/utils/api-response.util.ts` | Imported by `src/common/pipes/zod-validation.pipe.ts`. |
| `src/common/utils/cookie.util.ts` | Imported by `auth.controller.ts`, `member-auth.service.ts`, `members.service.ts`. |
| `src/common/utils/null-sanitizer.util.ts` | Imported by `dashboard.service.ts` and `products.service.ts`. |
| `src/common/utils/password.util.ts` | Imported by `members.service.ts`, `member-auth.service.ts`, `sellers.service.ts`. |
| `src/common/validations/*.ts` (all 5 files) | Imported by `employees`, `members`, `member-auth`, `nest-experts`, `products`, `sellers` schemas. |
| `src/database/prisma.module.ts`, `prisma.service.ts`, `user-master.repository.ts` | Imported by `src/app.module.ts` and `employees`, `members`, `member-auth`, `nest-experts`, `sellers`, `auth`, `dashboard`, `products`, `nest-areas`, `category-header`. |
| `prisma/schema.prisma`, `prisma/migrations/*`, `prisma7.config.ts` | Used by `package.json` (`prisma generate --config prisma7.config.ts`, `prisma migrate deploy --config prisma7.config.ts`) and Render builds. |
| `package.json`, `package-lock.json` | Defines all dependencies and Render build/start scripts. |
| `tsconfig.json`, `tsconfig.build.json`, `nest-cli.json` | Used by `nest build` during `npm run build`. |
| `.node-version`, `eslint.config.mjs`, `.gitignore` | `.node-version` pins Node `26.13.0` for Render; `eslint.config.mjs` runs `npm run lint`; `.gitignore` protects secrets and generated files. |
| `.env` | Required locally at runtime by `dotenv/config` for `DATABASE_URL` and secrets (not committed to Git). |

---

## Group B — Auto-Created (Can Always Be Rebuilt)

| Folder / File | What creates it | Is it in `.gitignore`? |
|---|---|---|
| `node_modules/` | `npm install` / `npm ci` | **Yes** (`/node_modules`) |
| `dist/` | `npm run build` / `nest build` | **Yes** (`/dist`) |
| `src/generated/prisma/` | `npm run prisma:generate` / `npm run build` | **Yes** (`/src/generated/prisma`) |
| `tsconfig.tsbuildinfo`, `tsconfig.build.tsbuildinfo` | TypeScript incremental build | **Yes** (`*.tsbuildinfo`) |

---

## Group C — Looks Unused or One-Time

### Safe to Remove (One File Per Item)

| # | File | Proof | Status |
|---:|---|---|---|
| 1 | `src/modules/dashboard/dashboard-resolver.service.ts` | No file in `src/` imports it; not listed in `dashboard.module.ts`; marked `@deprecated Legacy resolver`. | **SAFE TO REMOVE** |
| 2 | `src/modules/dashboard/territory.util.ts` | No file in `src/` or `scripts/` imports `territory.util` or `resolveTerritory`. | **SAFE TO REMOVE** |
| 3 | `src/common/utils/sanitizer.util.ts` | No file in `src/` imports `sanitizer.util`, `sanitizeUserResponse`, or `maskAccountNumber` (`sellers.service.ts` defines its own private `maskAccountNumber`). | **SAFE TO REMOVE** |
| 4 | `scripts/verify-all-13-tests.js` | Duplicate `.js` copy of `verify-all-13-tests.ts`; not in `package.json` or `Dockerfile`. | **SAFE TO REMOVE** |
| 5 | `scripts/verify-all-13-tests.ts` | Old one-time manual test runner; not in `package.json` or `Dockerfile`. | **SAFE TO REMOVE** |
| 6 | `scripts/seed-dashboard-169.ts` | Imports `generate169DashboardRows` from `dashboard-seed.util`, which no longer exists (renamed to `generate628DashboardRows`). Not in `package.json` or `Dockerfile`. | **SAFE TO REMOVE** |
| 7 | `scripts/regenerate-api-docs.js` | Imports removed `generate169DashboardRows` from `dashboard-seed.util`. Not in `package.json` or `Dockerfile`. | **SAFE TO REMOVE** |
| 8 | `scripts/generate-haatza-items-data.js` | Old one-time generator reading `scratch/new_169_items_unified.json`; not in `package.json` or `Dockerfile`. | **SAFE TO REMOVE** |
| 9 | `scripts/step3_backup_169.js` | Old one-time 169-row dashboard backup script; not in `package.json`, `src/`, or `Dockerfile`. | **SAFE TO REMOVE** |
| 10 | `scripts/update-dashboard-items.js` | Old one-time script overwriting `dashboard.items` from `mock-dashboard-data.js`; not in `package.json`, `src/`, or `Dockerfile`. | **SAFE TO REMOVE** |
| 11 | `scripts/data/mock-dashboard-data.js` | Old 169-row mock data importing `scratch/build_all_169_mapping.js`; not in `package.json`, `src/`, or `Dockerfile`. | **SAFE TO REMOVE** |
| 12 | `scripts/verify-dashboard-items-shapes.js` | Old manual dashboard shape check script; not in `package.json` or `Dockerfile`. | **SAFE TO REMOVE** |
| 13 | `scripts/run-dashboard-tests.js` | Old manual dashboard test runner; not in `package.json` or `Dockerfile`. | **SAFE TO REMOVE** |
| 14 | `backups/products_backup_20261113.json` | Old local JSON export (`0` rows) from Nov 2026; ignored in `.gitignore`; not imported anywhere. | **SAFE TO REMOVE** |

> **Local temp folder:** `scratch/` (799 files, ~25.7 MB, ignored in `.gitignore` and `.dockerignore`) is also not imported by `src/`, `package.json`, or `Dockerfile`. See `SCRATCH_REPORT.md` for its file-by-file breakdown (`KEEP`, `MAYBE`, `JUNK`).

### Not Sure (Review Before Deleting or Moving)

| Item | Proof | Status |
|---|---|---|
| `scripts/backup-dashboard-items.js` | Manual DB backup helper; not used by `src/`, `package.json`, or `Dockerfile`. | **NOT SURE** (keep if you want manual JSON backups) |
| `scripts/restore-dashboard-items.js` | Manual DB restore helper reading `scratch/`; not used by `src/`, `package.json`, or `Dockerfile`. | **NOT SURE** (keep if you want manual JSON restores) |
| `Employee_API_Documentation.xlsx` | Not imported by code, `package.json`, or `Dockerfile`. Clutters root. | **NOT SURE** (move to `docs/exports/` instead of deleting) |
| `Haatza_Employee_Route_Single_Row.xlsx` | Not imported by code, `package.json`, or `Dockerfile`. Clutters root. | **NOT SURE** (move to `docs/exports/` instead of deleting) |
| `Haatza_Backend_Reference.xlsx` | Not imported by code, `package.json`, or `Dockerfile`. Clutters root. | **NOT SURE** (move to `docs/exports/` instead of deleting) |
| `Haatza_Backend_Complete_Documentation.xlsx` | Not imported by code, `package.json`, or `Dockerfile`. Clutters root. | **NOT SURE** (move to `docs/exports/` instead of deleting) |
| `Haatza_Backend_Complete_Documentation.html` | Not imported by code, `package.json`, or `Dockerfile`. Clutters root (430.3 KB). | **NOT SURE** (move to `docs/exports/` instead of deleting) |
| `EXCEL_DOCUMENTATION_README.md` | Notes for the Excel files; not used by code or Render. | **NOT SURE** (move to `docs/` instead of deleting) |
| `HAATZA_DASHBOARD_API_COMPLETE_DOCUMENTATION.md` | Root copy (108 KB) overlaps with `docs/DASHBOARD_API_COMPLETE_DOCUMENTATION.md`; not used by code or Render. | **NOT SURE** (move to `docs/` or compare with `docs/DASHBOARD_API_COMPLETE_DOCUMENTATION.md` first) |

---

## Group D — Needs a Decision From You

| Item | Simple explanation & risk |
|---|---|
| Hardcoded fallback keys in `src/modules/auth/auth.service.ts` (line 25) and `src/modules/member-auth/member-auth.service.ts` (line 90) | If `JWT_SECRET` is missing in Render env vars, the app falls back to `'haatza_default_secure_jwt_secret_key_2026'` and `'haatza_secure_otp_default_encryption_key_2026'` committed in Git. **Risk:** Anyone reading the repo could forge tokens if `JWT_SECRET` is ever unset in production. |
| `Dockerfile` & `.dockerignore` | Both are currently in `.gitignore`! Also `Dockerfile` is broken/outdated: it runs `COPY modules ./modules` (old Next.js folders that do not exist), `npx prisma generate` without `--config prisma7.config.ts`, and `CMD ["node", "dist/src/main.js"]` instead of `dist/main.js`. **Decision:** Fix and un-ignore them if deploying via Docker, or delete them if using standard Render Node builds (`package.json`). |
| `.env.example` is blocked by `.gitignore` | Line 29 of `.gitignore` has `.env*`, which ignores `.env.example` too (confirmed with `git status --ignored`). **Decision:** Add `!.env.example` to `.gitignore` so teammates know which env vars are needed without sharing real secrets. |
| `src/modules/dashboard/data/*.data.ts` & `dashboard-seed.util.ts` | Used ONLY by `POST /api/dashboard/seed`. They add ~140 KB of static data. **Decision:** Keep if you still use `/api/dashboard/seed`, or remove if seeding is finished forever. |
| `README.md` | Still says the project uses **Next.js 16** and `app/api/...` folders. **Decision:** Update it to describe NestJS 12 (or point to `FOLDER_GUIDE.md`). |
| `docs/*.md` (13 files) & `haatza_user_masters_postman_collection.json` | Good reference docs, though some dashboard docs overlap (`HAATZA_DASHBOARD_API.md`, `DASHBOARD_API_COMPLETE_DOCUMENTATION.md`, `DASHBOARD_API_LOGIC_GUIDE.md`, `DASHBOARD_API_SIMPLE_GUIDE.md`). **Decision:** Decide which ones to keep vs archive. |
| `.agents/`, `.claude/`, `.windsurf/`, `skills-lock.json`, `AGENTS.md` | Used by AI coding tools (`AGENTS.md` is tracked; the folders and `skills-lock.json` are gitignored). **Decision:** Keep if you use AI assistants in this workspace. |

---

## Security & Repo Size Check

1. **Is `.env` in `.gitignore`?**
   - **Yes.** `.gitignore` line 29 has `.env*`, and `git ls-files` confirms `.env` is **not** committed to Git.
2. **Is anything secret committed?**
   - **No real database URL, Neon password, Gmail password, Resend key, or Fast2SMS key** was found in tracked files (`haatza_user_masters_postman_collection.json` uses placeholders like `{{adminApiKey}}`).
   - **One security warning:** `auth.service.ts` (line 25) and `member-auth.service.ts` (line 90) contain hardcoded fallback secret strings (`'haatza_default_secure_jwt_secret_key_2026'` and `'haatza_secure_otp_default_encryption_key_2026'`). Always ensure `JWT_SECRET` is set in Render's Environment Variables, and consider removing those fallback defaults later.
3. **Are any big files in the repo?**
   - **Largest Git-tracked files:**
     - `Haatza_Backend_Complete_Documentation.html` — **430.3 KB**
     - `package-lock.json` — **190.4 KB** (normal npm lockfile)
     - `HAATZA_DASHBOARD_API_COMPLETE_DOCUMENTATION.md` — **108.0 KB**
     - `Haatza_Backend_Complete_Documentation.xlsx` — **89.1 KB**
     - `src/modules/dashboard/data/haatza-dashboard-items.data.ts` — **85.6 KB**
     - `docs/DASHBOARD_API_LOGIC_GUIDE.md` — **71.8 KB**
     - `scripts/run-dashboard-tests.js` — **68.7 KB**
     - `docs/HAATZA_DASHBOARD_API.md` — **67.2 KB**
   - **Largest untracked local folder:** `scratch/` has **799 files (~25.7 MB)** on disk (gitignored, not in Git or Render).

---

## Proposed Clean Structure (Plan Only — Do Not Apply Yet)

### Target Folder Tree
```text
haatza_backend/
├── src/
│   ├── category-header/
│   ├── common/
│   │   ├── filters/
│   │   ├── guards/
│   │   ├── pipes/
│   │   ├── utils/
│   │   └── validations/
│   ├── database/
│   ├── generated/prisma/      (auto-created, gitignored)
│   ├── modules/
│   │   ├── auth/
│   │   ├── dashboard/
│   │   ├── employees/
│   │   ├── health/
│   │   ├── member-auth/
│   │   ├── members/
│   │   ├── nest-areas/
│   │   ├── nest-experts/
│   │   ├── products/
│   │   └── sellers/
│   ├── app.module.ts
│   └── main.ts
├── prisma/
│   ├── migrations/
│   └── schema.prisma
├── docs/
│   ├── exports/               (Excel + HTML doc files)
│   ├── postman/               (Postman collection)
│   └── *.md                   (all markdown docs)
├── scripts/
│   ├── backup-dashboard-items.js
│   ├── restore-dashboard-items.js
│   └── one-time/              (if you keep old scripts instead of deleting)
├── .env                       (local only, gitignored)
├── .env.example
├── .gitignore
├── .node-version
├── AGENTS.md
├── CLEANUP_REPORT.md
├── eslint.config.mjs
├── FOLDER_GUIDE.md
├── nest-cli.json
├── package.json
├── package-lock.json
├── prisma7.config.ts
├── README.md
├── tsconfig.build.json
└── tsconfig.json
```

### List of Moves & What Could Break

| Move | What breaks if moved | How to fix it |
|---|---|---|
| Move root `.xlsx` files and `Haatza_Backend_Complete_Documentation.html` into `docs/exports/`, and move `EXCEL_DOCUMENTATION_README.md` and `HAATZA_DASHBOARD_API_COMPLETE_DOCUMENTATION.md` into `docs/` | **Nothing in code or Render breaks.** Only check `.dockerignore` if you fix Docker later. | Update `.dockerignore` line `Haatza_Backend_Complete_Documentation.*` if needed (already covered by `docs` in `.dockerignore`). |
| Move `haatza_user_masters_postman_collection.json` into `docs/postman/` | **Nothing in code or Render breaks.** Only the mention in `README.md`. | Update the path note in `README.md`. |
| Move one-time scripts (`scripts/*.js`, `scripts/*.ts`) into `scripts/one-time/` (or delete them) | Relative imports inside moved scripts (`../dist/...`, `../src/...`, `./data/mock-dashboard-data`) will be 1 folder too shallow. | Either delete the dead one-time scripts (recommended), or change `../dist/` to `../../dist/` and `../src/` to `../../src/` inside any script you move. |
| Remove `dashboard-resolver.service.ts`, `territory.util.ts`, `sanitizer.util.ts` | **Nothing breaks** (zero files import them). | Verify with `npm run build` and `npm run lint`. |
| Delete `scratch/` and `backups/` | **Nothing breaks in the app** (`src/` and `package.json` never read them). Only `scripts/generate-haatza-items-data.js` reads `scratch/new_169_items_unified.json`. | **Rule:** Make a zip backup outside the project first (these folders are gitignored and cannot be restored from Git), then delete `scratch/` and `backups/`. |

### Step-by-Step Safe Cleanup Plan

1. **Step 1 — Back up and delete local `scratch/` and `backups/` (zero Git impact):** **Rule:** Before deleting `scratch/` and `backups/`, make a `.zip` copy of both folders *outside* the project (for example on your Desktop or another drive), because these folders are in `.gitignore` and cannot be restored from Git. Once zipped safely, delete `scratch/` and `backups/`, then run `npm run build` and `npm run lint`.
2. **Step 2 — Clean up root docs:** Move the 4 `.xlsx` files and `Haatza_Backend_Complete_Documentation.html` into `docs/exports/`, move `haatza_user_masters_postman_collection.json` into `docs/postman/`, and move `EXCEL_DOCUMENTATION_README.md` and `HAATZA_DASHBOARD_API_COMPLETE_DOCUMENTATION.md` into `docs/`. Run `npm run build` and `npm run lint`.
3. **Step 3 — Remove dead code in `src/`:** Delete the 3 unused files (`dashboard-resolver.service.ts`, `territory.util.ts`, `sanitizer.util.ts`). Run `npm run build` and `npm run lint`.
4. **Step 4 — Clean `scripts/`:** Remove broken/duplicate one-time scripts (`verify-all-13-tests.js`, `verify-all-13-tests.ts`, `seed-dashboard-169.ts`, `regenerate-api-docs.js`, `generate-haatza-items-data.js`, `step3_backup_169.js`, `update-dashboard-items.js`, `scripts/data/mock-dashboard-data.js`, `run-dashboard-tests.js`, `verify-dashboard-items-shapes.js`). Keep only `backup-dashboard-items.js` and `restore-dashboard-items.js` if you want them. Run `npm run build` and `npm run lint`.
5. **Step 5 — Fix config & docs:** Decide on `Dockerfile` (fix or remove), allow `!.env.example` in `.gitignore`, update `README.md` for NestJS 12, and check `JWT_SECRET` in Render. Run `npm run build` and `npm run lint`.

> **Render Safety Rule:** Never break `package.json` (`build`, `prisma:generate`, `prisma:migrate`, `start`), `tsconfig*.json`, `nest-cli.json`, `prisma7.config.ts`, `.node-version`, or the `prisma/` folder. Render depends on all of these to build and start your server.
