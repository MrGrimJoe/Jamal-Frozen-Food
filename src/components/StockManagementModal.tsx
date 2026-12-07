import React, { useState } from 'react';
import { ArrowDownCircle, ChevronDown, ClipboardEdit, History, X } from 'lucide-react';
import type { MovementType, Product, StockMovement, StockReceiptWithItems } from '../shared/types.ts';
import { formatDateTime, formatPkr, formatQty, paisaToPkr, pkrToPaisa } from '../lib/currency.ts';
import { useDwellExpand } from '../hooks/useDwellExpand.ts';
import { ExpandableDrawer } from './ExpandableDrawer.tsx';
import { productLabel } from '../shared/productLabel.ts';
import { ModalFrame } from './ModalFrame.tsx';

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
  onAdjustStock: (params: {
    productId: string;
    qtyChange: number;
    movementType: Extract<MovementType, 'correction' | 'damaged' | 'expired' | 'adjustment'>;
    reason: string;
  }) => Promise<void>;
}

const inputCls =
  'w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300/80 rounded-xl bg-[#F5F7FA] text-[#0B1220] placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#0D6E6E]/15 focus:border-[#0D6E6E] transition-all';

const ExpandableReceiptRow: React.FC<{
  receipt: StockReceiptWithItems;
  products: Product[];
}> = ({ receipt: sr, products }) => {
  const { expanded, togglePin, bindHover } = useDwellExpand(1200);
  return (
    <div {...bindHover} className="hover:bg-slate-50/70 transition-colors">
      <button
        type="button"
        onClick={togglePin}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left text-xs cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
              expanded ? 'rotate-180 text-[#0D6E6E]' : ''
            }`}
          />
          <div className="min-w-0">
            <div className="font-semibold text-[#0B1220] font-mono">
              {sr.receipt_ref}
              {sr.pending_sync && (
                <span className="ml-2 text-amber-700 font-sans">· Pending sync</span>
              )}
            </div>
            <div className="text-[#526075] truncate mt-0.5">
              {sr.supplier_name || 'No supplier'} · {formatDateTime(sr.received_at)}
            </div>
          </div>
        </div>
        <div className="text-right font-mono font-medium text-[#0B1220] shrink-0">
          {formatPkr(sr.total_cost_paisa)}
        </div>
      </button>
      <ExpandableDrawer expanded={expanded}>
        <div className="px-3.5 pb-3 text-[11px]">
          <div className="rounded-lg bg-[#F5F7FA] border border-slate-900/[0.05] p-2.5 space-y-1.5">
            {sr.items.map((it) => {
              const pFound = products.find((p) => p.id === it.product_id);
              const pName = pFound ? productLabel(pFound) : it.product_id;
              return (
                <div key={it.id} className="flex justify-between gap-2">
                  <span className="font-medium text-[#0B1220] truncate">
                    {pName} ({formatQty(it.qty)} × {formatPkr(it.unit_cost_paisa)})
                  </span>
                  <span className="font-mono text-[#0B1220] shrink-0">
                    {formatPkr(it.line_cost_paisa)}
                  </span>
                </div>
              );
            })}
            {sr.notes && <div className="text-[#526075] pt-1 border-t border-slate-200/70">Notes: {sr.notes}</div>}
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
  const { expanded, togglePin, bindHover } = useDwellExpand(1200);
  return (
    <div {...bindHover} className="hover:bg-slate-50/70 transition-colors">
      <button
        type="button"
        onClick={togglePin}
        className="w-full py-2.5 px-3 grid grid-cols-12 items-center gap-2 text-left text-xs cursor-pointer"
      >
        <div className="col-span-4 sm:col-span-3 flex items-center gap-1.5 text-[#526075] whitespace-nowrap">
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
              expanded ? 'rotate-180 text-[#0D6E6E]' : ''
            }`}
          />
          <span className="truncate">{formatDateTime(m.created_at)}</span>
        </div>
        <div className="col-span-4 font-medium text-[#0B1220] truncate">{productName}</div>
        <div className="hidden sm:block sm:col-span-2 text-[#334155] capitalize truncate">
          {m.movement_type.replace('_', ' ')}
        </div>
        <div
          className={`col-span-4 sm:col-span-3 font-mono font-semibold text-right whitespace-nowrap ${
            m.qty_change >= 0 ? 'text-emerald-700' : 'text-red-700'
          }`}
        >
          {m.qty_change > 0 ? `+${formatQty(m.qty_change)}` : formatQty(m.qty_change)}{' '}
          {m.unit || ''}
        </div>
      </button>
      <ExpandableDrawer expanded={expanded}>
        <div className="px-3 pb-2.5 text-[11px]">
          <div className="rounded-lg bg-[#F5F7FA] border border-slate-900/[0.05] px-3 py-2 flex flex-wrap justify-between gap-2 text-[#526075]">
            <span>
              Reason: <strong className="text-[#0B1220]">{m.reason || '—'}</strong>
            </span>
            <span className="font-mono">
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
  const [recDate, setRecDate] = useState(() => new Date().toISOString().slice(0, 16));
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
    <ModalFrame onClose={onClose} label="Stock management" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 backdrop-blur-[2px] p-3 sm:p-4">
      <div className="w-full max-w-3xl bg-white border border-slate-900/[0.08] rounded-2xl shadow-[0_24px_60px_-15px_rgba(11,18,32,0.28)] overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-[#0B1220]">Stock Management</h2>
            <p className="text-xs text-[#526075] mt-0.5">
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

        <div className="px-5 py-2.5 border-b border-slate-100 bg-[#F8FAFC]">
          <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#EDF1F6] rounded-xl overflow-x-auto max-w-full">
            {[
              { id: 'receive' as const, label: 'Receive Stock', icon: ArrowDownCircle },
              { id: 'adjust' as const, label: 'Stock Adjustment', icon: ClipboardEdit },
              { id: 'history' as const, label: 'Movement Ledger', icon: History },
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
                      ? 'bg-white text-[#0B1220] shadow-[0_1px_2px_rgba(11,18,32,0.06)]'
                      : 'text-[#526075] hover:text-[#0B1220]'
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
                <p className="text-sm text-[#526075] py-6 text-center">
                  Add a product first before receiving stock.
                </p>
              ) : (
                <form onSubmit={submitReceive} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label htmlFor="stock-product" className="block text-[13px] font-medium text-[#334155] mb-1.5">
                      Product *
                    </label>
                    <select id="stock-product"
                      value={recProductId}
                      onChange={(e) => handleSelectRecProduct(e.target.value)}
                      className={inputCls}
                      required
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {productLabel(p)} ({p.sku}) — Current: {formatQty(p.current_qty)} {p.unit}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="stock-incoming-quantity" className="block text-[13px] font-medium text-[#334155] mb-1.5">
                      Incoming Quantity *
                    </label>
                    <input id="stock-incoming-quantity"
                      type="number"
                      step="0.001"
                      min="0.001"
                      value={recQty}
                      onChange={(e) => setRecQty(e.target.value)}
                      placeholder="e.g. 25"
                      className={`${inputCls} font-mono`}
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor="stock-purchase-cost-per-unit" className="block text-[13px] font-medium text-[#334155] mb-1.5">
                      Purchase Cost per Unit (PKR) *
                    </label>
                    <input id="stock-purchase-cost-per-unit"
                      type="number"
                      step="0.01"
                      min="0"
                      value={recCostPkr}
                      onChange={(e) => setRecCostPkr(e.target.value)}
                      className={`${inputCls} font-mono`}
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor="stock-received-date-amp-time" className="block text-[13px] font-medium text-[#334155] mb-1.5">
                      Received Date &amp; Time
                    </label>
                    <input id="stock-received-date-amp-time"
                      type="datetime-local"
                      value={recDate}
                      onChange={(e) => setRecDate(e.target.value)}
                      className={inputCls}
                    />
                  </div>

                  <div>
                    <label htmlFor="stock-supplier-name" className="block text-[13px] font-medium text-[#334155] mb-1.5">
                      Supplier Name (Optional)
                    </label>
                    <input id="stock-supplier-name"
                      type="text"
                      value={supplierName}
                      onChange={(e) => setSupplierName(e.target.value)}
                      placeholder="e.g. K&N's Distributor"
                      className={inputCls}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label htmlFor="stock-notes" className="block text-[13px] font-medium text-[#334155] mb-1.5">
                      Notes (Optional)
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
                      className="min-h-[42px] px-5 rounded-xl bg-[#0D6E6E] text-white text-sm font-semibold hover:bg-[#0A5A5A] disabled:opacity-60 active:scale-[0.985] transition-all cursor-pointer"
                    >
                      {busy ? 'Saving...' : 'Save Stock Receipt'}
                    </button>
                  </div>
                </form>
              )}

              {stockReceipts.length > 0 && (
                <div className="pt-4 border-t border-slate-100">
                  <h3 className="text-[11px] font-semibold text-[#526075] uppercase tracking-wider mb-2.5">
                    Recent Stock Receipts
                  </h3>
                  <div className="divide-y divide-slate-100 border border-slate-900/[0.07] rounded-xl overflow-hidden">
                    {stockReceipts.slice(0, 8).map((sr) => (
                      <ExpandableReceiptRow key={sr.id} receipt={sr} products={products} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'adjust' && (
            <form onSubmit={submitAdjust} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label htmlFor="stock-product-2" className="block text-[13px] font-medium text-[#334155] mb-1.5">Product *</label>
                <select id="stock-product-2"
                  value={adjProductId}
                  onChange={(e) => setAdjProductId(e.target.value)}
                  className={inputCls}
                  required
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {productLabel(p)} — Available: {formatQty(p.current_qty)} {p.unit}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="stock-adjustment-type" className="block text-[13px] font-medium text-[#334155] mb-1.5">
                  Adjustment Type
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
                  <option value="correction">Manual Stock Correction</option>
                  <option value="damaged">Damaged Stock</option>
                  <option value="expired">Expired Stock</option>
                  <option value="adjustment">Other Adjustment</option>
                </select>
              </div>

              <div>
                <label className="block text-[13px] font-medium text-[#334155] mb-1.5">
                  Direction &amp; Quantity *
                </label>
                <div className="flex gap-2">
                  <select
                    value={adjDirection}
                    onChange={(e) => setAdjDirection(e.target.value as 'add' | 'remove')}
                    className="min-h-[40px] px-2.5 py-2 text-sm border border-slate-300/80 rounded-xl bg-[#F5F7FA] text-[#0B1220]"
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
                    className={`${inputCls} font-mono flex-1`}
                    required
                  />
                </div>
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="stock-reason" className="block text-[13px] font-medium text-[#334155] mb-1.5">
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
                  className="min-h-[42px] px-5 rounded-xl bg-[#0B1220] text-white text-sm font-semibold hover:bg-[#1E293B] disabled:opacity-60 active:scale-[0.985] transition-all cursor-pointer"
                >
                  {busy ? 'Recording...' : 'Record Stock Adjustment'}
                </button>
              </div>
            </form>
          )}

          {tab === 'history' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <select
                  value={historyProductId}
                  onChange={(e) => setHistoryProductId(e.target.value)}
                  className="w-full sm:w-72 min-h-[38px] px-3 py-1.5 text-sm border border-slate-900/[0.1] rounded-xl bg-white text-[#0B1220]"
                >
                  <option value="">All Products</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {productLabel(p)} ({p.sku})
                    </option>
                  ))}
                </select>
                <span className="text-xs text-[#526075] font-mono shrink-0">
                  {filteredMovements.length} records
                </span>
              </div>

              {filteredMovements.length === 0 ? (
                <p className="text-sm text-[#526075] py-8 text-center">
                  No stock movements recorded yet.
                </p>
              ) : (
                <div className="border border-slate-900/[0.07] rounded-xl overflow-hidden">
                  <div className="bg-[#F8FAFC] border-b border-slate-100 py-2.5 px-3 grid grid-cols-12 gap-2 text-[11px] uppercase tracking-wider font-semibold text-[#526075]">
                    <div className="col-span-4 sm:col-span-3">Date &amp; Time</div>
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
