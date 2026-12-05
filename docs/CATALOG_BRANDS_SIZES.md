# Catalog: Brands, Sizes and Deleting Items

## Brands
- Each item has an optional **brand** (e.g. K&N's, Menu). Leave it empty for unbranded items.
- Brand spelling is normalised: extra spaces are removed and a brand that matches an existing one (ignoring case) reuses that spelling, so "kolson" and "Kolson" never become two brands.
- The Items page can **filter by brand** and **group by brand** (toggle "Group by brand"). Unbranded items appear in an "Unbranded" group at the end.
- Search matches name, brand, size, SKU and barcode on both Items and Billing.

## Sizes / packs
- Each item has an optional **size label**: the presets are Small, Medium, Large, Big Jar and Packet, and **Custom** accepts any text (e.g. "1.5 kg tub", "Family pack"). Custom sizes already used on any item appear as chips for reuse.
- **Each size is its own item** with its own SKU, price, cost and stock. Billing, stock movements, low-stock alerts and analytics therefore work per size with no special handling.
- When adding a new item, **Save & add another size** keeps the name, brand, category and unit and clears the fields that differ per size.
- The same brand + name + size cannot exist twice (case-insensitive). Items with no brand and no size are exempt so older data stays editable. SKU and barcode must also be unique; this is checked before saving, including offline.
- Bills, receipts and stock history use the full label, e.g. `Menu Seekh Kabab (Big Jar)`. Old bills keep the name they were printed with.

## Deleting items
- Open an item's details (the chevron on its card or row) and choose **Delete**, or use **Delete** inside Edit Item. A confirmation (Cancel / Delete Item, Escape also cancels) shows the item and any remaining stock. Delete is kept out of the quick-action icons so it can't be tapped by accident next to Edit.
- An item that was **never sold or received** is erased, together with its opening and adjustment history.
- An item that appears on **any bill or stock receipt** is **archived** instead (hidden from selling, kept under "Archived") so past receipts and reports stay correct. It can be restored from Edit Item (**Restore Product**).
- Deleting works offline: it is queued as `DELETE_PRODUCT` and the server makes the final decision on the next sync. The server also exposes `DELETE /api/products/:id`.
- The deleted item is removed from the active bill if it was on it.

## Database
Migration `0002_brands_and_sizes.sql` adds `products.brand` and `products.size_label` (both default to empty text), plus an index on brand. Existing products are untouched, and backups made before this change restore correctly.

## Privacy at the counter
Cost price and margin are not shown on the Items page or on bill lines, so customers looking at the screen cannot see them. They remain in Edit Item, and profit stays in Analytics.
