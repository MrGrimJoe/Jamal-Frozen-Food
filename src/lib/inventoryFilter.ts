import type { Category, Product } from '../shared/types.ts';
import { cleanLabel, sizeRank } from '../shared/productLabel.ts';
import { stockStatus } from '../shared/inventoryStatus.ts';
import { searchProducts } from './searchMatch.ts';

export type StockFilter = 'all' | 'low' | 'out';

export const NO_BRAND = '__none__';

export interface InventoryFilters {
  search: string;
  /** 'all' | 'uncategorized' | a category id */
  category: string;
  /** 'all' | NO_BRAND | a brand name */
  brand: string;
  stock: StockFilter;
  showInactive: boolean;
}

export const DEFAULT_INVENTORY_FILTERS: InventoryFilters = {
  search: '',
  category: 'all',
  brand: 'all',
  stock: 'all',
  showInactive: false,
};

export function compareItems(a: Product, b: Product): number {
  return (
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) ||
    sizeRank(a.size_label) - sizeRank(b.size_label) ||
    cleanLabel(a.size_label).localeCompare(cleanLabel(b.size_label))
  );
}

/**
 * A remembered category/brand can disappear (category archived, last product of a brand renamed).
 * The <select> then silently shows "All ..." while the list stays filtered by the missing value,
 * which looks like the filter is broken. Drop selections that no longer exist.
 */
export function resolveFilters(
  filters: InventoryFilters,
  products: Product[],
  categories: Category[]
): InventoryFilters {
  let { category, brand } = filters;

  if (category !== 'all' && category !== 'uncategorized') {
    const exists = categories.some((c) => c.id === category && c.is_active === 1);
    if (!exists) category = 'all';
  }

  if (brand !== 'all') {
    if (brand === NO_BRAND) {
      if (!products.some((p) => !cleanLabel(p.brand))) brand = 'all';
    } else {
      const lower = brand.toLowerCase();
      if (!products.some((p) => cleanLabel(p.brand).toLowerCase() === lower)) brand = 'all';
    }
  }

  if (category === filters.category && brand === filters.brand) return filters;
  return { ...filters, category, brand };
}

/**
 * Applies every filter, including while a search is active. Search only narrows the already
 * filtered list (and ranks it); it never bypasses the category / brand / stock / archived filters.
 */
export function filterInventory(
  products: Product[],
  categories: Category[],
  filters: InventoryFilters
): Product[] {
  const f = resolveFilters(filters, products, categories);

  const filtered = products.filter((p) => {
    if (!f.showInactive && p.is_active === 0) return false;

    if (f.category === 'uncategorized' && p.category_id) return false;
    if (f.category !== 'all' && f.category !== 'uncategorized' && p.category_id !== f.category) {
      return false;
    }

    const brand = cleanLabel(p.brand);
    if (f.brand === NO_BRAND && brand) return false;
    if (f.brand !== 'all' && f.brand !== NO_BRAND && brand.toLowerCase() !== f.brand.toLowerCase()) {
      return false;
    }

    // Stock filters look at active items only: archived products never count as low/out.
    if (f.stock !== 'all') {
      if (p.is_active === 0) return false;
      if (stockStatus(p) !== f.stock) return false;
    }

    return true;
  });

  if (f.search.trim()) {
    return searchProducts(filtered, f.search, categories, true).map((m) => m.product);
  }
  return filtered.sort((a, b) => b.is_active - a.is_active || compareItems(a, b));
}
