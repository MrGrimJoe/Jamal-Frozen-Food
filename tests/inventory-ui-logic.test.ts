import { describe, expect, it } from 'vitest';
import type { Category, Product } from '../src/shared/types.ts';
import { computeInventoryOverview, stockStatus } from '../src/shared/inventoryStatus.ts';
import {
  DEFAULT_INVENTORY_FILTERS,
  NO_BRAND,
  filterInventory,
  resolveFilters,
} from '../src/lib/inventoryFilter.ts';
import { computeLocalAnalytics } from '../src/lib/analyticsLocal.ts';

let n = 0;
function product(over: Partial<Product>): Product {
  n += 1;
  return {
    id: `p${n}`,
    name: `Item ${n}`,
    sku: `SKU-${n}`,
    barcode: null,
    category_id: null,
    brand: '',
    size_label: '',
    description: '',
    image_url: '',
    display_mode: 'initials',
    icon_or_initials: '',
    unit: 'packets',
    purchase_cost_paisa: 10000,
    selling_price_paisa: 15000,
    current_qty: 10,
    low_stock_threshold: 3,
    opening_stock_qty: 10,
    is_active: 1,
    version: 1,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...over,
  } as Product;
}

const cat = (id: string, name: string, is_active = 1): Category => ({
  id,
  name,
  is_active,
  created_at: '',
  updated_at: '',
});

describe('inventory overview lists', () => {
  const products = [
    product({ name: 'Nuggets', current_qty: 0 }),
    product({ name: 'Samosa', current_qty: 2, low_stock_threshold: 10 }),
    product({ name: 'Paratha', current_qty: 5, low_stock_threshold: 10 }),
    product({ name: 'Fries', current_qty: 50 }),
    product({ name: 'Old Kebab', current_qty: 0, is_active: 0 }),
  ];

  it('lists low and out-of-stock items, not just counts', () => {
    const o = computeInventoryOverview(products);
    expect(o.outOfStockItems.map((i) => i.label)).toEqual(['Nuggets']);
    expect(o.lowStockItems.map((i) => i.label)).toEqual(['Samosa', 'Paratha']); // most urgent first
    expect(o.outOfStockCount).toBe(o.outOfStockItems.length);
    expect(o.lowStockCount).toBe(o.lowStockItems.length);
  });

  it('ignores archived products for alerts and counts them as inactive', () => {
    const o = computeInventoryOverview(products);
    expect(o.inactiveProducts).toBe(1);
    expect(o.activeProducts).toBe(4);
    expect(o.outOfStockItems.some((i) => i.label === 'Old Kebab')).toBe(false);
  });

  it('offline analytics returns the same lists as the shared helper', () => {
    const local = computeLocalAnalytics([], products, [], '2026-01-01T00:00:00.000Z', '2026-12-31T00:00:00.000Z');
    expect(local.inventoryOverview).toEqual(computeInventoryOverview(products));
  });

  it('stockStatus boundaries', () => {
    expect(stockStatus({ current_qty: 0, low_stock_threshold: 3 })).toBe('out');
    expect(stockStatus({ current_qty: 3, low_stock_threshold: 3 })).toBe('low');
    expect(stockStatus({ current_qty: 4, low_stock_threshold: 3 })).toBe('ok');
  });
});

describe('inventory filtering', () => {
  const frozen = cat('c1', 'Frozen');
  const sauces = cat('c2', 'Sauces');
  const products = [
    product({ name: 'Chicken Nuggets', brand: 'K&Ns', category_id: 'c1', current_qty: 0 }),
    product({ name: 'Chicken Samosa', brand: 'Dawn', category_id: 'c1', current_qty: 40 }),
    product({ name: 'Chicken Sauce', category_id: 'c2', current_qty: 1, low_stock_threshold: 5 }),
    product({ name: 'Chicken Archived', category_id: 'c1', current_qty: 0, is_active: 0 }),
  ];
  const run = (over: Partial<typeof DEFAULT_INVENTORY_FILTERS>) =>
    filterInventory(products, [frozen, sauces], { ...DEFAULT_INVENTORY_FILTERS, ...over }).map((p) => p.name);

  it('search no longer bypasses the stock filter', () => {
    expect(run({ search: 'chicken', stock: 'out' })).toEqual(['Chicken Nuggets']);
    expect(run({ search: 'chicken', stock: 'low' })).toEqual(['Chicken Sauce']);
  });

  it('search respects category and brand filters', () => {
    expect(run({ search: 'chicken', category: 'c2' })).toEqual(['Chicken Sauce']);
    expect(run({ search: 'chicken', brand: 'dawn' })).toEqual(['Chicken Samosa']);
    expect(run({ search: 'chicken', brand: NO_BRAND })).toEqual(['Chicken Sauce']);
  });

  it('hides archived items unless asked, and they never count as out of stock', () => {
    expect(run({ search: 'chicken' })).not.toContain('Chicken Archived');
    expect(run({ search: 'chicken', showInactive: true })).toContain('Chicken Archived');
    expect(run({ stock: 'out', showInactive: true })).toEqual(['Chicken Nuggets']);
  });

  it('a remembered category or brand that no longer exists is dropped instead of emptying the list', () => {
    const stale = { ...DEFAULT_INVENTORY_FILTERS, category: 'deleted-id', brand: 'Gone Brand' };
    expect(resolveFilters(stale, products, [frozen, sauces])).toMatchObject({ category: 'all', brand: 'all' });
    expect(filterInventory(products, [frozen, sauces], stale)).toHaveLength(3);
    // archived category counts as missing too (the dropdown only lists active ones)
    expect(resolveFilters({ ...DEFAULT_INVENTORY_FILTERS, category: 'c1' }, products, [cat('c1', 'Frozen', 0)]).category).toBe('all');
  });
});
