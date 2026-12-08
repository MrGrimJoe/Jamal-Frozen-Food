import type { AnalyticsData, Product, StockAlertItem } from './types.ts';
import { productLabel } from './productLabel.ts';

export type StockStatus = 'out' | 'low' | 'ok';

/** Single source of truth for "low" and "out of stock" (used by the server, offline analytics and the UI). */
export function stockStatus(p: Pick<Product, 'current_qty' | 'low_stock_threshold'>): StockStatus {
  if (p.current_qty <= 0) return 'out';
  if (p.current_qty <= p.low_stock_threshold) return 'low';
  return 'ok';
}

function toAlert(p: Product): StockAlertItem {
  return {
    productId: p.id,
    label: productLabel(p),
    sku: p.sku,
    unit: p.unit,
    qty: p.current_qty,
    threshold: p.low_stock_threshold,
  };
}

/**
 * Inventory counts, stock value, and the actual lists of low / out-of-stock items.
 * Only active products are counted; archived ones never raise a stock alert.
 */
export function computeInventoryOverview(products: Product[]): AnalyticsData['inventoryOverview'] {
  let activeProducts = 0;
  let inactiveProducts = 0;
  let inventoryCostValuePaisa = 0;
  let inventoryRetailValuePaisa = 0;
  const lowStockItems: StockAlertItem[] = [];
  const outOfStockItems: StockAlertItem[] = [];

  for (const p of products) {
    if (!p.is_active) {
      inactiveProducts += 1;
      continue;
    }
    activeProducts += 1;
    const status = stockStatus(p);
    if (status === 'out') outOfStockItems.push(toAlert(p));
    else if (status === 'low') lowStockItems.push(toAlert(p));
    if (p.current_qty > 0) {
      inventoryCostValuePaisa += Math.round(p.current_qty * p.purchase_cost_paisa);
      inventoryRetailValuePaisa += Math.round(p.current_qty * p.selling_price_paisa);
    }
  }

  // Most urgent first: lowest stock relative to its own threshold.
  const ratio = (i: StockAlertItem) => (i.threshold > 0 ? i.qty / i.threshold : i.qty);
  lowStockItems.sort((a, b) => ratio(a) - ratio(b) || a.label.localeCompare(b.label));
  outOfStockItems.sort((a, b) => a.label.localeCompare(b.label));

  return {
    activeProducts,
    inactiveProducts,
    lowStockCount: lowStockItems.length,
    outOfStockCount: outOfStockItems.length,
    lowStockItems,
    outOfStockItems,
    inventoryCostValuePaisa,
    inventoryRetailValuePaisa,
  };
}
