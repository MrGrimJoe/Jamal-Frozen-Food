# Jamal Frozen Food

Offline-first point-of-sale and stock management for a frozen-food shop. It runs in the browser as an
installable app (PWA), keeps working without internet, and syncs to the server when a connection is available.

## Features

- **Billing**: build a bill from the catalogue or by barcode/SKU, apply a fixed or percentage discount, take cash, bank transfer or other payment, print 58 mm, 80 mm or A4 receipts, void bills. Bills can also be saved as **unpaid** against a named customer (credit or udhar) and paid off later, all at once or in parts. Completed bills can be edited, and items measured in kg can be sold loose (0.5 kg); see [docs/AUDIT_NOTES.md](docs/AUDIT_NOTES.md).
- **Inventory**: items with brand, size/pack, category, unit, cost and price; low-stock and out-of-stock alerts; receive stock, adjust stock, and a full stock ledger. See [docs/CATALOG_BRANDS_SIZES.md](docs/CATALOG_BRANDS_SIZES.md).
- **Analytics**: sales, gross profit, product and category performance, and inventory overview for any date range, with Excel export.
- **Offline and sync**: data is stored in IndexedDB. Changes made offline are queued and synced on reconnect, with a reconciliation list for stock conflicts between devices.
- **Backups**: encrypted (AES-256-GCM) archives, optionally uploaded to Backblaze B2 and verified after upload.
- **Single owner login** with signed sessions and a list of active devices. Reloading the page keeps you signed in (HttpOnly cookie, rotated on each load); locking the app signs out.

## Tech stack

React 19, TypeScript, Tailwind CSS 4, Vite and `vite-plugin-pwa` on the front end. Express and SQLite
(`better-sqlite3`) for the standalone server. Cloudflare Workers, D1 and R2 for hosted deployment.
Tests use Vitest.

## Getting started

Developed and tested on Node.js 22.

```bash
npm install
cp .env.example .env        # then edit; see Configuration
npm run dev                 # http://localhost:3000
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the API and the Vite dev server together |
| `npm run build` | Production build into `dist/` |
| `npm start` | Runs the server (serves `dist/` when `NODE_ENV=production`) |
| `npm run lint` | Type-checks the project (`tsc --noEmit`) |
| `npm test` | Runs the test suite |

## Configuration

Settings are read from environment variables; `.env.example` lists them all.

- First run: on a new database the app asks you to create the owner password (at least 8 characters) before anything else. Nothing is pre-set. Setting `OWNER_PASSWORD` in the environment skips this and uses that password instead.
- `OWNER_PASSWORD`: optional. Fixes the owner password from the environment (for server deployments).
- `SESSION_SECRET`: signs session tokens. Set a long random value in production.
- `BACKUP_ENCRYPTION_KEY`: passphrase for backup archives.
- `DATABASE_PATH`: SQLite file location (default `./data/jamal-frozen-food.db`). The `data/` folder is not tracked by git.
- `B2_*` and `R2_*`: optional Backblaze B2 backups and Cloudflare R2 image storage. Keep these server-side only, never in `VITE_*` variables.

## Project layout

```
src/
  components/   Screens and dialogs (Items, Billing, Analytics, Settings, modals)
  lib/          Offline storage, sync engine, search, receipts, Excel export
  hooks/        Shared React hooks
  server/       Express API, authentication, SQLite access
  shared/       Types and rules used by both the client and the server
migrations/     SQL schema (applied by the server and by Cloudflare D1)
workers/        Cloudflare Worker entry point
tests/          Vitest suites
docs/           Deployment, catalogue, audit notes and design notes
```

## Deployment

See [docs/DEPLOYMENT_AND_RECOVERY.md](docs/DEPLOYMENT_AND_RECOVERY.md) for Cloudflare D1/R2/Workers setup,
printer and offline limitations, and the backup and restore procedure.

## Documentation

- [Design system](docs/DESIGN_SYSTEM.md): colour tokens, type and layout conventions
- [Catalogue: brands, sizes, deleting items](docs/CATALOG_BRANDS_SIZES.md)
- [Deployment and recovery](docs/DEPLOYMENT_AND_RECOVERY.md)
- [Editing bills, part payments and weight](docs/BILLS_AND_WEIGHT.md)
- [Audit notes](docs/AUDIT_NOTES.md)
