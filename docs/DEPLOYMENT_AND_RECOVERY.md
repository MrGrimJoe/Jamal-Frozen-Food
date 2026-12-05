# Jamal Frozen Food — Deployment, Offline Limitations & Disaster Recovery Guide

## 1. Environment & Credentials Setup
Never place Cloudflare or Backblaze secrets in frontend code or `VITE_*` variables. Configure them exclusively in server environment secrets:

- `OWNER_PASSWORD` (optional override; if unset, the first-run setup screen lets the owner set a password stored as a salted `scrypt` hash in the database)
- `SESSION_SECRET` (random 32+ byte secret for HMAC session hashing)
- `BACKUP_ENCRYPTION_KEY` (AES-256-GCM passphrase for encrypted `.jffbackup` archives)
- `B2_KEY_ID`, `B2_APPLICATION_KEY`, `B2_BUCKET_ID`, `B2_BUCKET_NAME`, `B2_RETENTION_DAYS` (Backblaze B2 credentials)
- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_URL` (Cloudflare R2 credentials)

## 2. Cloudflare D1 & Workers Deployment
1. Create the D1 database: `npx wrangler d1 create jamal_frozen_food_db`
2. Put the returned `database_id` into `wrangler.toml`.
3. Apply migrations to D1: `npx wrangler d1 migrations apply jamal_frozen_food_db --remote`
4. Create the R2 bucket: `npx wrangler r2 bucket create jamal-frozen-food-assets`
5. Set secrets via `npx wrangler secret put <SECRET_NAME>`
6. Deploy: `npm run build && npx wrangler deploy`

## 3. Browser Offline & Printer Limitations
- **Background Sync**: The Background Sync API (`SyncManager`) is not supported in Safari/iOS and varies across Android browsers. This application never assumes background sync will run automatically; instead, it runs a deterministic foreground synchronization pass on startup, on `online` network events, on `visibilitychange` focus, and via the manual Sync action.
- **Thermal / Receipt Printing**: Printing uses the browser's native print pipeline (`window.print()` with `@media print` 58mm / 80mm / A4 rules) and operates 100% offline from IndexedDB receipt data. Direct raw ESC/POS USB/Bluetooth printing without OS print drivers is intentionally not relied upon due to browser WebUSB/WebBluetooth permission and platform limitations; configure your thermal printer as a standard OS printer on Windows or Android Print Service.

## 4. Backup Verification & Disaster Recovery Procedure
1. **Automated & Manual Backups**: Backups serialize all business tables (`business_settings`, `categories`, `products`, `bills`, `bill_items`, `stock_receipts`, `stock_receipt_items`, `stock_movements`, `void_records`, `synchronization_records`, `audit_logs`), compute a SHA-256 plaintext digest, encrypt with AES-256-GCM, upload to Backblaze B2 (when configured), and immediately download & decrypt-verify the uploaded archive before marking the backup `verified`.
2. **Testing Recoverability**: In **Settings → Infrastructure & Backups**, upload or select a `.jffbackup` file and click **Verify Archive** to validate the AES-GCM auth tag, SHA-256 digest, and table counts without overwriting live data.
3. **Restoring After Data Loss**:
   - Provision a fresh server / D1 database and apply every file in `migrations/` in order (`0001_initial.sql`, `0002_brands_and_sizes.sql`, ...). The Express server does this automatically on start; for D1 use `wrangler d1 migrations apply`.
   - Set the original `BACKUP_ENCRYPTION_KEY`.
   - Log in as owner (or set `OWNER_PASSWORD` in server secrets), open **Settings → Infrastructure & Backups**, select the verified `.jffbackup` archive downloaded from Backblaze B2, and run **Restore Archive** (or `POST /api/backups/restore`).
   - All business tables are restored atomically inside a single database transaction, and connected client devices automatically refresh their IndexedDB snapshot on next sync.

## 5. Local Data Files
The SQLite database lives in `data/` (`jamal-frozen-food.db` plus `-wal` / `-shm` files). It is runtime data, not source code, so `data/` is listed in `.gitignore`. If these files were committed earlier, stop tracking them without deleting your local copy: `git rm -r --cached data`.
