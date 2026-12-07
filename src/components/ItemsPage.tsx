import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  ArrowRight,
  ChevronDown,
  Edit3,
  FolderOpen,
  History,
  Layers,
  LayoutGrid,
  List,
  Minus,
  PackagePlus,
  Plus,
  Receipt,
  Search,
  Snowflake,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BusinessSettings,
  CartItem,
  Category,
  InventoryDisplayMode,
  Product,
} from '../shared/types.ts';
import { formatDateTime, formatPkr, formatQty } from '../lib/currency.ts';
import { searchProducts } from '../lib/searchMatch.ts';
import { cleanLabel, productLabel, sizeRank } from '../shared/productLabel.ts';
import { useDwellExpand } from '../hooks/useDwellExpand.ts';
import { ExpandableDrawer } from './ExpandableDrawer.tsx';

interface ItemsPageProps {
  products: Product[];
  categories: Category[];
  settings: BusinessSettings;
  cartItems: CartItem[];
  onAddToCart: (product: Product) => string | null;
  onUpdateCartQty: (productId: string, qty: number) => string | null;
  onRemoveFromCart: (productId: string) => void;
  onClearCart: () => void;
  onOpenAddProduct: () => void;
  onOpenEditProduct: (product: Product) => void;
  onRequestDelete: (product: Product) => void;
  onOpenCategories: () => void;
  onOpenStockManagement: (tab?: 'receive' | 'adjust' | 'history', productId?: string) => void;
  onGoToBilling: () => void;
}

type StockFilter = 'all' | 'low' | 'out';

const TILE_TONES = [
  'bg-teal-50 text-teal-800 border-teal-200/70',
  'bg-sky-50 text-sky-800 border-sky-200/70',
  'bg-indigo-50 text-indigo-800 border-indigo-200/70',
  'bg-amber-50 text-amber-800 border-amber-200/70',
  'bg-slate-100 text-slate-700 border-slate-200/80',
];

function getToneClass(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return TILE_TONES[hash % TILE_TONES.length];
}

const NO_BRAND = '__none__';
const NO_BRAND_LABEL = 'Unbranded';

function compareItems(a: Product, b: Product): number {
  return (
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) ||
    sizeRank(a.size_label) - sizeRank(b.size_label) ||
    cleanLabel(a.size_label).localeCompare(cleanLabel(b.size_label))
  );
}

function SizePill({ product }: { product: Product }) {
  const size = cleanLabel(product.size_label);
  if (!size) return null;
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-900/[0.06] text-[#334155] text-[11px] font-semibold leading-none whitespace-nowrap">
      {size}
    </span>
  );
}

function renderThumbnail(p: Product, size: 'sm' | 'lg') {
  const dim = size === 'lg' ? 'w-11 h-11 text-[13px]' : 'w-10 h-10 text-xs';
  if (p.display_mode === 'image' && p.image_url) {
    return (
      <img
        src={p.image_url}
        alt={p.name}
        referrerPolicy="no-referrer"
        className={`${dim} rounded-xl object-cover border border-slate-900/[0.08] shrink-0`}
      />
    );
  }
  const tone = getToneClass(p.sku || p.name);
  if (p.display_mode === 'icon') {
    return (
      <div className={`${dim} rounded-xl border ${tone} flex items-center justify-center shrink-0`}>
        <Snowflake className={size === 'lg' ? 'w-5 h-5' : 'w-4 h-4'} />
      </div>
    );
  }
  return (
    <div
      className={`${dim} rounded-xl border ${tone} font-display font-bold flex items-center justify-center shrink-0`}
    >
      {p.icon_or_initials || p.name.slice(0, 2).toUpperCase()}
    </div>
  );
}

