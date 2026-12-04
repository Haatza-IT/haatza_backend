# Scratch & Backups Report

This report checks all **800 files** inside `scratch/` (799 files) and `backups/` (1 file).
Nothing was changed, moved, or deleted.

---

## 1. Does Any Important File Read From `scratch/` or `backups/`?

- **`src/` (your live NestJS app):** **No.** Zero code files read from `scratch/` or `backups/`. *(Only 3 product titles/image URLs in `dashboard/data/*.data.ts` happen to contain the English word "scratch".)*
- **`package.json`:** **No.** None of the npm scripts use `scratch/` or `backups/`.
- **`Dockerfile`:** **No.** `scratch` is excluded in `.dockerignore` and never copied into the image.
- **`scripts/` (old helper scripts):** **Yes — 6 files in `scripts/` use `scratch/`**, and **0 use `backups/`**:
  - `scripts/backup-dashboard-items.js` writes `scratch/backup_dashboard_items_*.json` and `scratch/rollback_dashboard_items_*.sql`.
  - `scripts/restore-dashboard-items.js` reads backup JSON files from `scratch/`.
  - `scripts/generate-haatza-items-data.js` reads and writes `scratch/new_169_items_unified.json`.
  - `scripts/run-dashboard-tests.js` writes `scratch/test_suite_results.json`, `scratch/table_test_suite_results.md`, and `scratch/table_step2_tests.md`.
  - `scripts/step3_backup_169.js` writes `scratch/backup_dashboard_snapshot_*.json` and `scratch/rollback_dashboard_snapshot_*.sql`.
  - `scripts/data/mock-dashboard-data.js` imports `scratch/build_all_169_mapping.js` via `require('../../scratch/build_all_169_mapping')`.

*(Note: No `darkhouse_master` export or backup file exists in `scratch/` or `backups/`.)*

---

## 2. KEEP — Real Data & Backups (50 files, 15.26 MB)

These files hold real product, category, dashboard, or backup/rollback data.

### A. Product & Category Data (6 files)
| File(s) | What data it holds | Record count |
|---|---|---|
| `backups/products_backup_20261113.json` | Product table export (`columns` list + `rows`) | `64` column names, `0` rows |
| `scratch/table_1_2_all_60_products.json` | Distinct product catalog (`pid`, title, image, MRP, price, category) | `60` products |
| `scratch/part3_4_distinct_products.json` | Distinct products summary (`title`, `product_id`, `category_id`, `category_name`) | `60` products |
| `scratch/categories_investigation_results.json` | Haatza category inventory and `c101` category links | `18` categories + `81` `c101` refs |
| `scratch/category_uuid_v4_mapping.json` | Mapping of category shorthand codes to v4 UUIDs | `6` category mappings |
| `scratch/verified_cat201_items.json` | Verified Lite category `201` product items | `18` product items |

### B. Dashboard Data, Exports & Image Sets (7 files)
| File(s) | What data it holds | Record count |
|---|---|---|
| `scratch/planned_rows_628.csv` | Full CSV export of planned Haatza + Lite dashboard widgets | `628` rows |
| `scratch/new_169_items_unified.json` | Unified item arrays for widgets `w0001`–`w0169` (used by `scripts/generate-haatza-items-data.js`) | `169` widgets (`3`–`8` items each) |
| `scratch/all_dashboard_rows.json` | Full Haatza dashboard widget export | `169` rows |
| `scratch/live_176_rows_current.json` | Live dashboard rows dump (169 Haatza + 7 Lite) | `176` rows |
| `scratch/db_rows_items.json` | Export of `widget_id` and `items` JSONB column | `176` rows |
| `scratch/haatza_image_set.json` | List of Haatza image URLs used in widgets | `181` image URLs |
| `scratch/haatza-dashboard-items.data.ts.pre_step1` | Pre-edit backup of `src/modules/dashboard/data/haatza-dashboard-items.data.ts` | `2,072` lines (1 file) |

