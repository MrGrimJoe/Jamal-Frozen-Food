# Audit notes (December 2026)

Every screen was exercised at 1440, 1024, 768, 390 and 360 px, and the API was tested with invalid input.

## Fixed
- **Stock could go negative:** a bill with the same product on two lines skipped the stock check. Quantities are now counted together.
- **Failed offline sale could still deduct stock:** an out-of-stock second line left the first line's deduction saved with no bill. All lines are now checked before anything is written.
- **A rejected sync change blocked sync forever:** after 3 rejections it is moved to the reconciliation list and removed from the queue.
- **Raw database errors shown to users** (for example `UNIQUE constraint failed: products.sku`) are now plain-language messages.
- **Missing validation** on product fields (negative or missing stock, huge prices, long names), settings, payment method and discount type.
- **Unknown `/api/...` routes** returned an HTML page with status 200; they now return a JSON 404.
- **Restoring a backup** now saves the current database to `data/pre-restore/` first.
- **Modals** now behave as dialogs: Escape closes the top one, focus moves in and returns, Tab stays inside, and screen readers announce them.
- **Layout:** page headers now line up with their content; the checkout confirmation no longer squeezes its title; receipt columns have spacing; the Items toolbar no longer crushes the search box on laptops; filters wrap on phones.
- **Receipts** showed prices rounded to whole rupees; paisa are now shown.
- **Accessibility:** form labels are tied to their inputs, icon-only buttons have names, small touch targets and chart text were enlarged, pages have titles and a heading.
- **Fonts** are bundled instead of loaded from Google, so the first load works offline.
- **Project:** `strict` TypeScript enabled, unused packages removed, dependencies install without `--legacy-peer-deps`, PWA colours match the theme. Run `bun install` once to refresh `bun.lock`.

## Still open (needs a decision)
- A default owner account with a built-in password is created on a fresh database (`src/server/db.ts`), so the first-run setup screen never appears.
- The Cloudflare Worker only serves health, bootstrap and image upload; login and the rest are not implemented there.
- Reloading the page signs you out because the session token is only kept in memory.
- Analytics still shows profit and margin.
- Receipt numbers mix two formats: a random suffix when sold offline, a sequence number when created on the server.
- The product picker in the stock screen is a plain dropdown and gets hard to use with many items.
- Inventory Overview shows counts but not which items are low or out of stock.
- No dark mode.
- `public/assets/aistudio/` and `metadata.json` are AI-tool leftovers shipped with the app.
