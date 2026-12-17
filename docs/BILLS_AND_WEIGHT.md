# Editing bills, part payments and selling by weight

## Editing a bill
Open the bill in history and choose **Edit bill**. The receipt number and date stay the same, stock moves only by the difference, and reports recalculate from the corrected lines. Existing lines keep their original cost. Voided bills cannot be edited. If the new total is below what was received, the difference is shown to give back and recorded as a refund. If it is above, the rest becomes unpaid and needs a customer name. Each edit is written to `audit_logs`.

## Part payments
On an unpaid bill, enter the amount received and pick the method. Leave the amount empty to pay everything left. Sales figures do not change; unpaid totals show what is still owed. Payments are per bill.

## Selling by weight
Tick **Sold by weight** on an item. Price and stock are per kg, and quantities take up to 3 decimals.

## Database
Migration `0004_part_payments_bill_edits.sql` adds `paid_paisa`, `payments_json`, `revision` and `last_edit_id` to `bills`. The server applies it on start. Sync operations `PAY_BILL` and `EDIT_BILL` are handled by the Express server; the Cloudflare Worker needs the same before it can handle bills.