*(Total in group B above: 7 files, including `haatza-dashboard-items.data.ts.pre_step1`.)*

### C. Dashboard JSON Snapshots & Backups (22 files)
| File Group | What data it holds | Record count per file |
|---|---|---|
| 5 snapshots (`scratch/backup_dashboard_snapshot_20261125_100655_before_cluster.json` through `...155520_before_cat201_fill.json`) | Full 628-row dashboard snapshots (Haatza + Lite) | `628` rows each |
| 1 snapshot (`scratch/backup_dashboard_snapshot_20261125_095421_before_t4.json`) | Mid-migration dashboard snapshot | `459` rows |
| 2 snapshots (`scratch/backup_dashboard_snapshot_20261125_094704_before_t3.json`, `...095200_before_t3.json`) | Mid-migration dashboard snapshots | `198` rows each |
| 5 snapshots (`backup_dashboard_snapshot_20261124_203823.json`, `20261125_004500.json`, `20261125_040341.json`, `094518_before_t1.json`, `094623_before_t2.json`) | 176-row dashboard snapshots | `176` rows each |
| 2 files (`scratch/backup_dashboard_169_rows.json`, `scratch/backup_dashboard_pre_b1_safe_copy.json`) | 169 Haatza rows + 7 legacy Lite rows | `176` rows (`169` + `7`) each |
| 7 early backups (`backup_dashboard_snapshot_20261119115246.json`, `115425.json`, `dashboard_backup_2026-11-18*.json` (2), `dashboard_backup_before_uuid_and_seq_correction.json`, `dashboard_pre_migration_backup*.json` (2)) | Early 23-row dashboard backups | `23` rows each |

*(Note: 10 of those snapshots are older intermediate checkpoints from the same Nov 25 migration; you really only need to keep the newest 1–2 snapshots if you want to save space.)*

### D. SQL Backup, Migration & Rollback Scripts (15 files)
| File Group | What data it holds | SQL statement counts |
|---|---|---|
| 2 SQL backups (`backup_dashboard_complete_20261119115246.sql`, `...115425.sql`) | `ALTER` schema + `INSERT` dashboard backups | `43` `ALTER` (`0` / `23` `INSERT`) |
| 11 rollback SQLs (`rollback_dashboard_169_rows.sql`, `rollback_cat201_fill_*.sql`, 8 `rollback_dashboard_snapshot_*.sql`, `rollback_update_dashboard_uuid_and_seq.sql`) | `UPDATE` statements to restore `dashboard` rows | `7` to `170` `UPDATE` statements each |
| 1 `scratch/rollback_migration.sql` | Schema rollback (`ALTER` + `UPDATE`) | `19` `ALTER`, `2` `UPDATE` |
| 1 `scratch/migration_update_dashboard_uuid_and_seq.sql` | UUID & sequence update SQL | `48` `UPDATE` statements |

---

## 3. MAYBE — Not Sure / Review First (40 files, 6.35 MB)

| Group | Count | Why I put them in MAYBE |
|---|---|---|
| `scratch/build_all_169_mapping.js` | 1 | Old generator script, **but `scripts/data/mock-dashboard-data.js` still imports it**. Delete only if you also remove `scripts/data/mock-dashboard-data.js`. |
| Visual HTML previews (`scratch/preview_*.html`) | 10 | HTML pages generated to visually inspect product/banner images in a browser (up to 921 KB). Delete if you do not need visual previews anymore. |
| Evidence screenshots (`scratch/evidence_*.png`, `scratch/screenshot_home.png`) | 8 | Screenshots of API/UI checks (4.4 MB total). Safe to delete unless you want them as proof/history. |
| Saved prompt & final summary files (`final_report_*.md`, `master_task_*.md/.txt`, `full_user_*.txt`, `user_prompt_*.txt`, `user_request_*.txt`) | 9 | Saved copies of old task instructions and final reports. Delete if you do not need old notes. |
| API/DB inspection & photo reference JSONs (`final_photo_id_table.json`, `final_table_data.json`, `part1_2_all_banners.json`, `frontend_field_audit.json`, `dashboard_inspection.json`, `live_db_snapshot_pre_approval.json`, `backup_r4_metadata.json`, `captured_*_full.json` / `captured_raw.json`, `live_haatza_c1000.json`, `live_lite_c4000.json`) | 12 | Captured API responses and photo/banner lookup lists. Useful only if you want old reference outputs. |

