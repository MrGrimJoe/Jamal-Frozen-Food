import React, { useState } from 'react';
import { ArrowDownCircle, ChevronDown, ClipboardEdit, History, X } from 'lucide-react';
import type { MovementType, Product, StockMovement, StockReceiptWithItems } from '../shared/types.ts';
import { formatDateTime, formatPkr, formatQty, paisaToPkr, pkrToPaisa } from '../lib/currency.ts';
import { useDisclosure } from '../hooks/useDisclosure.ts';
import { ExpandableDrawer } from './ExpandableDrawer.tsx';
import { productLabel } from '../shared/productLabel.ts';
import { ModalFrame } from './ModalFrame.tsx';
import { ProductPicker } from './ProductPicker.tsx';

/** Now, as the local clock reads, in the form a datetime-local box expects (toISOString would be UTC). */
function localDateTimeValue(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}


interface StockManagementModalProps {
  products: Product[];
  movements: StockMovement[];
  stockReceipts: StockReceiptWithItems[];
  initialTab?: 'receive' | 'adjust' | 'history';
  initialProductId?: string;
  onClose: () => void;
  onReceiveStock: (params: {
    productId: string;
    qty: number;
    unitCostPaisa: number;
    supplierName: string;
    receivedAt: string;
    notes?: string;
  }) => Promise<void>;
  onVoidReceipt: (receiptId: string, reason: string) => Promise<void>;
  onAdjustStock: (params: {
    productId: string;
    qtyChange: number;
    movementType: Extract<MovementType, 'correction' | 'damaged' | 'expired' | 'adjustment'>;
    reason: string;
  }) => Promise<void>;
}

const inputCls =
  'w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300/80 rounded-xl bg-canvas text-ink placeholder:text-slate-400 focus:bg-surface focus:outline-none focus:ring-3 focus:ring-brand-ink/15 focus:border-brand-ink transition-all';

