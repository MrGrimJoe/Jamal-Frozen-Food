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
- **Inventory Overview** now lists the out-of-stock and low-stock items (most urgent first) with a "View in Items" shortcut. The lists are always computed from the live product list, so they update right after receiving stock.
- **Stock screen product picker** is a searchable list (name, brand, size, SKU, barcode; typo tolerant; keyboard friendly) with stock shown beside each item. Receive and Adjust no longer offer archived items.
- **Items search popup removed.** Typing only changes the item grid. Hover-to-expand is paused while a search is active so resting the mouse over the grid can no longer pop cards open.
- **Search ignored the filters:** with a search typed, the category, brand, stock and archived filters were skipped. Search now narrows the filtered list.
- **Filters reset or went stale:** Items and Analytics filters were lost whenever you switched section, and a remembered category or brand that no longer existed left an empty list while the dropdown said "All". Filters are now remembered for the tab and stale values are dropped.
- **Analytics showed the wrong range:** after a failed or slow request the previous range's numbers stayed on screen, and a cleared or invalid custom date could crash the page. Results are now tied to their range, and the custom range is validated.

## Professional pass (December 2026)
- **Repository:** added a README and a design-system note; removed AI-tool leftovers (`public/assets/aistudio/`, `metadata.json`, AI Studio comments in `vite.config.ts`) so they no longer ship in the production bundle; stopped tracking the SQLite database files in `data/` (the folder was already in `.gitignore`).
- **Colours:** every hard-coded hex colour is now a named token in `src/index.css`.
- **Look:** removed blur and brand-coloured glow effects, replaced tracked all-caps labels with sentence-case headings, and fixed brand names being forced to capitals ("K&Ns", not "K&NS").
- **Typography:** one typeface (Instrument Sans) with tabular figures replaces DM Sans and Plus Jakarta Sans.
- **Analytics:** the sales chart now fills its panel, and the summary cards are the same height.
- **Phones:** the Items filters sit in one scrolling row, and the search placeholder is no longer cut off.

## Follow-up pass (December 2026)
- **First-run setup:** the built-in owner account is gone. A new database shows a "create owner password" screen (8+ characters, confirmed), and `/api/auth/setup` works only once. **Existing databases keep their current owner account.** If this app was ever deployed from the earlier version, its original default password was visible in the public test file, so change the password in Settings under Security.
- **Receipt numbers:** one format everywhere, `JFF-YYYYMMDD-NNNN`. Offline sales continue the day's sequence from the bills already on the device (same function as the server, `src/shared/receiptNumber.ts`). If two devices sell offline on the same day and pick the same number, the server gives the later one the next free number when it syncs.
- **Hover-to-expand removed:** cards and rows open only on click or tap.
- **Labels:** sentence case throughout, one shared payment label ("Bank transfer") on screen, receipts and exports, and stale hover hints removed.
- **Sign-in screen:** the logo was a blank teal square; it now shows the app icon.

## Credit sales and staying signed in (December 2026)
- **Credit sales (udhar):** a bill can be saved as **Unpaid** against a named customer (name required, phone optional). Stock is deducted at the time of sale, and the sale counts in total sales, but it is shown separately as owed. In Billing, Bill history, the owed total, the unpaid filter and a per-customer balance list let you chase payments, and each unpaid bill has a **Mark as paid by cash / bank transfer / other** action. Works offline and syncs. Receipts print "Unpaid (on credit)", the customer and an **AMOUNT DUE** line. Analytics adds an **Unpaid (on credit)** card, and "Collected sales" is renamed **Net sales** because it always included unpaid bills. Excel export has Payment Status, Customer, Customer Phone and Paid On columns.
- **Data model:** migration `0003_credit_sales.sql` adds `payment_status`, `customer_name`, `customer_phone` and `paid_at` to `bills`. Existing bills become `paid`. While a bill is unpaid its `payment_method` is the placeholder `other`, because SQLite cannot widen the original CHECK constraint without rebuilding the table; always read `payment_status`.
- **Margins while billing:** the billing screens (cart, checkout, history, receipts) never show cost, profit or margin; cost is only visible in Analytics and in the product and stock forms.
- **Reload no longer signs you out.** The server also sets an HttpOnly, SameSite=Strict cookie; on page load the app calls `POST /api/auth/resume`, which replaces that session with a fresh one and returns a new token to memory. The token is still never in `localStorage`, `sessionStorage` or any cookie scripts can read, and API routes ignore the cookie. Locking the app signs out and clears the cookie.

## Still open (needs a decision)
- The Cloudflare Worker only serves health, bootstrap and image upload; login and the rest are not implemented there.
