import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  Edit3,
  FolderOpen,
  LayoutGrid,
  List,
  PackagePlus,
  Plus,
  Receipt,
  Search,
  Snowflake,
  X,
} from 'lucide-react';
import type {
  BusinessSettings,
  CartItem,
  Category,
  InventoryDisplayMode,
  Product,
} from '../shared/types.ts';
import { formatPkr, formatQty } from '../lib/currency.ts';

interface ItemsPageProps {
  products: Product[];
  categories: Category[];
  settings: BusinessSettings;
  cartItems: CartItem[];
  onAddToCart: (product: Product) => string | null;
  onOpenAddProduct: () => void;
  onOpenEditProduct: (product: Product) => void;
  onOpenCategories: () => void;
  onOpenStockManagement: (tab?: 'receive' | 'adjust' | 'history', productId?: string) => void;
  onGoToBilling: () => void;
}

type StockFilter = 'all' | 'low' | 'out';

export const ItemsPage: React.FC<ItemsPageProps> = ({
  products,
  categories,
  settings,
  cartItems,
  onAddToCart,
  onOpenAddProduct,
  onOpenEditProduct,
  onOpenCategories,
  onOpenStockManagement,
  onGoToBilling,
}) => {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');
  const [showInactive, setShowInactive] = useState(false);
  const [displayMode, setDisplayMode] = useState<InventoryDisplayMode>(
    settings.default_display_mode || 'grid'
  );
  const [stockWarning, setStockWarning] = useState<string | null>(null);

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const cartQtyMap = useMemo(
    () => new Map(cartItems.map((c) => [c.productId, c.qty])),
    [cartItems]
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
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

      if (stockFilter === 'out' && p.current_qty > 0) return false;
      if (stockFilter === 'low' && (p.current_qty <= 0 || p.current_qty > p.low_stock_threshold)) {
        return false;
      }

      if (q) {
        const nameMatch = p.name.toLowerCase().includes(q);
        const skuMatch = p.sku.toLowerCase().includes(q);
        const barcodeMatch = (p.barcode ?? '').toLowerCase().includes(q);
        if (!nameMatch && !skuMatch && !barcodeMatch) return false;
      }

      return true;
    });
  }, [products, search, selectedCategory, stockFilter, showInactive]);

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
      setStockWarning(`"${product.name}" is deactivated. Reactivate it in Edit Product to sell.`);
      return;
    }
    const err = onAddToCart(product);
    if (err) {
      setStockWarning(err);
    } else {
      setStockWarning(null);
    }
  };

  const renderThumbnail = (p: Product, size: 'sm' | 'lg') => {
    const dim = size === 'lg' ? 'w-12 h-12 text-sm' : 'w-10 h-10 text-xs';
    if (p.display_mode === 'image' && p.image_url) {
      return (
        <img
          src={p.image_url}
          alt={p.name}
          referrerPolicy="no-referrer"
          className={`${dim} rounded-lg object-cover border border-slate-200 shrink-0`}
        />
      );
    }
    if (p.display_mode === 'icon') {
      return (
        <div
          className={`${dim} rounded-lg bg-slate-100 border border-slate-200 text-slate-600 flex items-center justify-center shrink-0`}
        >
          <Snowflake className={size === 'lg' ? 'w-5 h-5' : 'w-4 h-4'} />
        </div>
      );
    }
    return (
      <div
        className={`${dim} rounded-lg bg-teal-50 border border-teal-200/80 text-teal-800 font-display font-bold flex items-center justify-center shrink-0`}
      >
        {p.icon_or_initials || p.name.slice(0, 2).toUpperCase()}
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 pb-24 md:pb-8">
      {/* Top Toolbar */}
      <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-xl">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search items by name, SKU, or barcode..."
              aria-label="Search inventory"
              className="w-full min-h-[42px] pl-9 pr-8 text-sm border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={() => onOpenStockManagement('receive')}
              className="min-h-[42px] px-3 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ArrowDownUp className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Stock</span>
            </button>
            <button
              type="button"
              onClick={onOpenCategories}
              className="min-h-[42px] px-3 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <FolderOpen className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Categories</span>
            </button>
            <button
              type="button"
              onClick={onOpenAddProduct}
              className="min-h-[42px] px-4 rounded-lg bg-teal-700 text-white text-xs sm:text-sm font-semibold hover:bg-teal-800 flex items-center gap-1.5 whitespace-nowrap shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Add Item</span>
            </button>
          </div>
        </div>

        {/* Filters & Display Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              aria-label="Filter by category"
              className="min-h-[38px] px-3 text-xs sm:text-sm border border-slate-300 rounded-lg bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-600"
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

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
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
                  className={`min-h-[30px] px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    stockFilter === f.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {inactiveCount > 0 && (
              <button
                type="button"
                onClick={() => setShowInactive((v) => !v)}
                className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap cursor-pointer ${
                  showInactive
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                Archived ({inactiveCount})
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
            <button
              type="button"
              onClick={() => setDisplayMode('grid')}
              aria-label="Grid view"
              title="Grid view"
              className={`min-w-[34px] min-h-[30px] px-2 rounded-md flex items-center justify-center cursor-pointer ${
                displayMode === 'grid' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setDisplayMode('row')}
              aria-label="Row view"
              title="Row view"
              className={`min-w-[34px] min-h-[30px] px-2 rounded-md flex items-center justify-center cursor-pointer ${
                displayMode === 'row' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
              }`}
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Stock Warning Banner */}
      {stockWarning && (
        <div
          role="alert"
          className="mx-4 sm:mx-6 mt-3 flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs sm:text-sm text-amber-900"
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

      {/* Main Content */}
      <div className="p-4 sm:p-6 flex-1">
        {products.length === 0 ? (
          <div className="max-w-md mx-auto mt-10 bg-white border border-slate-200 rounded-2xl p-8 text-center">
            <div className="w-12 h-12 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center mx-auto mb-4">
              <PackagePlus className="w-6 h-6" />
            </div>
            <h2 className="text-base font-bold text-slate-900">Your inventory is empty</h2>
            <p className="mt-1.5 text-sm text-slate-500">
              Add your frozen food items with prices, units, and opening stock to start billing customers.
            </p>
            <button
              type="button"
              onClick={onOpenAddProduct}
              className="mt-5 min-h-[44px] px-5 rounded-lg bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add First Product</span>
            </button>
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
            <p className="text-sm text-slate-600">No items match your current search or filter.</p>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setSelectedCategory('all');
                setStockFilter('all');
              }}
              className="mt-3 text-xs font-semibold text-teal-700 hover:text-teal-800 cursor-pointer"
            >
              Clear filters
            </button>
          </div>
        ) : displayMode === 'grid' ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
            {filteredProducts.map((p) => {
              const inCart = cartQtyMap.get(p.id) ?? 0;
              const isOut = p.current_qty <= 0;
              const isLow = !isOut && p.current_qty <= p.low_stock_threshold;
              const catName = p.category_id ? catMap.get(p.category_id) : undefined;

              return (
                <div
                  key={p.id}
                  className={`group relative bg-white border rounded-xl p-3.5 flex flex-col justify-between transition-colors ${
                    p.is_active === 0
                      ? 'border-slate-200 opacity-65'
                      : inCart > 0
                        ? 'border-teal-600 ring-1 ring-teal-600/20'
                        : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleProductClick(p)}
                    className="text-left flex-1 flex flex-col cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2 mb-2.5">
                      {renderThumbnail(p, 'lg')}
                      {inCart > 0 && (
                        <span className="font-mono text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-md">
                          {formatQty(inCart)} in bill
                        </span>
                      )}
                    </div>

                    <h3 className="text-sm font-semibold text-slate-900 line-clamp-2 leading-snug">
                      {p.name}
                    </h3>
                    <div className="mt-1 text-xs text-slate-500 truncate">
                      {catName || 'Uncategorized'} · {p.sku}
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-baseline justify-between gap-2">
                      <span className="font-mono text-sm font-bold text-slate-900">
                        {formatPkr(p.selling_price_paisa)}
                      </span>
                      <span
                        className={`text-xs font-mono ${
                          isOut
                            ? 'text-red-700 font-semibold'
                            : isLow
                              ? 'text-amber-700 font-semibold'
                              : 'text-slate-600'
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
                          {p.is_active === 0
                            ? 'Inactive'
                            : isOut
                              ? 'Out of stock'
                              : 'Low stock'}
                        </span>
                      </div>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenEditProduct(p);
                    }}
                    aria-label={`Edit ${p.name}`}
                    title="Edit product"
                    className="absolute top-2.5 right-2.5 min-w-[32px] min-h-[32px] rounded-lg bg-white/90 border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
            {filteredProducts.map((p) => {
              const inCart = cartQtyMap.get(p.id) ?? 0;
              const isOut = p.current_qty <= 0;
              const isLow = !isOut && p.current_qty <= p.low_stock_threshold;
              const catName = p.category_id ? catMap.get(p.category_id) : undefined;

              return (
                <div
                  key={p.id}
                  className={`flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50/80 transition-colors ${
                    p.is_active === 0 ? 'opacity-65' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleProductClick(p)}
                    className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
                  >
                    {renderThumbnail(p, 'sm')}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {p.name}
                        </span>
                        {inCart > 0 && (
                          <span className="text-xs font-mono font-semibold text-teal-700 shrink-0">
                            ({formatQty(inCart)} in bill)
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 truncate mt-0.5">
                        {catName || 'Uncategorized'} · {p.sku}
                        {isOut && ' · Out of stock'}
                        {isLow && ' · Low stock'}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono text-sm font-bold text-slate-900">
                        {formatPkr(p.selling_price_paisa)}
                      </div>
                      <div
                        className={`text-xs font-mono ${
                          isOut ? 'text-red-700 font-semibold' : isLow ? 'text-amber-700 font-semibold' : 'text-slate-600'
                        }`}
                      >
                        {formatQty(p.current_qty)} {p.unit}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenEditProduct(p)}
                    aria-label={`Edit ${p.name}`}
                    className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-100 shrink-0 cursor-pointer"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Persistent Active Bill Quick Bar */}
      {cartSummary.count > 0 && (
        <div className="no-print fixed bottom-20 md:bottom-5 right-4 left-4 md:left-auto z-30 md:w-80">
          <button
            type="button"
            onClick={onGoToBilling}
            className="w-full min-h-[48px] px-4 rounded-xl bg-slate-900 text-white shadow-lg flex items-center justify-between gap-3 hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Receipt className="w-4 h-4 text-teal-400 shrink-0" />
              <span className="text-sm font-medium truncate">
                Active Bill ({formatQty(cartSummary.count)} items)
              </span>
            </div>
            <span className="font-mono text-sm font-bold text-teal-300 shrink-0">
              {formatPkr(cartSummary.totalPaisa)} →
            </span>
          </button>
        </div>
      )}
    </div>
  );
};