const ProductGridCard: React.FC<{
  product: Product;
  categoryName?: string;
  inCart: number;
  onAddToBill: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onStockHistory: () => void;
}> = ({ product: p, categoryName, inCart, onAddToBill, onEdit, onDelete, onStockHistory }) => {
  const { expanded, togglePin, bindHover } = useDwellExpand(1200);
  const isOut = p.current_qty <= 0;
  const isLow = !isOut && p.current_qty <= p.low_stock_threshold;
  const brand = cleanLabel(p.brand);

  return (
    <div
      {...bindHover}
      className={`group relative bg-white rounded-2xl p-3.5 flex flex-col justify-between transition-all duration-150 ${
        p.is_active === 0
          ? 'border border-slate-200 opacity-60'
          : inCart > 0
            ? 'border border-[#0D6E6E] ring-2 ring-[#0D6E6E]/15 shadow-[0_2px_8px_rgba(13,110,110,0.08)]'
            : expanded
              ? 'border border-slate-900/[0.15] shadow-[0_8px_20px_-6px_rgba(11,18,32,0.12)]'
              : 'border border-slate-900/[0.07] shadow-[0_1px_2px_rgba(11,18,32,0.03)] hover:border-slate-900/[0.15] hover:shadow-[0_4px_12px_-4px_rgba(11,18,32,0.08)]'
      }`}
    >
      <button
        type="button"
        onClick={onAddToBill}
        className="text-left flex-1 flex flex-col active:scale-[0.985] transition-transform cursor-pointer"
      >
        <div className="flex items-start justify-between gap-2 mb-3 pr-14">
          <div className="relative">
            {renderThumbnail(p, 'lg')}
            {inCart > 0 && (
              <span className="absolute -bottom-1.5 -right-2 font-mono text-[11px] font-semibold text-white bg-[#0D6E6E] px-1.5 py-0.5 rounded-lg shadow-xs ring-2 ring-white">
                ×{formatQty(inCart)}
              </span>
            )}
          </div>
        </div>

        {brand && (
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#0D6E6E] truncate">
            {brand}
          </div>
        )}
        <h3 className="text-[14px] font-semibold text-[#0B1220] line-clamp-2 leading-snug">
          {p.name}
        </h3>
        <div className="mt-1 flex items-center gap-1.5 flex-wrap text-[12px] text-[#526075]">
          <SizePill product={p} />
          <span className="truncate">
            {categoryName || 'Uncategorized'} · {p.sku}
          </span>
        </div>

        <div className="mt-3.5 pt-2.5 border-t border-slate-100 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
          <span className="font-mono text-[15px] font-bold text-[#0B1220]">
            {formatPkr(p.selling_price_paisa)}
          </span>
          <span
            className={`text-[12px] font-mono ${
              isOut
                ? 'text-red-700 font-semibold'
                : isLow
                  ? 'text-amber-700 font-semibold'
                  : 'text-[#526075]'
            }`}
          >
            {formatQty(p.current_qty)} {p.unit}
          </span>
        </div>

        {(isOut || isLow || p.is_active === 0) && (
          <div
            className={`mt-1.5 text-[11px] font-medium flex items-center gap-1 ${
              p.is_active === 0
                ? 'text-slate-500'
                : isOut
                  ? 'text-red-700'
                  : 'text-amber-700'
            }`}
          >
            <AlertTriangle className="w-3 h-3 shrink-0" />
            <span>
              {p.is_active === 0 ? 'Archived' : isOut ? 'Out of stock' : 'Low stock'}
            </span>
          </div>
        )}
      </button>

      {/* Top-right Quick Actions: Expand Info + Edit */}
      <div className="absolute top-3 right-3 flex items-center gap-1">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            togglePin();
          }}
          aria-label={`More details for ${productLabel(p)}`}
          title={expanded ? 'Collapse details' : 'Expand details'}
          className={`min-w-[36px] min-h-[36px] sm:min-w-[30px] sm:min-h-[30px] rounded-lg border text-slate-500 flex items-center justify-center transition-all cursor-pointer shadow-xs ${
            expanded
              ? 'bg-[#0D6E6E] border-[#0D6E6E] text-white opacity-100'
              : 'bg-white/95 border-slate-200/90 hover:text-[#0B1220] hover:bg-slate-50 opacity-100 sm:opacity-75 sm:group-hover:opacity-100'
          }`}
        >
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform duration-200 ${
              expanded ? 'rotate-180' : ''
            }`}
          />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
          aria-label={`Edit ${productLabel(p)}`}
          title="Edit product"
          className="min-w-[36px] min-h-[36px] sm:min-w-[30px] sm:min-h-[30px] rounded-lg bg-white/95 border border-slate-200/90 text-slate-500 hover:text-[#0B1220] hover:bg-slate-50 flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer shadow-xs"
        >
          <Edit3 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Hover / Click Expanded Details */}
      <ExpandableDrawer expanded={expanded}>
        <div className="mt-3 pt-2.5 border-t border-slate-100 space-y-2 text-[11.5px]">
          {p.description && (
            <p className="text-[#526075] leading-relaxed">{p.description}</p>
          )}
          <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 bg-[#F5F7FA] rounded-xl p-2.5">
            <div>
              <span className="text-[#526075] block text-[11px]">Low Alert</span>
              <span className="font-mono text-[#0B1220]">
                ≤ {formatQty(p.low_stock_threshold)} {p.unit}
              </span>
            </div>
            <div>
              <span className="text-[#526075] block text-[11px]">Barcode</span>
              <span className="font-mono text-[#0B1220] truncate block">
                {p.barcode || '—'}
              </span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={onStockHistory}
              className="flex-1 min-h-[30px] px-2 rounded-lg border border-slate-900/[0.08] bg-white text-[11px] font-medium text-[#334155] hover:bg-slate-50 flex items-center justify-center gap-1 cursor-pointer"
            >
              <History className="w-3 h-3" />
              <span>Ledger</span>
            </button>
            <button
              type="button"
              onClick={onEdit}
              className="flex-1 min-h-[30px] px-2 rounded-lg border border-slate-900/[0.08] bg-white text-[11px] font-medium text-[#334155] hover:bg-slate-50 flex items-center justify-center gap-1 cursor-pointer"
            >
              <Edit3 className="w-3 h-3" />
              <span>Edit</span>
            </button>
            <button
              type="button"
              onClick={onDelete}
              className="col-span-2 min-h-[30px] px-2 rounded-lg border border-red-200 bg-white text-[11px] font-medium text-red-700 hover:bg-red-50 flex items-center justify-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>Delete</span>
            </button>
          </div>
        </div>
      </ExpandableDrawer>
    </div>
  );
};

const ProductListRow: React.FC<{
  product: Product;
  categoryName?: string;
  inCart: number;
  onAddToBill: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onStockHistory: () => void;
  showBrand: boolean;
}> = ({ product: p, categoryName, inCart, onAddToBill, onEdit, onDelete, onStockHistory, showBrand }) => {
  const { expanded, togglePin, bindHover } = useDwellExpand(1200);
  const isOut = p.current_qty <= 0;
  const isLow = !isOut && p.current_qty <= p.low_stock_threshold;
  const brand = cleanLabel(p.brand);

  return (
    <div
      {...bindHover}
      className={`px-4 py-3 hover:bg-slate-50/80 transition-colors ${
        p.is_active === 0 ? 'opacity-60' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onAddToBill}
          className="flex-1 min-w-0 flex items-center gap-3.5 text-left cursor-pointer"
        >
          {renderThumbnail(p, 'sm')}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              {brand && showBrand && (
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#0D6E6E] shrink-0">
                  {brand}
                </span>
              )}
              <span className="text-[14px] font-semibold text-[#0B1220] truncate">
                {p.name}
              </span>
              <SizePill product={p} />
              {inCart > 0 && (
                <span className="text-[11px] font-mono font-semibold text-[#0D6E6E] shrink-0">
                  ×{formatQty(inCart)} in bill
                </span>
              )}
            </div>
            <div className="text-[12px] text-[#526075] truncate mt-0.5">
              {categoryName || 'Uncategorized'} · {p.sku}
              {p.is_active === 0 && ' · Archived'}
              {isOut && p.is_active === 1 && ' · Out of stock'}
              {isLow && ' · Low stock'}
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="font-mono text-[14px] font-bold text-[#0B1220]">
              {formatPkr(p.selling_price_paisa)}
            </div>
            <div
              className={`text-[12px] font-mono ${
                isOut
                  ? 'text-red-700 font-semibold'
                  : isLow
                    ? 'text-amber-700 font-semibold'
                    : 'text-[#526075]'
              }`}
            >
              {formatQty(p.current_qty)} {p.unit}
            </div>
          </div>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={togglePin}
            aria-label={`More details for ${productLabel(p)}`}
            title={expanded ? 'Collapse details' : 'Expand details'}
            className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-xl border transition-colors cursor-pointer ${
              expanded
                ? 'bg-[#0D6E6E] border-[#0D6E6E] text-white'
                : 'border-slate-200/90 text-slate-500 hover:text-[#0B1220] hover:bg-slate-100'
            }`}
          >
            <ChevronDown
              className={`w-4 h-4 transition-transform duration-200 ${
                expanded ? 'rotate-180' : ''
              }`}
            />
          </button>
          <button
            type="button"
            onClick={onEdit}
            aria-label={`Edit ${productLabel(p)}`}
            className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-xl border border-slate-200/90 text-slate-500 hover:text-[#0B1220] hover:bg-slate-100 cursor-pointer"
          >
            <Edit3 className="w-4 h-4" />
          </button>
        </div>
      </div>

      <ExpandableDrawer expanded={expanded}>
        <div className="mt-3 pt-2.5 border-t border-slate-100 bg-[#F5F7FA] rounded-xl p-3 space-y-2 text-xs">
          {p.description && <p className="text-[#334155]">{p.description}</p>}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <span className="text-[#526075] block text-[11px]">Low Alert At</span>
              <span className="font-mono text-[#0B1220]">
                ≤ {formatQty(p.low_stock_threshold)} {p.unit}
              </span>
            </div>
            <div>
              <span className="text-[#526075] block text-[11px]">Barcode</span>
              <span className="font-mono text-[#0B1220]">{p.barcode || 'None'}</span>
            </div>
            <div>
              <span className="text-[#526075] block text-[11px]">Updated</span>
              <span className="text-[#0B1220]">{formatDateTime(p.updated_at)}</span>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onStockHistory}
              className="min-h-[30px] px-3 rounded-lg border border-slate-900/[0.1] bg-white text-xs font-medium text-[#334155] hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              <span>Stock Ledger</span>
            </button>
            <button
              type="button"
              onClick={onDelete}
              className="min-h-[30px] px-3 rounded-lg border border-red-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          </div>
        </div>
      </ExpandableDrawer>
    </div>
  );
};

export const ItemsPage: React.FC<ItemsPageProps> = ({
  products,
  categories,
  settings,
  cartItems,
  onAddToCart,
  onUpdateCartQty,
  onRemoveFromCart,
  onClearCart,
  onOpenAddProduct,
  onOpenEditProduct,
  onRequestDelete,
  onOpenCategories,
  onOpenStockManagement,
  onGoToBilling,
}) => {
  const [search, setSearch] = useState('');
  const [searchPopupOpen, setSearchPopupOpen] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedBrand, setSelectedBrand] = useState<string>('all');
  const [groupByBrand, setGroupByBrand] = useState(true);
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');
  const [showInactive, setShowInactive] = useState(false);
  const [displayMode, setDisplayMode] = useState<InventoryDisplayMode>(
    settings.default_display_mode || 'grid'
  );
  const [stockWarning, setStockWarning] = useState<string | null>(null);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchPopupOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const cartQtyMap = useMemo(
    () => new Map(cartItems.map((c) => [c.productId, c.qty])),
    [cartItems]
  );

  // Instant ranked matches across ALL items regardless of browse filters
  const liveSearchMatches = useMemo(() => {
    if (!search.trim()) return [];
    return searchProducts(products, search, categories, showInactive);
  }, [products, search, categories, showInactive]);

  const brands = useMemo(() => {
    const seen = new Map<string, string>();
    for (const p of products) {
      const b = cleanLabel(p.brand);
      if (b && !seen.has(b.toLowerCase())) seen.set(b.toLowerCase(), b);
    }
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
  }, [products]);
  const hasUnbranded = useMemo(() => products.some((p) => !cleanLabel(p.brand)), [products]);

  const filteredProducts = useMemo(() => {
    if (search.trim()) {
      return liveSearchMatches.map((m) => m.product);
    }
    return products.filter((p) => {
      if (!showInactive && p.is_active === 0) return false;
      if (selectedCategory === 'uncategorized' && p.category_id) return false;
      if (
        selectedCategory !== 'all' &&
        selectedCategory !== 'uncategorized' &&
        p.category_id !== selectedCategory
      ) {
        return false;
      }

      const brand = cleanLabel(p.brand);
      if (selectedBrand === NO_BRAND && brand) return false;
      if (
        selectedBrand !== 'all' &&
        selectedBrand !== NO_BRAND &&
        brand.toLowerCase() !== selectedBrand.toLowerCase()
      ) {
        return false;
      }

      if (stockFilter === 'out' && p.current_qty > 0) return false;
      if (stockFilter === 'low' && (p.current_qty <= 0 || p.current_qty > p.low_stock_threshold)) {
        return false;
      }

      return true;
    }).sort((a, b) => b.is_active - a.is_active || compareItems(a, b));
  }, [products, search, liveSearchMatches, selectedCategory, selectedBrand, stockFilter, showInactive]);

  // Brand sections only when browsing (a ranked search keeps its own order).
  const groups = useMemo(() => {
    if (!groupByBrand || search.trim()) return [{ key: 'all', title: '', items: filteredProducts }];
    const map = new Map<string, { key: string; title: string; items: Product[] }>();
    for (const p of filteredProducts) {
      const brand = cleanLabel(p.brand);
      const key = brand ? brand.toLowerCase() : NO_BRAND;
      const entry = map.get(key) ?? { key, title: brand || NO_BRAND_LABEL, items: [] };
      entry.items.push(p);
      map.set(key, entry);
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.key === NO_BRAND) return 1;
      if (b.key === NO_BRAND) return -1;
      return a.title.localeCompare(b.title);
    });
  }, [filteredProducts, groupByBrand, search]);
  const showGroupHeaders = groupByBrand && !search.trim() && (brands.length > 0 || groups.length > 1);

  const activeCount = useMemo(() => products.filter((p) => p.is_active === 1).length, [products]);
  const inactiveCount = products.length - activeCount;

  const cartSummary = useMemo(() => {
    let count = 0;
    let totalPaisa = 0;
    for (const item of cartItems) {
      count += item.qty;
      totalPaisa += Math.round(item.unitPricePaisa * item.qty);
    }
    return { count, totalPaisa };
  }, [cartItems]);

  const handleProductClick = (product: Product) => {
    if (product.is_active === 0) {
      setStockWarning(`"${productLabel(product)}" is archived. Restore it in Edit Product to sell.`);
      return;
    }
    const err = onAddToCart(product);
    if (err) {
      setStockWarning(err);
    } else {
      setStockWarning(null);
    }
  };

  return (
    <div className="flex-1 flex min-w-0">
      {/* Left/Center Catalog Column */}
      <div className="flex-1 flex flex-col min-w-0 pb-24 md:pb-8">
        {/* Unified Frosted Sticky Toolbar */}
        <div className="md:sticky md:top-0 z-20 bg-white/85 backdrop-blur-xl border-b border-slate-900/[0.07] px-4 sm:px-6 py-3 space-y-2.5">
          <h1 className="sr-only">Items</h1>
          <div className="flex flex-nowrap sm:flex-wrap items-center justify-between gap-2">
            <div ref={searchBoxRef} className="relative flex-1 min-w-0 sm:min-w-[240px] max-w-lg">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onFocus={() => {
                  if (search.trim()) setSearchPopupOpen(true);
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearch(val);
                  setSearchPopupOpen(Boolean(val.trim()));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSearchPopupOpen(false);
                  } else if (e.key === 'Enter' && liveSearchMatches.length > 0) {
                    e.preventDefault();
                    handleProductClick(liveSearchMatches[0].product);
                  }
                }}
                placeholder="Search items as you type (name, brand, size, SKU, barcode)..."
                aria-label="Search inventory"
                className="w-full min-h-[40px] pl-9 pr-8 text-[14px] rounded-xl border border-slate-300/80 bg-[#F5F7FA] text-[#0B1220] placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#0D6E6E]/15 focus:border-[#0D6E6E] transition-all"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setSearchPopupOpen(false);
                  }}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}

              {/* Live Pop-Up Results Dropdown */}
              {searchPopupOpen && search.trim().length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1.5 z-40 bg-white border border-slate-900/[0.08] rounded-2xl shadow-[0_16px_38px_-10px_rgba(11,18,32,0.22)] overflow-hidden">
                  {liveSearchMatches.length === 0 ? (
                    <div className="px-4 py-3.5 text-xs text-[#526075]">
                      No items matching &ldquo;{search.trim()}&rdquo;.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                      {liveSearchMatches.slice(0, 8).map(({ product: p, categoryName }) => {
                        const inCart = cartQtyMap.get(p.id) ?? 0;
                        return (
                          <div
                            key={p.id}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#F5F7FA] transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => handleProductClick(p)}
                              className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                            >
                              {renderThumbnail(p, 'sm')}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="text-[13.5px] font-semibold text-[#0B1220] truncate">
                                    {productLabel(p)}
                                  </span>
                                  {inCart > 0 && (
                                    <span className="font-mono text-[11px] font-semibold text-[#0D6E6E] shrink-0">
                                      ×{formatQty(inCart)}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11.5px] text-[#526075] truncate">
                                  {categoryName || 'Uncategorized'} · {p.sku} ·{' '}
                                  <span className={p.current_qty <= 0 ? 'text-red-700 font-semibold' : ''}>
                                    {formatQty(p.current_qty)} {p.unit}
                                  </span>
                                </div>
                              </div>
                              <div className="font-mono text-[13.5px] font-bold text-[#0D6E6E] shrink-0">
                                {formatPkr(p.selling_price_paisa)}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSearchPopupOpen(false);
                                onOpenEditProduct(p);
                              }}
                              aria-label={`Edit ${productLabel(p)}`}
                              title="Edit product"
                              className="min-w-[30px] min-h-[30px] rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-[#0B1220] flex items-center justify-center shrink-0 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 ml-auto shrink-0">
              <button
                type="button"
                onClick={() => onOpenStockManagement('receive')}
                aria-label="Stock"
                title="Stock"
                className="min-h-[40px] px-3 rounded-xl border border-slate-900/[0.1] bg-white text-xs sm:text-[13px] font-medium text-[#334155] hover:bg-slate-50 active:scale-[0.985] transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <ArrowDownUp className="w-3.5 h-3.5 shrink-0 text-[#526075]" />
                <span className="hidden sm:inline">Stock</span>
              </button>
              <button
                type="button"
                onClick={onOpenCategories}
                aria-label="Categories"
                title="Categories"
                className="min-h-[40px] px-3 rounded-xl border border-slate-900/[0.1] bg-white text-xs sm:text-[13px] font-medium text-[#334155] hover:bg-slate-50 active:scale-[0.985] transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 shrink-0 text-[#526075]" />
                <span className="hidden sm:inline">Categories</span>
              </button>
              <button
                type="button"
                onClick={onOpenAddProduct}
                aria-label="Add Item"
                className="min-h-[40px] px-3 sm:px-3.5 rounded-xl bg-[#0D6E6E] text-white text-xs sm:text-[13px] font-semibold hover:bg-[#0A5A5A] active:scale-[0.985] transition-all flex items-center gap-1.5 whitespace-nowrap shadow-[0_1px_4px_rgba(13,110,110,0.3)] cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Add Item</span>
              </button>
            </div>
          </div>

          {/* Filters & Display Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {brands.length > 0 && (
                <select
                  value={selectedBrand}
                  onChange={(e) => setSelectedBrand(e.target.value)}
                  aria-label="Filter by brand"
                  className="min-h-[34px] px-2.5 text-xs font-medium border border-slate-900/[0.1] rounded-lg bg-white text-[#334155] focus:outline-none focus:ring-2 focus:ring-[#0D6E6E]/25"
                >
                  <option value="all">All Brands</option>
                  {brands.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                  {hasUnbranded && <option value={NO_BRAND}>{NO_BRAND_LABEL}</option>}
                </select>
              )}
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                aria-label="Filter by category"
                className="min-h-[34px] px-2.5 text-xs font-medium border border-slate-900/[0.1] rounded-lg bg-white text-[#334155] focus:outline-none focus:ring-2 focus:ring-[#0D6E6E]/25"
              >
                <option value="all">All Categories</option>
                <option value="uncategorized">Uncategorized</option>
                {categories
                  .filter((c) => c.is_active === 1)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>

              <div className="flex items-center gap-0.5 p-0.5 bg-[#EDF1F6] rounded-lg">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'low', label: 'Low Stock' },
                    { id: 'out', label: 'Out of Stock' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setStockFilter(f.id)}
                    className={`min-h-[28px] px-2.5 rounded-md text-xs font-medium transition-all whitespace-nowrap cursor-pointer ${
                      stockFilter === f.id
                        ? 'bg-white text-[#0B1220] shadow-[0_1px_2px_rgba(11,18,32,0.06)]'
                        : 'text-[#526075] hover:text-[#0B1220]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {brands.length > 0 && (
                <button
                  type="button"
                  onClick={() => setGroupByBrand((v) => !v)}
                  aria-pressed={groupByBrand}
                  className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors flex items-center gap-1.5 ${
                    groupByBrand
                      ? 'bg-[#0D6E6E]/[0.08] border border-[#0D6E6E]/30 text-[#0A5A5A]'
                      : 'bg-white border border-slate-900/[0.1] text-[#526075] hover:bg-slate-50'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Group by Brand</span>
                </button>
              )}

              {inactiveCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowInactive((v) => !v)}
                  className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    showInactive
                      ? 'bg-[#0B1220] text-white'
                      : 'bg-white border border-slate-900/[0.1] text-[#526075] hover:bg-slate-50'
                  }`}
                >
                  Archived ({inactiveCount})
                </button>
              )}
            </div>

            <div className="flex items-center gap-0.5 p-0.5 bg-[#EDF1F6] rounded-lg shrink-0">
              <button
                type="button"
                onClick={() => setDisplayMode('grid')}
                aria-label="Grid view"
                title="Grid view"
                className={`min-w-[32px] min-h-[28px] px-2 rounded-md flex items-center justify-center cursor-pointer transition-all ${
                  displayMode === 'grid'
                    ? 'bg-white text-[#0B1220] shadow-[0_1px_2px_rgba(11,18,32,0.06)]'
                    : 'text-[#526075]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDisplayMode('row')}
                aria-label="Row view"
                title="Row view"
                className={`min-w-[32px] min-h-[28px] px-2 rounded-md flex items-center justify-center cursor-pointer transition-all ${
                  displayMode === 'row'
                    ? 'bg-white text-[#0B1220] shadow-[0_1px_2px_rgba(11,18,32,0.06)]'
                    : 'text-[#526075]'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Stock Warning Banner */}
        {stockWarning && (
          <div
            role="alert"
            className="mx-4 sm:mx-6 mt-3 flex items-center justify-between gap-3 rounded-xl border border-amber-300/80 bg-amber-50 px-3.5 py-2.5 text-xs sm:text-sm text-amber-900"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>{stockWarning}</span>
            </div>
            <button
              type="button"
              onClick={() => setStockWarning(null)}
              aria-label="Dismiss warning"
              className="text-amber-700 hover:text-amber-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Inventory Grid / Row Content */}
        <div className="p-4 sm:p-6 flex-1">
          {products.length === 0 ? (
            <div className="max-w-md mx-auto mt-10 bg-white rounded-2xl border border-slate-900/[0.07] shadow-[0_1px_3px_rgba(11,18,32,0.04)] p-8 text-center">
              <div className="w-12 h-12 rounded-2xl bg-teal-50 text-[#0D6E6E] flex items-center justify-center mx-auto mb-4">
                <PackagePlus className="w-6 h-6" />
              </div>
              <h2 className="font-display text-base font-bold text-[#0B1220]">
                No products in inventory yet
              </h2>
              <p className="mt-1.5 text-[13.5px] text-[#526075] leading-relaxed">
                Add your frozen food items with prices, units, and opening stock to start billing customers.
              </p>
              <button
                type="button"
                onClick={onOpenAddProduct}
                className="mt-5 min-h-[44px] px-5 rounded-xl bg-[#0D6E6E] text-white text-sm font-semibold hover:bg-[#0A5A5A] active:scale-[0.985] transition-all inline-flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add First Product</span>
              </button>
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-900/[0.07] p-8 text-center">
              <p className="text-sm text-[#526075]">
                No items match your current search or filter.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSelectedCategory('all');
                  setSelectedBrand('all');
                  setStockFilter('all');
                }}
                className="mt-3 text-xs font-semibold text-[#0D6E6E] hover:underline cursor-pointer"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="space-y-7">
              {groups.map((group) => (
                <section key={group.key} aria-label={group.title || 'Items'}>
                  {showGroupHeaders && (
                    <div className="flex items-center gap-3 mb-3">
                      <h2 className="font-display text-[13.5px] font-bold text-[#0B1220]">{group.title}</h2>
                      <span className="text-[11px] font-mono text-[#526075] bg-[#EDF1F6] px-2 py-0.5 rounded-full">
                        {group.items.length}
                      </span>
                      <div className="h-px flex-1 bg-gradient-to-r from-slate-200 to-transparent" />
                    </div>
                  )}
                  {displayMode === 'grid' ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 items-start">
                      {group.items.map((p) => (
                        <ProductGridCard
                          key={p.id}
                          product={p}
                          categoryName={p.category_id ? catMap.get(p.category_id) : undefined}
                          inCart={cartQtyMap.get(p.id) ?? 0}
                          onAddToBill={() => handleProductClick(p)}
                          onEdit={() => onOpenEditProduct(p)}
                          onDelete={() => onRequestDelete(p)}
                          onStockHistory={() => onOpenStockManagement('history', p.id)}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="bg-white rounded-2xl border border-slate-900/[0.07] shadow-[0_1px_2px_rgba(11,18,32,0.03)] overflow-hidden divide-y divide-slate-100">
                      {group.items.map((p) => (
                        <ProductListRow
                          key={p.id}
                          product={p}
                          categoryName={p.category_id ? catMap.get(p.category_id) : undefined}
                          inCart={cartQtyMap.get(p.id) ?? 0}
                          onAddToBill={() => handleProductClick(p)}
                          onEdit={() => onOpenEditProduct(p)}
                          onDelete={() => onRequestDelete(p)}
                          onStockHistory={() => onOpenStockManagement('history', p.id)}
                          showBrand={!showGroupHeaders}
                        />
                      ))}
                    </div>
                  )}
                </section>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Desktop Docked Live Bill Rail */}
      <aside className="no-print hidden lg:flex flex-col w-[320px] xl:w-[340px] bg-white border-l border-slate-900/[0.08] shrink-0 sticky top-0 h-screen">
        <div className="h-14 px-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-[#0D6E6E]" />
            <h2 className="font-display text-[14px] font-bold text-[#0B1220]">Current Bill</h2>
          </div>
          {cartItems.length > 0 && (
            <button
              type="button"
              onClick={onClearCart}
              className="text-xs font-medium text-red-700 hover:underline cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3.5">
          {cartItems.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-4 text-[#526075]">
              <div className="w-10 h-10 rounded-xl bg-[#F5F7FA] flex items-center justify-center mb-3 text-slate-400">
                <Receipt className="w-5 h-5" />
              </div>
              <p className="text-[13px] font-medium text-[#334155]">Bill is empty</p>
              <p className="text-xs mt-1 leading-relaxed">
                Click any item card to add it, or hover for 1.2s to see more details.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {cartItems.map((item) => (
                <div key={item.productId} className="py-2.5 first:pt-0 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-[#0B1220] truncate">
                        {item.name}
                      </div>
                      <div className="text-[11px] font-mono text-[#526075]">
                        {formatPkr(item.unitPricePaisa)} / {item.unit}
                      </div>
                    </div>
                    <span className="font-mono text-[13px] font-bold text-[#0B1220] shrink-0">
                      {formatPkr(Math.round(item.unitPricePaisa * item.qty))}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center rounded-lg border border-slate-200 bg-[#F5F7FA] p-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          const next = Math.round((item.qty - 1) * 1000) / 1000;
                          if (next <= 0) onRemoveFromCart(item.productId);
                          else {
                            const err = onUpdateCartQty(item.productId, next);
                            if (err) setStockWarning(err);
                          }
                        }}
                        aria-label="Decrease quantity"
                        className="w-7 h-7 rounded-md flex items-center justify-center text-slate-700 hover:bg-white cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="px-2.5 font-mono text-xs font-semibold text-[#0B1220]">
                        {formatQty(item.qty)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const err = onUpdateCartQty(
                            item.productId,
                            Math.round((item.qty + 1) * 1000) / 1000
                          );
                          if (err) setStockWarning(err);
                        }}
                        aria-label="Increase quantity"
                        className="w-7 h-7 rounded-md flex items-center justify-center text-slate-700 hover:bg-white cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => onRemoveFromCart(item.productId)}
                      aria-label={`Remove ${item.name}`}
                      className="w-7 h-7 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-4 border-t border-slate-100 bg-[#F8FAFC] space-y-3">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-medium text-[#526075]">
              Subtotal ({formatQty(cartSummary.count)} items)
            </span>
            <span className="font-mono text-lg font-bold text-[#0B1220]">
              {formatPkr(cartSummary.totalPaisa)}
            </span>
          </div>
          <button
            type="button"
            disabled={cartItems.length === 0}
            onClick={onGoToBilling}
            className="w-full min-h-[44px] px-4 rounded-xl bg-[#0D6E6E] text-white text-sm font-semibold hover:bg-[#0A5A5A] disabled:opacity-40 active:scale-[0.985] transition-all flex items-center justify-center gap-2 cursor-pointer"
          >
            <span>Checkout &amp; Discounts</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Mobile / Tablet Floating Bill Bar */}
      {cartSummary.count > 0 && (
        <div className="no-print lg:hidden fixed bottom-20 md:bottom-5 right-4 left-4 md:left-auto z-30 md:w-80">
          <button
            type="button"
            onClick={onGoToBilling}
            className="w-full min-h-[48px] px-4 rounded-2xl bg-[#0B1220]/95 backdrop-blur-md text-white shadow-[0_10px_25px_-5px_rgba(11,18,32,0.35)] flex items-center justify-between gap-3 active:scale-[0.985] transition-transform cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Receipt className="w-4 h-4 text-teal-300 shrink-0" />
              <span className="text-sm font-medium truncate">
                Bill ({formatQty(cartSummary.count)} items)
              </span>
            </div>
            <span className="font-mono text-sm font-bold text-teal-300 shrink-0 flex items-center gap-1">
              {formatPkr(cartSummary.totalPaisa)}
              <ArrowRight className="w-4 h-4" />
            </span>
          </button>
        </div>
      )}
    </div>
  );
};
