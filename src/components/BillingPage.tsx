import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Banknote,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  Eye,
  History,
  Info,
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
import {
  buildPlainReceiptText,
  downloadReceiptHtml,
  triggerBrowserPrint,
} from '../lib/printReceipt.ts';
import { matchesTextQuery, searchProducts } from '../lib/searchMatch.ts';
import { useDwellExpand } from '../hooks/useDwellExpand.ts';
import { ExpandableDrawer } from './ExpandableDrawer.tsx';
import { productLabel } from '../shared/productLabel.ts';
import { ReceiptView } from './ReceiptView.tsx';
import { ModalFrame } from './ModalFrame.tsx';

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

const ExpandableCartRow: React.FC<{
  item: CartItem;
  onUpdateQty: (qty: number) => void;
  onRemove: () => void;
}> = ({ item, onUpdateQty, onRemove }) => {
  const { expanded, pinned, togglePin, bindHover } = useDwellExpand(1200);
  const lineTotal = Math.round(item.unitPricePaisa * item.qty);
  const remainingAfter = Math.round((item.availableQty - item.qty) * 1000) / 1000;

  return (
    <div {...bindHover} className="p-3.5 sm:px-4 transition-colors hover:bg-slate-50/50">
      <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={togglePin}
          className="min-w-0 flex-1 text-left cursor-pointer group"
          title="Click or hover to inspect item details"
        >
          <div className="flex items-center gap-1.5">
            <span className="text-[14px] font-semibold text-[#0B1220] truncate">
              {item.name}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
                expanded ? 'rotate-180 text-[#0D6E6E]' : 'group-hover:text-slate-600'
              }`}
            />
          </div>
          <div className="text-xs text-[#526075] font-mono mt-0.5">
            {formatPkr(item.unitPricePaisa)} / {item.unit}
          </div>
        </button>

        <div className="inline-flex items-center rounded-xl border border-slate-200 bg-[#F5F7FA] p-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onUpdateQty(Math.round((item.qty - 1) * 1000) / 1000)}
            aria-label="Decrease quantity"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#334155] hover:bg-white transition-colors cursor-pointer"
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
              if (Number.isFinite(v) && v > 0) onUpdateQty(v);
            }}
            aria-label={`Quantity for ${item.name}`}
            className="w-14 h-8 text-center font-mono text-[13px] font-semibold text-[#0B1220] bg-transparent focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D6E6E]/25 rounded-md"
          />
          <button
            type="button"
            onClick={() => onUpdateQty(Math.round((item.qty + 1) * 1000) / 1000)}
            aria-label="Increase quantity"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#334155] hover:bg-white transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 ml-auto sm:ml-0">
          <span className="font-mono text-[14px] font-bold text-[#0B1220] min-w-[84px] text-right">
            {formatPkr(lineTotal)}
          </span>
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${item.name}`}
            className="w-8 h-8 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 flex items-center justify-center transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      <ExpandableDrawer expanded={expanded}>
        <div className="mt-2.5 pt-2.5 border-t border-slate-100 grid grid-cols-3 gap-2 text-[11px] bg-[#F8FAFC] rounded-xl p-2.5">
          <div>
            <span className="text-[#526075] block">SKU</span>
            <span className="font-mono font-semibold text-[#0B1220]">{item.sku}</span>
          </div>
          <div>
            <span className="text-[#526075] block">In Stock</span>
            <span className="font-mono font-semibold text-[#0B1220]">
              {formatQty(item.availableQty)} {item.unit}
            </span>
          </div>
          <div>
            <span className="text-[#526075] block">After Bill</span>
            <span
              className={`font-mono font-semibold ${
                remainingAfter < 0 ? 'text-red-700' : 'text-[#0B1220]'
              }`}
            >
              {formatQty(remainingAfter)} {item.unit}
            </span>
          </div>
          {pinned && (
            <div className="col-span-3 text-[11px] text-[#526075]">
              Click item name again to collapse.
            </div>
          )}
        </div>
      </ExpandableDrawer>
    </div>
  );
};

