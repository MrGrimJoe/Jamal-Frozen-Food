import React, { useState } from 'react';
import { ArrowDownCircle, ClipboardEdit, History, X } from 'lucide-react';
import type { MovementType, Product, StockMovement, StockReceiptWithItems } from '../shared/types.ts';
import { formatDateTime, formatPkr, formatQty, paisaToPkr, pkrToPaisa } from '../lib/currency.ts';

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

  // Receive Stock state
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

  // Adjust Stock state
  const [adjProductId, setAdjProductId] = useState(defaultProd?.id ?? '');
  const [adjType, setAdjType] = useState<
    Extract<MovementType, 'correction' | 'damaged' | 'expired' | 'adjustment'>
  >('correction');
  const [adjDirection, setAdjDirection] = useState<'add' | 'remove'>('remove');
  const [adjQty, setAdjQty] = useState('');
  const [adjReason, setAdjReason] = useState('');

  // History filter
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4">
      <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Stock Management</h2>
            <p className="text-xs text-slate-500">
              Receive supplier deliveries, record damaged/expired items, and audit stock movements
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 border-b border-slate-200 flex items-center gap-1 bg-slate-50">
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
                className={`px-3.5 py-2.5 text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-teal-700 text-teal-800 bg-white rounded-t-lg'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}
          {success && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {success}
            </div>
          )}

          {tab === 'receive' && (
            <div className="space-y-6">
              {products.length === 0 ? (
                <p className="text-sm text-slate-500 py-6 text-center">
                  Add a product first before receiving stock.
                </p>
              ) : (
                <form onSubmit={submitReceive} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Product *
                    </label>
                    <select
                      value={recProductId}
                      onChange={(e) => handleSelectRecProduct(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      required
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.sku}) — Current: {formatQty(p.current_qty)} {p.unit}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Incoming Quantity *
                    </label>
                    <input
                      type="number"
                      step="0.001"
                      min="0.001"
                      value={recQty}
                      onChange={(e) => setRecQty(e.target.value)}
                      placeholder="e.g. 25"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Purchase Cost per Unit (PKR) *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={recCostPkr}
                      onChange={(e) => setRecCostPkr(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Received Date & Time
                    </label>
                    <input
                      type="datetime-local"
                      value={recDate}
                      onChange={(e) => setRecDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Supplier Name (Optional)
                    </label>
                    <input
                      type="text"
                      value={supplierName}
                      onChange={(e) => setSupplierName(e.target.value)}
                      placeholder="e.g. K&N's Distributor"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Notes (Optional)
                    </label>
                    <input
                      type="text"
                      value={recNotes}
                      onChange={(e) => setRecNotes(e.target.value)}
                      placeholder="Invoice # or batch expiry note"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div className="sm:col-span-2 flex justify-end">
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[42px] px-5 rounded-lg bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
                    >
                      {busy ? 'Saving...' : 'Save Stock Receipt'}
                    </button>
                  </div>
                </form>
              )}

              {stockReceipts.length > 0 && (
                <div className="pt-4 border-t border-slate-200">
                  <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2.5">
                    Recent Stock Receipts
                  </h3>
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                    {stockReceipts.slice(0, 8).map((sr) => (
                      <div key={sr.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 font-mono">
                            {sr.receipt_ref}
                            {sr.pending_sync && (
                              <span className="ml-2 text-amber-700 font-sans">· Pending sync</span>
                            )}
                          </div>
                          <div className="text-slate-500 truncate">
                            {sr.supplier_name || 'No supplier'} · {formatDateTime(sr.received_at)}
                          </div>
                        </div>
                        <div className="text-right font-mono font-medium text-slate-900 shrink-0">
                          {formatPkr(sr.total_cost_paisa)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'adjust' && (
            <form onSubmit={submitAdjust} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-slate-700 mb-1">Product *</label>
                <select
                  value={adjProductId}
                  onChange={(e) => setAdjProductId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  required
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — Available: {formatQty(p.current_qty)} {p.unit}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Adjustment Type
                </label>
                <select
                  value={adjType}
                  onChange={(e) => {
                    const v = e.target.value as typeof adjType;
                    setAdjType(v);
                    if (v === 'damaged' || v === 'expired') setAdjDirection('remove');
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="correction">Manual Stock Correction</option>
                  <option value="damaged">Damaged Stock</option>
                  <option value="expired">Expired Stock</option>
                  <option value="adjustment">Other Adjustment</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Direction & Quantity *
                </label>
                <div className="flex gap-2">
                  <select
                    value={adjDirection}
                    onChange={(e) => setAdjDirection(e.target.value as 'add' | 'remove')}
                    className="px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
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
                    className="flex-1 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    required
                  />
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Reason (Required) *
                </label>
                <input
                  type="text"
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="e.g. Freezer defrost damage / Physical count correction"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>

              <div className="sm:col-span-2 flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[42px] px-5 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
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
                  className="w-full sm:w-72 px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">All Products</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.sku})
                    </option>
                  ))}
                </select>
                <span className="text-xs text-slate-500 font-mono shrink-0">
                  {filteredMovements.length} records
                </span>
              </div>

              {filteredMovements.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">
                  No stock movements recorded yet.
                </p>
              ) : (
                <div className="border border-slate-200 rounded-xl overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">Date & Time</th>
                        <th className="py-2.5 px-3 font-semibold">Product</th>
                        <th className="py-2.5 px-3 font-semibold">Type</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Change</th>
                        <th className="py-2.5 px-3 font-semibold">Reason / Reference</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredMovements.slice(0, 150).map((m) => (
                        <tr key={m.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                            {formatDateTime(m.created_at)}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-900">
                            {m.product_name || products.find((p) => p.id === m.product_id)?.name || m.product_id}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 capitalize">
                            {m.movement_type.replace('_', ' ')}
                          </td>
                          <td
                            className={`py-2.5 px-3 font-mono font-semibold text-right whitespace-nowrap ${
                              m.qty_change >= 0 ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {m.qty_change > 0 ? `+${formatQty(m.qty_change)}` : formatQty(m.qty_change)}{' '}
                            {m.unit || ''}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600">{m.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