---

## 4. JUNK — Temporary Scripts, Logs & Debug Files (710 files, 4.10 MB)

All of these were one-time helpers or temporary outputs created during past tasks. None are needed by the backend.

| Group | Count | Size | Why it is junk |
|---|---|---|---|
| Temporary JS/TS scripts (`test_*.js/.ts`, `check_*.js`, `generate_*.js`, `audit_*.js`, `execute_*.js`, `verify_*.js`, `inspect_*.js/.ts`, `find_*.js`, `read_*.js`, `master_*.js`, `run_*.js`, `search_*.js`, `step0_*`..`step7_*`, `analyze_*.js`, `scan_*.js`, `apply_*.js`, `compare_*.js`, `compute_*.js`, `create_*.js`, `debug_*.js`, `deep_*.js`, `explain_*.js`, `extract_*.js`, `monitor_*.js`, `poll_*.js`, `probe_*.js`, `regenerate_*.js`, `update_*.js`, plus 22 single-use `*.js` scripts) | 471 | 2.19 MB | One-time test, audit, migration-run, and polling scripts from completed tasks. Never imported by `src/` or `package.json`. |
| Temporary Markdown audit tables (`table_*.md`, `compact_final_table.md`, `final_photo_id_table.md`, `final_table_markdown.md`, `phase_b2_*.md`, `product_replacement_audit.md`, `reused_photos_verification.md`, `step_8622_doc.md`) | 155 | 782.6 KB | Generated markdown report tables from old debugging steps. |
| Temporary JSON debug/audit/diff dumps (`audit_*.json`, `part1_*`, `part2_*`, `part3_*`, `part4_*`, `diff_*.json`, `w17_w35_w36_diff_table.json`, `table_*.json`, `prompt_line_*.json`, `req_*.json`, `last_user_prompt.json` [0 bytes], `http_test_results.json`, `local_api_test_report.json`, `test_suite_results.json`, `phase*.json`, `placeholder_*.json`, `catalog_shift_*.json`, `image_collisions_report.json`, `fashion_photo_conflicts.json`, `reused_photos_verification.json`, `security_scan_results.json`, `seed_files_diff_summary.json`, `captured_*_filtered.json`, etc.) | 69 | 1.10 MB | One-time diff outputs, test logs, malformed test requests (`req_otp_trailing.json`), and empty files (`last_user_prompt.json`). |
| Plain text logs & diffs (`diff_*.txt`, `full_test_output.txt`, `test_output_after_manual_fix.txt`, `docs_grep_audit_report.txt`, `full_step_8631.txt`, `full_master_task_4862.txt`, `request_10_full.txt`, `baseline_md5_r3.txt`, `legacy_w017_w023_pre_update_sha256.txt`) | 11 | 224.9 KB | Old console test outputs, git diffs, and checksum strings. |
| Empty/no-op rollback SQLs (`rollback_dashboard_snapshot_20261125_094704_before_t3.sql`, `...095200_before_t3.sql`, `...095421_before_t4.sql`, `...100655_before_cluster.sql`) | 4 | 580 B | Tiny 131–187 byte SQL files with `0` or `1` trivial statement. |

---

## 5. Total Size Summary

| Group | File Count | Total Size (Bytes) | Total Size (MB) |
|---|---:|---:|---:|
| **KEEP** | 50 | 16,003,742 | **15.26 MB** |
| **MAYBE** | 40 | 6,656,544 | **6.35 MB** |
| **JUNK** | 710 | 4,302,545 | **4.10 MB** |
| **TOTAL (`scratch/` + `backups/`)** | **800** | **26,962,831** | **25.71 MB** |