const ExpandableReceiptRow: React.FC<{
  receipt: StockReceiptWithItems;
  products: Product[];
  onVoid: (receiptId: string, reason: string) => Promise<void>;
}> = ({ receipt: sr, products, onVoid }) => {
  const { expanded, toggle: togglePin } = useDisclosure();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [voidBusy, setVoidBusy] = useState(false);
  const [voidError, setVoidError] = useState<string | null>(null);
  const cancelled = Boolean(sr.voided_at);

  const confirmCancel = async () => {
    setVoidBusy(true);
    setVoidError(null);
    try {
      await onVoid(sr.id, reason);
      setCancelling(false);
    } catch (err) {
      setVoidError(err instanceof Error ? err.message : 'Could not cancel this receipt.');
    } finally {
      setVoidBusy(false);
    }
  };
  return (
    <div className="hover:bg-slate-50/70 transition-colors">
      <button
        type="button"
        onClick={togglePin}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left text-xs cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
              expanded ? 'rotate-180 text-brand-ink' : ''
            }`}
          />
          <div className="min-w-0">
            <div className="font-semibold text-ink tabular-nums">
              <span className={cancelled ? 'line-through text-ink-3' : ''}>{sr.receipt_ref}</span>
              {cancelled && <span className="ml-2 text-red-700 font-sans">· Cancelled</span>}
              {sr.pending_sync && (
                <span className="ml-2 text-amber-700 font-sans">· Pending sync</span>
              )}
            </div>
            <div className="text-ink-3 truncate mt-0.5">
              {sr.supplier_name || 'No supplier'} · {formatDateTime(sr.received_at)}
            </div>
          </div>
        </div>
        <div className={`text-right tabular-nums font-medium shrink-0 ${cancelled ? 'text-ink-3 line-through' : 'text-ink'}`}>
          {formatPkr(sr.total_cost_paisa)}
        </div>
      </button>
      <ExpandableDrawer expanded={expanded}>
        <div className="px-3.5 pb-3 text-[11px]">
          <div className="rounded-lg bg-canvas border border-ink/[0.05] p-2.5 space-y-1.5">
            {sr.items.map((it) => {
              const pFound = products.find((p) => p.id === it.product_id);
              const pName = pFound ? productLabel(pFound) : it.product_id;
              return (
                <div key={it.id} className="flex justify-between gap-2">
                  <span className="font-medium text-ink truncate">
                    {pName} ({formatQty(it.qty)} × {formatPkr(it.unit_cost_paisa)})
                  </span>
                  <span className="tabular-nums text-ink shrink-0">
                    {formatPkr(it.line_cost_paisa)}
                  </span>
                </div>
              );
            })}
            {sr.notes && <div className="text-ink-3 pt-1 border-t border-slate-200/70">Notes: {sr.notes}</div>}
            {cancelled && (
              <div className="text-red-700 pt-1 border-t border-slate-200/70">
                Cancelled{sr.void_reason ? `: ${sr.void_reason}` : ''}. The stock was taken back off.
              </div>
            )}
            {!cancelled && !cancelling && (
              <button
                type="button"
                onClick={() => {
                  setCancelling(true);
                  setVoidError(null);
                }}
                className="mt-1 min-h-[40px] px-3 rounded-lg border border-red-200 text-red-700 text-xs font-semibold hover:bg-red-50 cursor-pointer"
              >
                Cancel this receipt
              </button>
            )}
            {!cancelled && cancelling && (
              <div className="pt-2 border-t border-slate-200/70 space-y-2">
                <p className="text-ink-2">This takes the received stock back off the shelf.</p>
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Reason, e.g. entered by mistake"
                  aria-label="Reason for cancelling this stock receipt"
                  className="w-full min-h-[40px] px-3 text-sm border border-slate-300/80 rounded-xl bg-surface text-ink focus:outline-none focus:ring-3 focus:ring-brand-ink/15 focus:border-brand-ink"
                />
                {voidError && (
                  <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-red-800">
                    {voidError}
                  </div>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={voidBusy || !reason.trim()}
                    onClick={() => void confirmCancel()}
                    className="min-h-[40px] px-3.5 rounded-lg bg-red-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {voidBusy ? 'Cancelling…' : 'Cancel receipt'}
                  </button>
                  <button
                    type="button"
                    disabled={voidBusy}
                    onClick={() => setCancelling(false)}
                    className="min-h-[40px] px-3.5 rounded-lg border border-ink/15 text-ink-2 text-xs font-semibold cursor-pointer"
                  >
                    Keep it
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </ExpandableDrawer>
    </div>
  );
};

const ExpandableMovementRow: React.FC<{
  movement: StockMovement;
  productName: string;
}> = ({ movement: m, productName }) => {
  const { expanded, toggle: togglePin } = useDisclosure();
  return (
    <div className="hover:bg-slate-50/70 transition-colors">
      <button
        type="button"
        onClick={togglePin}
        className="w-full py-2.5 px-3 grid grid-cols-12 items-center gap-2 text-left text-xs cursor-pointer"
      >
        <div className="col-span-4 sm:col-span-3 flex items-center gap-1.5 text-ink-3 whitespace-nowrap">
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
              expanded ? 'rotate-180 text-brand-ink' : ''
            }`}
          />
          <span className="truncate">{formatDateTime(m.created_at)}</span>
        </div>
        <div className="col-span-4 font-medium text-ink truncate">{productName}</div>
        <div className="hidden sm:block sm:col-span-2 text-ink-2 first-letter:uppercase truncate">
          {m.movement_type.replace(/_/g, ' ')}
        </div>
        <div
          className={`col-span-4 sm:col-span-3 tabular-nums font-semibold text-right whitespace-nowrap ${
            m.qty_change >= 0 ? 'text-emerald-700' : 'text-red-700'
          }`}
        >
          {m.qty_change > 0 ? `+${formatQty(m.qty_change)}` : formatQty(m.qty_change)}{' '}
          {m.unit || ''}
        </div>
      </button>
      <ExpandableDrawer expanded={expanded}>
        <div className="px-3 pb-2.5 text-[11px]">
          <div className="rounded-lg bg-canvas border border-ink/[0.05] px-3 py-2 flex flex-wrap justify-between gap-2 text-ink-3">
            <span>
              Reason: <strong className="text-ink">{m.reason || '—'}</strong>
            </span>
            <span className="tabular-nums">
              Type: {m.movement_type.replace('_', ' ')}
              {m.reference_id ? ` · Ref ${m.reference_id.slice(0, 8)}` : ''}
            </span>
          </div>
        </div>
      </ExpandableDrawer>
    </div>
  );
};