const ExpandableBillHistoryRow: React.FC<{
  bill: BillWithItems;
  onOpenReceipt: () => void;
  onRequestVoid: () => void;
}> = ({ bill, onOpenReceipt, onRequestVoid }) => {
  const { expanded, togglePin, bindHover } = useDwellExpand(1200);

  return (
    <div {...bindHover} className="transition-colors hover:bg-slate-50/70">
      <div
        onClick={togglePin}
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            togglePin();
          }
        }}
        className="px-4 py-3 grid grid-cols-12 items-center gap-2 text-sm cursor-pointer"
      >
        <div className="col-span-5 sm:col-span-3 flex items-center gap-2 min-w-0">
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
              expanded ? 'rotate-180 text-[#0D6E6E]' : ''
            }`}
          />
          <div className="min-w-0">
            <div className="font-mono text-xs font-semibold text-[#0B1220] truncate">
              {bill.receipt_number}
            </div>
            <div className="text-[11px] text-[#526075] sm:hidden truncate">
              {formatDateTime(bill.created_at)}
            </div>
          </div>
        </div>

        <div className="hidden sm:block sm:col-span-3 text-xs text-[#526075] whitespace-nowrap">
          {formatDateTime(bill.created_at)}
        </div>

        <div className="hidden md:block md:col-span-2 text-xs text-[#334155] capitalize">
          {bill.items.length} line{bill.items.length === 1 ? '' : 's'} ·{' '}
          {bill.payment_method.replace('_', ' ')}
        </div>

        <div className="col-span-3 sm:col-span-2 text-xs">
          <span
            className={
              bill.status === 'voided'
                ? 'text-red-700 font-semibold'
                : bill.pending_sync
                  ? 'text-amber-700 font-medium'
                  : 'text-emerald-700 font-medium'
            }
          >
            {bill.status === 'voided'
              ? 'Voided'
              : bill.pending_sync
                ? 'Pending Sync'
                : 'Completed'}
          </span>
        </div>

        <div className="col-span-4 sm:col-span-4 md:col-span-2 flex items-center justify-end gap-2">
          <span className="font-mono text-[13.5px] font-bold text-[#0B1220] whitespace-nowrap">
            {formatPkr(bill.total_paisa)}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenReceipt();
            }}
            title="Open & Print Receipt"
            aria-label="Open and print receipt"
            className="min-h-[32px] px-2.5 rounded-lg border border-slate-900/[0.1] bg-white text-xs font-medium text-[#334155] hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Eye className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Receipt</span>
          </button>
        </div>
      </div>

      <ExpandableDrawer expanded={expanded}>
        <div className="px-4 pb-3.5 pt-1">
          <div className="rounded-xl bg-[#F5F7FA] border border-slate-900/[0.06] p-3.5 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[#526075]">
              <span>
                Payment:{' '}
                <strong className="text-[#0B1220] capitalize">
                  {bill.payment_method.replace('_', ' ')}
                </strong>
                {' · '}
                {formatDateTime(bill.created_at)}
              </span>
              <span>
                Subtotal {formatPkr(bill.subtotal_paisa)}
                {bill.discount_paisa > 0 ? ` · Discount -${formatPkr(bill.discount_paisa)}` : ''}
              </span>
            </div>

            <div className="divide-y divide-slate-200/70 bg-white rounded-lg border border-slate-900/[0.05] px-3">
              {bill.items.map((it) => (
                <div key={it.id} className="py-1.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="font-medium text-[#0B1220]">{it.product_name_snapshot}</span>
                    <span className="text-[#526075] font-mono ml-2">
                      {formatQty(it.qty)} {it.unit_snapshot} × {formatPkr(it.unit_price_paisa)}
                    </span>
                  </div>
                  <span className="font-mono font-semibold text-[#0B1220] shrink-0">
                    {formatPkr(it.line_total_paisa)}
                  </span>
                </div>
              ))}
            </div>

            {bill.void_record && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-red-800">
                Voided: {bill.void_record.reason} ({formatDateTime(bill.void_record.created_at)})
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-0.5">
              <button
                type="button"
                onClick={onOpenReceipt}
                className="min-h-[34px] px-3 rounded-lg bg-[#0D6E6E] text-white font-semibold hover:bg-[#0A5A5A] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print / Save Receipt</span>
              </button>
              {bill.status === 'completed' && (
                <button
                  type="button"
                  onClick={onRequestVoid}
                  className="min-h-[34px] px-3 rounded-lg border border-red-200 bg-white text-red-700 font-medium hover:bg-red-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Void Bill</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </ExpandableDrawer>
    </div>
  );
};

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
  const [printNotice, setPrintNotice] = useState<string | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);

  const searchResults = useMemo(() => {
    if (!quickSearch.trim()) return [];
    return searchProducts(products, quickSearch, [], false)
      .slice(0, 8)
      .map((m) => m.product);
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
    return bills.filter((b) => {
      if (
        historySearch.trim() &&
        !matchesTextQuery(
          [
            b.receipt_number,
            b.payment_method.replace('_', ' '),
            b.status,
            ...b.items.map((it) => it.product_name_snapshot),
          ],
          historySearch
        )
      ) {
        return false;
      }
      if (!historySearch.trim() && historyDate && !b.created_at.startsWith(historyDate)) {
        return false;
      }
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
    setPrintNotice(null);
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

  const handlePrintReceipt = async () => {
    setPrintNotice(null);
    const res = await triggerBrowserPrint();
    if (!res.triggered && res.inIframe) {
      setPrintNotice(
        'This embedded preview frame blocks browser print dialogs. Open the app directly in a browser tab or installed PWA to print to your thermal/A4 printer, or click Save Receipt to download a printable HTML receipt.'
      );
    }
  };

  const handleCopyReceipt = async (bill: BillWithItems) => {
    try {
      await navigator.clipboard.writeText(buildPlainReceiptText(bill, settings));
      setCopiedReceipt(true);
      setTimeout(() => setCopiedReceipt(false), 2000);
    } catch {
      setPrintNotice('Clipboard access unavailable; use Save Receipt instead.');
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
      <div className="flex-1 p-4 sm:p-6 pb-24 md:pb-8 max-w-2xl mx-auto w-full space-y-4">
        <div className="no-print bg-white border border-slate-900/[0.07] shadow-[0_1px_2px_rgba(11,18,32,0.03)] rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/70 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-[#0B1220]">
                Bill Completed — {completedBill.receipt_number}
              </h2>
              <p className="text-xs text-[#526075] mt-0.5">
                Sale saved and stock updated
                {completedBill.pending_sync ? ' · Will sync to the server when online' : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrintReceipt}
              className="min-h-[42px] px-4 rounded-xl bg-[#0D6E6E] text-white text-sm font-semibold hover:bg-[#0A5A5A] active:scale-[0.985] transition-all flex items-center gap-2 shadow-[0_1px_4px_rgba(13,110,110,0.3)] cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Print Receipt</span>
            </button>
            <button
              type="button"
              onClick={() => downloadReceiptHtml(completedBill, settings)}
              className="min-h-[42px] px-3.5 rounded-xl border border-slate-900/[0.1] bg-white text-xs sm:text-sm font-medium text-[#334155] hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Save Receipt</span>
            </button>
            <button
              type="button"
              onClick={() => handleCopyReceipt(completedBill)}
              className="min-h-[42px] px-3 rounded-xl border border-slate-900/[0.1] bg-white text-xs sm:text-sm font-medium text-[#334155] hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
            >
              {copiedReceipt ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
              <span>{copiedReceipt ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCompletedBill(null);
                setPrintNotice(null);
                onBackToItems();
              }}
              className="min-h-[42px] px-3.5 rounded-xl border border-slate-900/[0.1] bg-white text-sm font-medium text-[#334155] hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Items</span>
            </button>
          </div>
        </div>

        {printNotice && (
          <div className="no-print rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
            <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span className="leading-relaxed">{printNotice}</span>
          </div>
        )}

        <ReceiptView bill={completedBill} settings={settings} />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-w-0 pb-24 md:pb-8">
      {/* Frosted Billing Header & Sub-Tabs */}
      <div className="no-print sticky top-[48px] md:top-0 z-20 bg-white/85 backdrop-blur-xl border-b border-slate-900/[0.07] px-4 sm:px-[max(1.5rem,calc((100%_-_72rem)/2_+_1.5rem))] py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-0.5 p-0.5 bg-[#EDF1F6] rounded-xl">
          <button
            type="button"
            onClick={() => setSubTab('pos')}
            className={`min-h-[34px] px-3.5 rounded-[10px] text-xs sm:text-[13px] font-medium flex items-center gap-1.5 transition-all cursor-pointer ${
              subTab === 'pos'
                ? 'bg-white text-[#0B1220] shadow-[0_1px_2px_rgba(11,18,32,0.06)]'
                : 'text-[#526075] hover:text-[#0B1220]'
            }`}
          >
            <ShoppingCart className="w-3.5 h-3.5" />
            <span>Active Bill ({cartItems.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`min-h-[34px] px-3.5 rounded-[10px] text-xs sm:text-[13px] font-medium flex items-center gap-1.5 transition-all cursor-pointer ${
              subTab === 'history'
                ? 'bg-white text-[#0B1220] shadow-[0_1px_2px_rgba(11,18,32,0.06)]'
                : 'text-[#526075] hover:text-[#0B1220]'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Bill History ({bills.length})</span>
          </button>
        </div>

        {subTab === 'pos' && cartItems.length > 0 && (
          <button
            type="button"
            onClick={onClearCart}
            className="text-xs font-medium text-red-700 hover:underline cursor-pointer"
          >
            Clear Cart
          </button>
        )}
      </div>

      {subTab === 'pos' ? (
        <div className="no-print p-4 sm:p-6 max-w-6xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Product Search + Cart Items */}
          <div className="lg:col-span-7 xl:col-span-8 space-y-4">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                placeholder="Search by name, brand, size, SKU or barcode to add..."
                aria-label="Quick add product to bill"
                className="w-full min-h-[44px] pl-10 pr-4 text-[14px] border border-slate-900/[0.1] rounded-xl bg-white text-[#0B1220] placeholder:text-slate-400 shadow-[0_1px_2px_rgba(11,18,32,0.03)] focus:outline-none focus:ring-3 focus:ring-[#0D6E6E]/15 focus:border-[#0D6E6E] transition-all"
              />
              {quickSearch.trim().length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1.5 z-20 bg-white border border-slate-900/[0.08] rounded-2xl shadow-[0_12px_32px_-8px_rgba(11,18,32,0.16)] divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {searchResults.length === 0 ? (
                    <div className="px-4 py-3 text-xs text-[#526075]">
                      No active products matching &ldquo;{quickSearch.trim()}&rdquo;.
                    </div>
                  ) : (
                    searchResults.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleQuickAdd(p)}
                        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#F5F7FA] transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-[14px] font-semibold text-[#0B1220] truncate">
                            {productLabel(p)}
                          </div>
                          <div className="text-xs text-[#526075] font-mono mt-0.5">
                            {p.sku} · Stock: {formatQty(p.current_qty)} {p.unit}
                          </div>
                        </div>
                        <div className="font-mono text-sm font-bold text-[#0D6E6E] shrink-0">
                          {formatPkr(p.selling_price_paisa)}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs sm:text-sm text-red-700"
              >
                {error}
              </div>
            )}

            {cartItems.length === 0 ? (
              <div className="bg-white border border-slate-900/[0.07] shadow-[0_1px_2px_rgba(11,18,32,0.03)] rounded-2xl p-10 text-center">
                <div className="w-11 h-11 rounded-2xl bg-[#F5F7FA] text-slate-400 flex items-center justify-center mx-auto mb-3">
                  <ShoppingCart className="w-5 h-5" />
                </div>
                <p className="text-sm font-medium text-[#334155]">No items in the active bill</p>
                <p className="text-xs text-[#526075] mt-1">
                  Search above by SKU/barcode or tap items from your inventory catalog.
                </p>
                <button
                  type="button"
                  onClick={onBackToItems}
                  className="mt-4 min-h-[40px] px-4 rounded-xl border border-slate-900/[0.1] bg-white text-xs font-semibold text-[#334155] hover:bg-slate-50 active:scale-[0.985] transition-all cursor-pointer"
                >
                  Browse Items
                </button>
              </div>
            ) : (
              <div className="bg-white border border-slate-900/[0.07] shadow-[0_1px_2px_rgba(11,18,32,0.03)] rounded-2xl overflow-hidden divide-y divide-slate-100">
                {cartItems.map((item) => (
                  <ExpandableCartRow
                    key={item.productId}
                    item={item}
                    onUpdateQty={(next) => {
                      if (next <= 0) onRemoveFromCart(item.productId);
                      else {
                        const err = onUpdateCartQty(item.productId, next);
                        setError(err);
                      }
                    }}
                    onRemove={() => onRemoveFromCart(item.productId)}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Right: Discount, Payment Method, Totals & Checkout */}
          <div className="lg:col-span-5 xl:col-span-4 bg-white border border-slate-900/[0.07] shadow-[0_1px_2px_rgba(11,18,32,0.03)] rounded-2xl p-5 space-y-5 lg:sticky lg:top-20">
            <div>
              <h3 className="text-[11px] font-semibold text-[#526075] uppercase tracking-wider mb-2.5">
                Discount
              </h3>
              <div className="grid grid-cols-3 gap-0.5 p-0.5 bg-[#EDF1F6] rounded-xl mb-2.5">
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
                    className={`min-h-[34px] rounded-[10px] text-xs font-medium transition-all cursor-pointer ${
                      discountType === d.id
                        ? 'bg-white text-[#0B1220] shadow-[0_1px_2px_rgba(11,18,32,0.06)]'
                        : 'text-[#526075] hover:text-[#0B1220]'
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
                  className="w-full min-h-[40px] px-3 text-sm font-mono border border-slate-300/80 rounded-xl bg-[#F5F7FA] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#0D6E6E]/15 focus:border-[#0D6E6E] transition-all"
                />
              )}
            </div>

            <div>
              <h3 className="text-[11px] font-semibold text-[#526075] uppercase tracking-wider mb-2.5">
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
                      className={`min-h-[52px] px-2 rounded-xl border text-xs font-medium flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                        active
                          ? 'border-[#0D6E6E] bg-teal-50/70 text-[#0D6E6E] shadow-[0_1px_2px_rgba(13,110,110,0.08)]'
                          : 'border-slate-900/[0.08] bg-white text-[#334155] hover:bg-slate-50'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-3.5 border-t border-slate-100 space-y-2 text-[13.5px]">
              <div className="flex justify-between text-[#526075]">
                <span>Subtotal</span>
                <span className="font-mono">{formatPkr(totals.subtotalPaisa)}</span>
              </div>
              <div className="flex justify-between text-[#526075]">
                <span>Discount</span>
                <span className="font-mono">-{formatPkr(totals.discountPaisa)}</span>
              </div>
              <div className="flex justify-between items-baseline text-base font-bold text-[#0B1220] pt-2.5 border-t border-slate-100">
                <span>Payable</span>
                <span className="font-mono text-xl text-[#0D6E6E]">
                  {formatPkr(totals.finalTotalPaisa)}
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={busy || cartItems.length === 0}
              onClick={handleCheckout}
              className="w-full min-h-[48px] rounded-xl bg-[#0D6E6E] text-white text-sm font-semibold hover:bg-[#0A5A5A] disabled:opacity-45 active:scale-[0.985] transition-all shadow-[0_2px_8px_rgba(13,110,110,0.28)] cursor-pointer"
            >
              {busy ? 'Completing Bill...' : `Complete Bill · ${formatPkr(totals.finalTotalPaisa)}`}
            </button>
          </div>
        </div>
      ) : (
        /* Bill History Tab */
        <div className="p-4 sm:p-6 max-w-6xl w-full mx-auto space-y-4">
          <div className="no-print flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search receipt # or item name (e.g. paratha)..."
                  className="w-full min-h-[40px] pl-9 pr-3 text-sm border border-slate-900/[0.1] rounded-xl bg-white text-[#0B1220] focus:outline-none focus:ring-3 focus:ring-[#0D6E6E]/15 focus:border-[#0D6E6E]"
                />
                {historySearch.trim().length > 0 && filteredHistory.length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-1.5 z-20 bg-white border border-slate-900/[0.08] rounded-2xl shadow-[0_12px_32px_-8px_rgba(11,18,32,0.16)] divide-y divide-slate-100 max-h-64 overflow-y-auto">
                    {filteredHistory.slice(0, 6).map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => {
                          setPrintNotice(null);
                          setSelectedHistoryBill(b);
                        }}
                        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[#F5F7FA] cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-semibold text-[#0B1220]">
                            {b.receipt_number}
                          </div>
                          <div className="text-[11px] text-[#526075] truncate">
                            {b.items.map((it) => it.product_name_snapshot).join(', ')}
                          </div>
                        </div>
                        <span className="font-mono text-xs font-bold text-[#0D6E6E] shrink-0">
                          {formatPkr(b.total_paisa)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <input
                type="date"
                value={historyDate}
                onChange={(e) => setHistoryDate(e.target.value)}
                aria-label="Filter bills by date"
                className="min-h-[40px] px-3 text-sm border border-slate-900/[0.1] rounded-xl bg-white text-[#0B1220] focus:outline-none focus:ring-3 focus:ring-[#0D6E6E]/15 focus:border-[#0D6E6E]"
              />
              {historyDate && (
                <button
                  type="button"
                  onClick={() => setHistoryDate('')}
                  className="text-xs font-semibold text-[#0D6E6E] hover:underline cursor-pointer"
                >
                  Clear date
                </button>
              )}
            </div>
            <span className="text-xs text-[#526075]">
              Click or hover any receipt row to expand items
            </span>
          </div>

          {filteredHistory.length === 0 ? (
            <div className="no-print bg-white border border-slate-900/[0.07] rounded-2xl p-10 text-center text-sm text-[#526075]">
              No receipts found matching your criteria.
            </div>
          ) : (
            <div className="no-print bg-white border border-slate-900/[0.07] shadow-[0_1px_2px_rgba(11,18,32,0.03)] rounded-2xl overflow-hidden">
              <div className="bg-[#F8FAFC] border-b border-slate-100 px-4 py-2.5 grid grid-cols-12 items-center gap-2 text-[11px] uppercase tracking-wider font-semibold text-[#526075]">
                <div className="col-span-5 sm:col-span-3">Receipt #</div>
                <div className="hidden sm:block sm:col-span-3">Date &amp; Time</div>
                <div className="hidden md:block md:col-span-2">Details</div>
                <div className="col-span-3 sm:col-span-2">Status</div>
                <div className="col-span-4 sm:col-span-4 md:col-span-2 text-right">Total</div>
              </div>
              <div className="divide-y divide-slate-100">
                {filteredHistory.map((b) => (
                  <ExpandableBillHistoryRow
                    key={b.id}
                    bill={b}
                    onOpenReceipt={() => {
                      setPrintNotice(null);
                      setSelectedHistoryBill(b);
                    }}
                    onRequestVoid={() => {
                      setVoidTarget(b);
                      setVoidReason('');
                    }}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Receipt Preview / Reprint Modal */}
          {selectedHistoryBill && (
            <ModalFrame onClose={() => {
                setSelectedHistoryBill(null);
                setPrintNotice(null);
              }} label="Receipt preview" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 backdrop-blur-[2px] p-4 print:static print:bg-transparent print:backdrop-blur-none print:p-0">
              <div className="w-full max-w-md bg-[#F5F7FA] border border-slate-900/[0.08] rounded-2xl overflow-hidden print:overflow-visible shadow-[0_24px_60px_-15px_rgba(11,18,32,0.28)] max-h-[90vh] flex flex-col print:border-none print:shadow-none print:bg-white print:max-h-none">
                <div className="no-print px-4 py-3 bg-white border-b border-slate-100 flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[#0B1220] font-mono truncate">
                    {selectedHistoryBill.receipt_number}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handlePrintReceipt}
                      className="min-h-[36px] px-3 rounded-xl bg-[#0D6E6E] text-white text-xs font-semibold hover:bg-[#0A5A5A] flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadReceiptHtml(selectedHistoryBill, settings)}
                      title="Save Printable HTML Receipt"
                      className="min-h-[36px] px-2.5 rounded-xl border border-slate-900/[0.1] bg-white text-xs font-medium text-[#334155] hover:bg-slate-50 flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Save</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyReceipt(selectedHistoryBill)}
                      title="Copy Receipt Text"
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl border border-slate-900/[0.1] bg-white text-[#334155] hover:bg-slate-50 cursor-pointer"
                    >
                      {copiedReceipt ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedHistoryBill(null);
                        setPrintNotice(null);
                      }}
                      aria-label="Close receipt preview"
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="p-4 overflow-y-auto print:overflow-visible print:p-0 space-y-3">
                  {printNotice && (
                    <div className="no-print rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 flex items-start gap-2">
                      <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <span>{printNotice}</span>
                    </div>
                  )}
                  <ReceiptView bill={selectedHistoryBill} settings={settings} />
                  {selectedHistoryBill.void_record && (
                    <div className="no-print rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                      Void Reason: {selectedHistoryBill.void_record.reason} (
                      {formatDateTime(selectedHistoryBill.void_record.created_at)})
                    </div>
                  )}
                </div>
              </div>
            </ModalFrame>
          )}

          {/* Void Confirmation Modal */}
          {voidTarget && (
            <ModalFrame onClose={() => setVoidTarget(null)} label="Void bill" className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 backdrop-blur-[2px] p-4">
              <form
                onSubmit={handleConfirmVoid}
                className="w-full max-w-md bg-white border border-slate-900/[0.08] rounded-2xl p-5 shadow-[0_24px_60px_-15px_rgba(11,18,32,0.28)] space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-base font-bold text-[#0B1220]">
                    Void Bill {voidTarget.receipt_number}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setVoidTarget(null)}
                    aria-label="Close modal"
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-xs text-[#526075] leading-relaxed">
                  Voiding creates an immutable reversal transaction and restores all sold quantities back to inventory.
                </p>
                <div>
                  <label className="block text-[13px] font-medium text-[#334155] mb-1.5">
                    Void Reason *
                  </label>
                  <input
                    type="text"
                    value={voidReason}
                    onChange={(e) => setVoidReason(e.target.value)}
                    placeholder="e.g. Wrong item billed / Customer cancelled"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300/80 rounded-xl bg-[#F5F7FA] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#0D6E6E]/15 focus:border-[#0D6E6E]"
                    required
                  />
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setVoidTarget(null)}
                    className="min-h-[40px] px-4 rounded-xl border border-slate-900/[0.1] bg-white text-xs font-medium text-[#334155] hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy || !voidReason.trim()}
                    className="min-h-[40px] px-4 rounded-xl bg-red-700 text-white text-xs font-semibold hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                  >
                    {busy ? 'Voiding...' : 'Confirm Void & Restore Stock'}
                  </button>
                </div>
              </form>
            </ModalFrame>
          )}
        </div>
      )}
    </div>
  );
};
