import React, { useMemo, useState } from 'react';
import { ArrowLeft, Search, X } from 'lucide-react';
import type { BillWithItems, DiscountType, Product } from '../shared/types.ts';
import { applyEdit, type BillEdit } from '../shared/billMoney.ts';
import { productLabel } from '../shared/productLabel.ts';
import { formatPkr, formatQty } from '../lib/currency.ts';
import { searchProducts } from '../lib/searchMatch.ts';
import { QtyInput } from './QtyInput.tsx';

const field = 'min-h-[44px] px-3 rounded-xl border border-ink/[0.15] bg-surface text-sm text-ink focus:outline-none focus:ring-3 focus:ring-brand-ink/15 focus:border-brand-ink';

/** Editing a saved bill, laid out like the billing page: search to add items, adjust lines, then save. */
export const EditBillPage: React.FC<{
  bill: BillWithItems;
  products: Product[];
  onClose: () => void;
  onSave: (edit: BillEdit) => Promise<void>;
}> = ({ bill, products, onClose, onSave }) => {
  const [lines, setLines] = useState(() =>
    bill.items.map((i) => ({
      product_id: i.product_id,
      name: i.product_name_snapshot,
      unit: i.unit_snapshot,
      qty: i.qty,
      price: String(i.unit_price_paisa / 100),
    }))
  );
  const [discountType, setDiscountType] = useState<DiscountType>(bill.discount_type);
  const [discount, setDiscount] = useState(String(bill.discount_value || ''));
  const [name, setName] = useState(bill.customer_name ?? '');
  const [phone, setPhone] = useState(bill.customer_phone ?? '');
  const toLocalInput = (iso: string) => {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const [soldAt, setSoldAt] = useState(() => toLocalInput(bill.created_at));
  const maxSoldAt = toLocalInput(new Date().toISOString());
  const [search, setSearch] = useState('');
  const [editId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const results = useMemo(
    () => (search.trim() ? searchProducts(products, search, [], false).slice(0, 8).map((m) => m.product) : []),
    [products, search]
  );

  const addProduct = (p: Product) => {
    setLines((cur) =>
      cur.some((l) => l.product_id === p.id)
        ? cur.map((l) => (l.product_id === p.id ? { ...l, qty: l.qty + 1 } : l))
        : [...cur, { product_id: p.id, name: productLabel(p), unit: p.unit, qty: 1, price: String(p.selling_price_paisa / 100) }]
    );
    setSearch('');
  };

  const edit: BillEdit = {
    edit_id: editId,
    base_revision: bill.revision ?? 0,
    items: lines.map((l) => ({ product_id: l.product_id, qty: l.qty, unit_price_paisa: Math.round(Number(l.price) * 100) })),
    discount_type: discountType,
    discount_value: Number(discount) || 0,
    customer_name: name,
    customer_phone: phone,
    // Only send a date when it was changed, so an ordinary edit never moves the bill.
    ...(soldAt && soldAt !== toLocalInput(bill.created_at) ? { created_at: new Date(soldAt).toISOString() } : {}),
    edited_at: new Date().toISOString(),
  };
  let preview: ReturnType<typeof applyEdit> | null = null;
  let problem: string | null = null;
  try {
    preview = applyEdit(bill, edit, new Map(products.map((p) => [p.id, p])));
  } catch (err) {
    problem = err instanceof Error ? err.message : 'Check the bill.';
  }
  const owed = preview ? preview.bill.total_paisa - (preview.bill.paid_paisa ?? 0) : 0;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave(edit);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the bill.');
      setBusy(false);
    }
  };

  const set = (i: number, patch: Partial<(typeof lines)[number]>) =>
    setLines(lines.map((l, n) => (n === i ? { ...l, ...patch } : l)));

  return (
    <div className="flex-1 flex flex-col min-w-0 pb-24 md:pb-8">
      <div className="no-print sticky top-[48px] md:top-0 z-20 bg-surface border-b border-ink/[0.07] px-4 sm:px-6 py-3 flex items-center gap-3">
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] -ml-2 px-2 flex items-center gap-1.5 text-sm font-medium text-ink-2 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> Back
        </button>
        <h1 className="text-[15px] font-semibold text-ink truncate">Editing {bill.receipt_number}</h1>
      </div>

      <div className="no-print p-4 sm:p-6 max-w-6xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 xl:col-span-8 space-y-4">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && results.length > 0) {
                  e.preventDefault();
                  addProduct(results[0]);
                }
              }}
              placeholder="Search to add an item..."
              aria-label="Add a product to this bill"
              className={`${field} w-full pl-10`}
            />
            {search.trim().length > 0 && (
              <div className="popover-surface absolute left-0 right-0 top-full mt-1.5 z-20 bg-surface border border-ink/[0.08] rounded-2xl shadow-[0_12px_32px_-8px_rgba(11,18,32,0.16)] divide-y divide-slate-100 max-h-72 overflow-y-auto">
                {results.length === 0 ? (
                  <div className="px-4 py-3 text-xs text-ink-3">No active products matching &ldquo;{search.trim()}&rdquo;.</div>
                ) : (
                  results.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => addProduct(p)}
                      className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-canvas cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[14px] font-semibold text-ink truncate">{productLabel(p)}</div>
                        <div className="text-xs text-ink-3 mt-0.5">
                          Stock: {formatQty(p.current_qty)} {p.unit}
                        </div>
                      </div>
                      <div className="tabular-nums text-sm font-bold text-brand-ink shrink-0">{formatPkr(p.selling_price_paisa)}</div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <div className="bg-surface border border-ink/[0.07] rounded-2xl divide-y divide-slate-100">
            {lines.length === 0 && <div className="p-5 text-sm text-ink-3">No items. Search above to add one.</div>}
            {lines.map((l, i) => (
              <div key={l.product_id} className="p-3.5 sm:px-4 flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="flex-1 min-w-[150px] text-[14px] font-semibold text-ink">{l.name}</span>
                <QtyInput value={l.qty} onChange={(qty) => set(i, { qty })} label={`Quantity (${l.unit}) for ${l.name}`} className={`${field} w-20`} />
                <span className="flex items-center gap-1.5">
                  <span className="text-xs text-ink-3 whitespace-nowrap">{l.unit} × Rs</span>
                  <input
                    value={l.price}
                    inputMode="decimal"
                    onChange={(e) => set(i, { price: e.target.value })}
                    aria-label={`Price for ${l.name}`}
                    className={`${field} w-24`}
                  />
                </span>
                <button
                  type="button"
                  onClick={() => setLines(lines.filter((_, n) => n !== i))}
                  aria-label={`Remove ${l.name}`}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center text-red-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 xl:col-span-4 space-y-3 bg-surface border border-ink/[0.07] rounded-2xl p-4">
          <div className="grid grid-cols-2 gap-2">
            <select value={discountType} onChange={(e) => setDiscountType(e.target.value as DiscountType)} aria-label="Discount type" className={field}>
              <option value="none">No discount</option>
              <option value="fixed">Rs off</option>
              <option value="percent">% off</option>
            </select>
            {discountType !== 'none' && (
              <input value={discount} inputMode="decimal" onChange={(e) => setDiscount(e.target.value)} aria-label="Discount" placeholder="Amount" className={field} />
            )}
          </div>
          <label className="block text-xs font-medium text-ink-3">
            Date and time of sale
            <input
              type="datetime-local"
              value={soldAt}
              max={maxSoldAt}
              onChange={(e) => setSoldAt(e.target.value)}
              className={`${field} w-full mt-1`}
            />
          </label>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Customer name" className={`${field} w-full`} />
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone" inputMode="tel" className={`${field} w-full`} />
          {preview && (
            <div className="rounded-xl bg-brand-tint px-3 py-2.5 text-sm text-ink">
              New total <strong>{formatPkr(preview.bill.total_paisa)}</strong> (was {formatPkr(bill.total_paisa)})
              {preview.refundPaisa > 0 && <div className="font-semibold text-red-700">Give back {formatPkr(preview.refundPaisa)}</div>}
              {owed > 0 && <div className="font-semibold">Still owed {formatPkr(owed)}</div>}
            </div>
          )}
          {(error || problem) && <div role="alert" className="text-sm text-red-700">{error || problem}</div>}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className={`${field} px-4 cursor-pointer`}>
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || !preview}
              onClick={save}
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-brand text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
