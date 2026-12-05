import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Banknote,
  Building2,
  CheckCircle2,
  Eye,
  History,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShoppingCart,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import type {
  BillWithItems,
  BusinessSettings,
  CartItem,
  DiscountType,
  PaymentMethod,
  Product,
} from '../shared/types.ts';
import { formatDateTime, formatPkr, formatQty } from '../lib/currency.ts';
import { ReceiptView } from './ReceiptView.tsx';

interface BillingPageProps {
  products: Product[];
  bills: BillWithItems[];
  settings: BusinessSettings;
  cartItems: CartItem[];
  discountType: DiscountType;
  discountValue: number;
  paymentMethod: PaymentMethod;
  onAddToCart: (product: Product) => string | null;
  onUpdateCartQty: (productId: string, qty: number) => string | null;
  onRemoveFromCart: (productId: string) => void;
  onClearCart: () => void;
  onChangeDiscount: (type: DiscountType, value: number) => void;
  onChangePaymentMethod: (method: PaymentMethod) => void;
  onCompleteBill: () => Promise<BillWithItems>;
  onVoidBill: (billId: string, reason: string) => Promise<void>;
  onBackToItems: () => void;
}

export const BillingPage: React.FC<BillingPageProps> = ({
  products,
  bills,
  settings,
  cartItems,
  discountType,
  discountValue,
  paymentMethod,
  onAddToCart,
  onUpdateCartQty,
  onRemoveFromCart,
  onClearCart,
  onChangeDiscount,
  onChangePaymentMethod,
  onCompleteBill,
  onVoidBill,
  onBackToItems,
}) => {
  const [subTab, setSubTab] = useState<'pos' | 'history'>('pos');
  const [quickSearch, setQuickSearch] = useState('');
  const [completedBill, setCompletedBill] = useState<BillWithItems | null>(null);
  const [selectedHistoryBill, setSelectedHistoryBill] = useState<BillWithItems | null>(null);
  const [voidTarget, setVoidTarget] = useState<BillWithItems | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [historySearch, setHistorySearch] = useState('');
  const [historyDate, setHistoryDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const searchResults = useMemo(() => {
    const q = quickSearch.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter(
        (p) =>
          p.is_active === 1 &&
          (p.name.toLowerCase().includes(q) ||
            p.sku.toLowerCase().includes(q) ||
            (p.barcode ?? '').toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [products, quickSearch]);

  const totals = useMemo(() => {
    const subtotalPaisa = cartItems.reduce(
      (sum, item) => sum + Math.round(item.unitPricePaisa * item.qty),
      0
    );
    let discountPaisa = 0;
    const val = Number.isFinite(discountValue) && discountValue >= 0 ? discountValue : 0;
    if (discountType === 'fixed') {
      discountPaisa = Math.round(val * 100);
    } else if (discountType === 'percent') {
      discountPaisa = Math.round((subtotalPaisa * Math.min(100, val)) / 100);
    }
    if (discountPaisa > subtotalPaisa) discountPaisa = subtotalPaisa;
    const finalTotalPaisa = Math.max(0, subtotalPaisa - discountPaisa);
    return { subtotalPaisa, discountPaisa, finalTotalPaisa };
  }, [cartItems, discountType, discountValue]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return bills.filter((b) => {
      if (q && !b.receipt_number.toLowerCase().includes(q)) return false;
      if (historyDate && !b.created_at.startsWith(historyDate)) return false;
      return true;
    });
  }, [bills, historySearch, historyDate]);

  const handleQuickAdd = (product: Product) => {
    const err = onAddToCart(product);
    if (err) setError(err);
    else {
      setError(null);
      setQuickSearch('');
    }
  };

  const handleCheckout = async () => {
    setError(null);
    if (cartItems.length === 0) {
      setError('Add at least one item to complete a bill.');
      return;
    }
    setBusy(true);
    try {
      const saved = await onCompleteBill();
      setCompletedBill(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete bill.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget || !voidReason.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onVoidBill(voidTarget.id, voidReason.trim());
      if (selectedHistoryBill?.id === voidTarget.id) {
        setSelectedHistoryBill(null);
      }
      setVoidTarget(null);
      setVoidReason('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to void bill.');
    } finally {
      setBusy(false);
    }
  };

  // Completed Bill Screen
  if (completedBill) {
    return (
      <div className="flex-1 p-4 sm:p-6 pb-24 md:pb-8 max-w-2xl mx-auto w-full space-y-5">
        <div className="no-print bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Bill Completed — {completedBill.receipt_number}
              </h2>
              <p className="text-xs text-slate-500">
                Saved locally and inventory deducted
                {completedBill.pending_sync ? ' · Queued for server sync' : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[44px] px-4 rounded-lg bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 flex items-center gap-2 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Print Receipt</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCompletedBill(null);
                onBackToItems();
              }}
              className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Items</span>
            </button>
          </div>
        </div>

        <ReceiptView bill={completedBill} settings={settings} />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-w-0 pb-24 md:pb-8">
      {/* Billing Header & Sub-Tabs */}
      <div className="no-print bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('pos')}
            className={`min-h-[34px] px-3.5 rounded-md text-xs sm:text-sm font-medium flex items-center gap-1.5 cursor-pointer ${
              subTab === 'pos' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <ShoppingCart className="w-4 h-4" />
            <span>Active Bill ({cartItems.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`min-h-[34px] px-3.5 rounded-md text-xs sm:text-sm font-medium flex items-center gap-1.5 cursor-pointer ${
              subTab === 'history' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <History className="w-4 h-4" />
            <span>Bill History ({bills.length})</span>
          </button>
        </div>

        {subTab === 'pos' && cartItems.length > 0 && (
          <button
            type="button"
            onClick={onClearCart}
            className="text-xs font-medium text-red-700 hover:text-red-800 cursor-pointer"
          >
            Clear Cart
          </button>
        )}
      </div>

      {subTab === 'pos' ? (
        <div className="no-print p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Product Search + Cart Items */}
          <div className="lg:col-span-7 xl:col-span-8 space-y-4">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={quickSearch}
                onChange={(e) => setQuickSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchResults.length > 0) {
                    e.preventDefault();
                    handleQuickAdd(searchResults[0]);
                  }
                }}
                placeholder="Search product by name, SKU, or barcode to add..."
                className="w-full min-h-[44px] pl-9 pr-3 text-sm border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              {searchResults.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1 z-20 bg-white border border-slate-200 rounded-xl shadow-lg divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {searchResults.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleQuickAdd(p)}
                      className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-teal-50/70 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 truncate">{p.name}</div>
                        <div className="text-xs text-slate-500 font-mono">
                          {p.sku} · Stock: {formatQty(p.current_qty)} {p.unit}
                        </div>
                      </div>
                      <div className="font-mono text-sm font-bold text-teal-800 shrink-0">
                        {formatPkr(p.selling_price_paisa)}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {error && (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs sm:text-sm text-red-700">
                {error}
              </div>
            )}

            {cartItems.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
                <p className="text-sm text-slate-600">
                  No items in the active bill yet. Search above or select products from Items.
                </p>
                <button
                  type="button"
                  onClick={onBackToItems}
                  className="mt-4 min-h-[40px] px-4 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Browse Items
                </button>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-200">
                {cartItems.map((item) => {
                  const lineTotal = Math.round(item.unitPricePaisa * item.qty);
                  return (
                    <div
                      key={item.productId}
                      className="p-3.5 sm:px-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-slate-900 truncate">
                          {item.name}
                        </div>
                        <div className="text-xs text-slate-500 font-mono">
                          {formatPkr(item.unitPricePaisa)} / {item.unit}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const next = Math.round((item.qty - 1) * 1000) / 1000;
                            if (next <= 0) onRemoveFromCart(item.productId);
                            else {
                              const err = onUpdateCartQty(item.productId, next);
                              if (err) setError(err);
                            }
                          }}
                          aria-label="Decrease quantity"
                          className="w-9 h-9 rounded-lg border border-slate-300 flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          step="any"
                          min="0.001"
                          value={item.qty}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v) && v > 0) {
                              const err = onUpdateCartQty(item.productId, v);
                              setError(err);
                            }
                          }}
                          aria-label={`Quantity for ${item.name}`}
                          className="w-16 h-9 text-center font-mono text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const err = onUpdateCartQty(
                              item.productId,
                              Math.round((item.qty + 1) * 1000) / 1000
                            );
                            if (err) setError(err);
                          }}
                          aria-label="Increase quantity"
                          className="w-9 h-9 rounded-lg border border-slate-300 flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-3 shrink-0 ml-auto sm:ml-0">
                        <span className="font-mono text-sm font-bold text-slate-900 min-w-[84px] text-right">
                          {formatPkr(lineTotal)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onRemoveFromCart(item.productId)}
                          aria-label={`Remove ${item.name}`}
                          className="w-9 h-9 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Discount, Payment Method, Totals & Checkout */}
          <div className="lg:col-span-5 xl:col-span-4 bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
            <div>
              <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2.5">
                Discount
              </h3>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg mb-2.5">
                {(
                  [
                    { id: 'none', label: 'None' },
                    { id: 'fixed', label: 'Fixed PKR' },
                    { id: 'percent', label: 'Percent %' },
                  ] as const
                ).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onChangeDiscount(d.id, d.id === 'none' ? 0 : discountValue)}
                    className={`min-h-[34px] rounded-md text-xs font-medium cursor-pointer ${
                      discountType === d.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
              {discountType !== 'none' && (
                <input
                  type="number"
                  min="0"
                  max={discountType === 'percent' ? 100 : undefined}
                  step="0.01"
                  value={discountValue || ''}
                  onChange={(e) => {
                    const v = Math.max(0, Number(e.target.value || 0));
                    onChangeDiscount(
                      discountType,
                      discountType === 'percent' ? Math.min(100, v) : v
                    );
                  }}
                  placeholder={discountType === 'percent' ? 'Discount % (0-100)' : 'Discount amount in PKR'}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              )}
            </div>

            <div>
              <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2.5">
                Payment Method
              </h3>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'cash', label: 'Cash', icon: Banknote },
                    { id: 'bank_transfer', label: 'Bank', icon: Building2 },
                    { id: 'other', label: 'Other', icon: Wallet },
                  ] as const
                ).map((m) => {
                  const Icon = m.icon;
                  const active = paymentMethod === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onChangePaymentMethod(m.id)}
                      className={`min-h-[44px] px-2 rounded-xl border text-xs font-medium flex flex-col items-center justify-center gap-1 cursor-pointer ${
                        active
                          ? 'border-teal-700 bg-teal-50 text-teal-800'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 space-y-2 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-mono">{formatPkr(totals.subtotalPaisa)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Discount</span>
                <span className="font-mono">-{formatPkr(totals.discountPaisa)}</span>
              </div>
              <div className="flex justify-between text-lg font-bold text-slate-900 pt-2 border-t border-slate-200">
                <span>Payable</span>
                <span className="font-mono text-teal-800">{formatPkr(totals.finalTotalPaisa)}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={busy || cartItems.length === 0}
              onClick={handleCheckout}
              className="w-full min-h-[48px] rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {busy ? 'Completing Bill...' : `Complete Bill · ${formatPkr(totals.finalTotalPaisa)}`}
            </button>
          </div>
        </div>
      ) : (
        /* Bill History Tab */
        <div className="p-4 sm:p-6 space-y-4">
          <div className="no-print flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search receipt number..."
                className="w-full min-h-[40px] pl-9 pr-3 text-sm border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <input
              type="date"
              value={historyDate}
              onChange={(e) => setHistoryDate(e.target.value)}
              aria-label="Filter bills by date"
              className="min-h-[40px] px-3 text-sm border border-slate-300 rounded-lg bg-white"
            />
            {historyDate && (
              <button
                type="button"
                onClick={() => setHistoryDate('')}
                className="text-xs font-medium text-teal-700 cursor-pointer"
              >
                Clear date
              </button>
            )}
          </div>

          {filteredHistory.length === 0 ? (
            <div className="no-print bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              No receipts found matching your criteria.
            </div>
          ) : (
            <div className="no-print bg-white border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Receipt #</th>
                    <th className="py-3 px-4 font-semibold">Date & Time</th>
                    <th className="py-3 px-4 font-semibold">Items</th>
                    <th className="py-3 px-4 font-semibold">Payment</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Total</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredHistory.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {b.receipt_number}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {formatDateTime(b.created_at)}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {b.items.length} line{b.items.length === 1 ? '' : 's'}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 capitalize">
                        {b.payment_method.replace('_', ' ')}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span
                          className={
                            b.status === 'voided'
                              ? 'text-red-700 font-semibold'
                              : b.pending_sync
                                ? 'text-amber-700 font-medium'
                                : 'text-emerald-700 font-medium'
                          }
                        >
                          {b.status === 'voided'
                            ? 'Voided'
                            : b.pending_sync
                              ? 'Completed · Pending Sync'
                              : 'Completed'}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-sm font-bold text-slate-900 text-right whitespace-nowrap">
                        {formatPkr(b.total_paisa)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSelectedHistoryBill(b)}
                            title="Open & Print Receipt"
                            className="min-w-[36px] min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Receipt</span>
                          </button>
                          {b.status === 'completed' && (
                            <button
                              type="button"
                              onClick={() => {
                                setVoidTarget(b);
                                setVoidReason('');
                              }}
                              title="Void Bill"
                              className="min-w-[36px] min-h-[36px] px-2.5 rounded-lg border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Void</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Receipt Preview / Reprint Modal */}
          {selectedHistoryBill && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 print:static print:bg-transparent print:p-0">
              <div className="w-full max-w-md bg-slate-50 border border-slate-200 rounded-2xl overflow-hidden shadow-xl max-h-[90vh] flex flex-col print:border-none print:shadow-none print:bg-white print:max-h-none">
                <div className="no-print px-4 py-3 bg-white border-b border-slate-200 flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900 font-mono">
                    {selectedHistoryBill.receipt_number}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="min-h-[36px] px-3 rounded-lg bg-teal-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedHistoryBill(null)}
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="p-4 overflow-y-auto print:p-0">
                  <ReceiptView bill={selectedHistoryBill} settings={settings} />
                  {selectedHistoryBill.void_record && (
                    <div className="no-print mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                      Void Reason: {selectedHistoryBill.void_record.reason} (
                      {formatDateTime(selectedHistoryBill.void_record.created_at)})
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Void Confirmation Modal */}
          {voidTarget && (
            <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
              <form
                onSubmit={handleConfirmVoid}
                className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-5 shadow-xl space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold text-slate-900">
                    Void Bill {voidTarget.receipt_number}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setVoidTarget(null)}
                    className="text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-xs text-slate-600">
                  Voiding creates an immutable reversal transaction and restores all sold quantities back to inventory.
                </p>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Void Reason *
                  </label>
                  <input
                    type="text"
                    value={voidReason}
                    onChange={(e) => setVoidReason(e.target.value)}
                    placeholder="e.g. Wrong item billed / Customer cancelled"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    required
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setVoidTarget(null)}
                    className="min-h-[40px] px-4 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy || !voidReason.trim()}
                    className="min-h-[40px] px-4 rounded-lg bg-red-700 text-white text-xs font-semibold hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                  >
                    {busy ? 'Voiding...' : 'Confirm Void & Restore Stock'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