export const StockManagementModal: React.FC<StockManagementModalProps> = ({
  products,
  movements,
  stockReceipts,
  onVoidReceipt,
  initialTab = 'receive',
  initialProductId,
  onClose,
  onReceiveStock,
  onAdjustStock,
}) => {
  const [tab, setTab] = useState<'receive' | 'adjust' | 'history'>(initialTab);
  const activeProducts = products.filter((p) => p.is_active === 1);

  const defaultProd =
    products.find((p) => p.id === initialProductId) ?? activeProducts[0] ?? products[0] ?? null;
  const [recProductId, setRecProductId] = useState(defaultProd?.id ?? '');
  const [recQty, setRecQty] = useState('');
  const [recCostPkr, setRecCostPkr] = useState(
    defaultProd ? String(paisaToPkr(defaultProd.purchase_cost_paisa)) : ''
  );
  const [recDate, setRecDate] = useState(localDateTimeValue);
  const [supplierName, setSupplierName] = useState('');
  const [recNotes, setRecNotes] = useState('');

  const [adjProductId, setAdjProductId] = useState(defaultProd?.id ?? '');
  const [adjType, setAdjType] = useState<
    Extract<MovementType, 'correction' | 'damaged' | 'expired' | 'adjustment'>
  >('correction');
  const [adjDirection, setAdjDirection] = useState<'add' | 'remove'>('remove');
  const [adjQty, setAdjQty] = useState('');
  const [adjReason, setAdjReason] = useState('');

  const [historyProductId, setHistoryProductId] = useState(initialProductId ?? '');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleSelectRecProduct = (id: string) => {
    setRecProductId(id);
    const p = products.find((x) => x.id === id);
    if (p) setRecCostPkr(String(paisaToPkr(p.purchase_cost_paisa)));
  };

  const submitReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const qtyNum = Number(recQty);
    const costNum = Number(recCostPkr || 0);
    if (!recProductId) {
      setError('Select a product.');
      return;
    }
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setError('Incoming quantity must be greater than zero.');
      return;
    }
    if (!Number.isFinite(costNum) || costNum < 0) {
      setError('Purchase cost must be 0 or greater.');
      return;
    }

    setBusy(true);
    try {
      await onReceiveStock({
        productId: recProductId,
        qty: qtyNum,
        unitCostPaisa: pkrToPaisa(costNum),
        supplierName,
        receivedAt: recDate ? new Date(recDate).toISOString() : new Date().toISOString(),
        notes: recNotes,
      });
      setRecQty('');
      setSupplierName('');
      setRecNotes('');
      setSuccess('Stock receipt recorded and inventory updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to receive stock.');
    } finally {
      setBusy(false);
    }
  };

  const submitAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const qtyNum = Number(adjQty);
    if (!adjProductId) {
      setError('Select a product.');
      return;
    }
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setError('Quantity must be greater than zero.');
      return;
    }
    if (!adjReason.trim()) {
      setError('Reason is required for audit history.');
      return;
    }

    const signedQty = adjDirection === 'remove' ? -qtyNum : qtyNum;
    setBusy(true);
    try {
      await onAdjustStock({
        productId: adjProductId,
        qtyChange: signedQty,
        movementType: adjType,
        reason: adjReason,
      });
      setAdjQty('');
      setAdjReason('');
      setSuccess('Stock adjustment saved to movement ledger.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to adjust stock.');
    } finally {
      setBusy(false);
    }
  };

  const filteredMovements = historyProductId
    ? movements.filter((m) => m.product_id === historyProductId)
    : movements;

  return (
    <ModalFrame onClose={onClose} label="Stock management" className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-4">
      <div className="w-full max-w-3xl bg-surface border border-ink/[0.08] rounded-2xl shadow-[0_24px_60px_-15px_rgba(11,18,32,0.28)] overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-ink">Stock management</h2>
            <p className="text-xs text-ink-3 mt-0.5">
              Receive supplier deliveries, record damaged/expired items, and audit stock movements
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-2.5 border-b border-slate-100 bg-subtle">
          <div className="inline-flex items-center gap-0.5 p-0.5 bg-rail rounded-xl overflow-x-auto max-w-full">
            {[
              { id: 'receive' as const, label: 'Receive stock', icon: ArrowDownCircle },
              { id: 'adjust' as const, label: 'Stock adjustment', icon: ClipboardEdit },
              { id: 'history' as const, label: 'Movement ledger', icon: History },
            ].map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTab(t.id);
                    setError(null);
                    setSuccess(null);
                  }}
                  className={`min-h-[32px] px-3 rounded-[9px] text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-surface text-ink shadow-[0_1px_2px_rgba(11,18,32,0.06)]'
                      : 'text-ink-3 hover:text-ink'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {error && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
              {error}
            </div>
          )}
          {success && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
              {success}
            </div>
          )}

          {tab === 'receive' && (
            <div className="space-y-6">
              {products.length === 0 ? (
                <p className="text-sm text-ink-3 py-6 text-center">
                  Add a product first before receiving stock.
                </p>
              ) : (
                <form onSubmit={submitReceive} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label htmlFor="stock-product" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                      Product *
                    </label>
                    <ProductPicker
                  id="stock-product"
                  products={products}
                  value={recProductId}
                  onChange={handleSelectRecProduct}
                  activeOnly
                  required
                />
                  </div>

                  <div>
                    <label htmlFor="stock-incoming-quantity" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                      Incoming quantity *
                    </label>
                    <input id="stock-incoming-quantity"
                      type="number"
                      step="0.001"
                      min="0.001"
                      value={recQty}
                      onChange={(e) => setRecQty(e.target.value)}
                      placeholder="e.g. 25"
                      className={`${inputCls} tabular-nums`}
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor="stock-purchase-cost-per-unit" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                      Purchase cost per unit (PKR) *
                    </label>
                    <input id="stock-purchase-cost-per-unit"
                      type="number"
                      step="0.01"
                      min="0"
                      value={recCostPkr}
                      onChange={(e) => setRecCostPkr(e.target.value)}
                      className={`${inputCls} tabular-nums`}
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor="stock-received-date-amp-time" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                      Received date &amp; time
                    </label>
                    <input id="stock-received-date-amp-time"
                      type="datetime-local"
                      value={recDate}
                      onChange={(e) => setRecDate(e.target.value)}
                      className={inputCls}
                    />
                  </div>

                  <div>
                    <label htmlFor="stock-supplier-name" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                      Supplier name (optional)
                    </label>
                    <input id="stock-supplier-name"
                      type="text"
                      value={supplierName}
                      onChange={(e) => setSupplierName(e.target.value)}
                      placeholder="e.g. K&N's Distributor, or Chachoo to add it to the Chachoo tab"
                      className={inputCls}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label htmlFor="stock-notes" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                      Notes (optional)
                    </label>
                    <input id="stock-notes"
                      type="text"
                      value={recNotes}
                      onChange={(e) => setRecNotes(e.target.value)}
                      placeholder="Invoice # or batch expiry note"
                      className={inputCls}
                    />
                  </div>

                  <div className="sm:col-span-2 flex justify-end">
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[42px] px-5 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-strong disabled:opacity-60 active:scale-[0.985] transition-all cursor-pointer"
                    >
                      {busy ? 'Saving…' : 'Save stock receipt'}
                    </button>
                  </div>
                </form>
              )}

              {stockReceipts.length > 0 && (
                <div className="pt-4 border-t border-slate-100">
                  <h3 className="text-[13px] font-semibold text-ink-2 mb-2.5">
                    Recent stock receipts
                  </h3>
                  <div className="divide-y divide-slate-100 border border-ink/[0.07] rounded-xl overflow-hidden">
                    {stockReceipts.slice(0, 8).map((sr) => (
                      <ExpandableReceiptRow key={sr.id} receipt={sr} products={products} onVoid={onVoidReceipt} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'adjust' && (
            <form onSubmit={submitAdjust} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label htmlFor="stock-product-2" className="block text-[13px] font-medium text-ink-2 mb-1.5">Product *</label>
                <ProductPicker
                  id="stock-product-2"
                  products={products}
                  value={adjProductId}
                  onChange={setAdjProductId}
                  activeOnly
                  required
                />
              </div>

              <div>
                <label htmlFor="stock-adjustment-type" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                  Adjustment type
                </label>
                <select id="stock-adjustment-type"
                  value={adjType}
                  onChange={(e) => {
                    const v = e.target.value as typeof adjType;
                    setAdjType(v);
                    if (v === 'damaged' || v === 'expired') setAdjDirection('remove');
                  }}
                  className={inputCls}
                >
                  <option value="correction">Manual stock correction</option>
                  <option value="damaged">Damaged stock</option>
                  <option value="expired">Expired stock</option>
                  <option value="adjustment">Other adjustment</option>
                </select>
              </div>

              <div>
                <label className="block text-[13px] font-medium text-ink-2 mb-1.5">
                  Direction &amp; Quantity *
                </label>
                <div className="flex gap-2">
                  <select
                    value={adjDirection}
                    onChange={(e) => setAdjDirection(e.target.value as 'add' | 'remove')}
                    className="min-h-[40px] px-2.5 py-2 text-sm border border-slate-300/80 rounded-xl bg-canvas text-ink"
                  >
                    <option value="remove">Deduct (-)</option>
                    <option value="add">Add (+)</option>
                  </select>
                  <input
                    type="number"
                    step="0.001"
                    min="0.001"
                    value={adjQty}
                    onChange={(e) => setAdjQty(e.target.value)}
                    placeholder="Qty"
                    className={`${inputCls} tabular-nums flex-1`}
                    required
                  />
                </div>
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="stock-reason" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                  Reason (Required) *
                </label>
                <input id="stock-reason"
                  type="text"
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="e.g. Freezer defrost damage / Physical count correction"
                  className={inputCls}
                  required
                />
              </div>

              <div className="sm:col-span-2 flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[42px] px-5 rounded-xl bg-inverse text-on-inverse text-sm font-semibold hover:bg-ink-2 disabled:opacity-60 active:scale-[0.985] transition-all cursor-pointer"
                >
                  {busy ? 'Recording…' : 'Record stock adjustment'}
                </button>
              </div>
            </form>
          )}

          {tab === 'history' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <ProductPicker
                  products={products}
                  value={historyProductId}
                  onChange={setHistoryProductId}
                  allLabel="All products"
                  className="w-full sm:w-80"
                />
                <span className="text-xs text-ink-3 tabular-nums shrink-0">
                  {filteredMovements.length} records
                </span>
              </div>

              {filteredMovements.length === 0 ? (
                <p className="text-sm text-ink-3 py-8 text-center">
                  No stock movements recorded yet.
                </p>
              ) : (
                <div className="border border-ink/[0.07] rounded-xl overflow-hidden">
                  <div className="bg-subtle border-b border-slate-100 py-2.5 px-3 grid grid-cols-12 gap-2 text-[11px] font-semibold text-ink-3">
                    <div className="col-span-4 sm:col-span-3">Date &amp; time</div>
                    <div className="col-span-4">Product</div>
                    <div className="hidden sm:block sm:col-span-2">Type</div>
                    <div className="col-span-4 sm:col-span-3 text-right">Change</div>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {filteredMovements.slice(0, 150).map((m) => (
                      <ExpandableMovementRow
                        key={m.id}
                        movement={m}
                        productName={
                          m.product_name ||
                          (() => {
                            const mp = products.find((p) => p.id === m.product_id);
                            return mp ? productLabel(mp) : undefined;
                          })() ||
                          m.product_id
                        }
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </ModalFrame>
  );
};
