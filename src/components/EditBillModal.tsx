import React, { useState } from 'react';
import type { BillWithItems, DiscountType, Product } from '../shared/types.ts';
import { applyEdit, type BillEdit } from '../shared/billMoney.ts';
import { productLabel } from '../shared/productLabel.ts';
import { formatPkr } from '../lib/currency.ts';
import { ModalFrame } from './ModalFrame.tsx';
import { QtyInput } from './QtyInput.tsx';

const field = 'min-h-[38px] px-2.5 rounded-lg border border-ink/[0.15] bg-surface text-sm text-ink';

export const EditBillModal: React.FC<{
  bill: BillWithItems;
  products: Product[];
  onClose: () => void;
  onSave: (edit: BillEdit) => Promise<void>;
}> = ({ bill, products, onClose, onSave }) => {
  const [lines, setLines] = useState(() =>
    bill.items.map((i) => ({ product_id: i.product_id, name: i.product_name_snapshot, unit: i.unit_snapshot, qty: i.qty, price: String(i.unit_price_paisa / 100) }))
  );
  const [discountType, setDiscountType] = useState<DiscountType>(bill.discount_type);
  const [discount, setDiscount] = useState(String(bill.discount_value || ''));
  const [name, setName] = useState(bill.customer_name ?? '');
  const [phone, setPhone] = useState(bill.customer_phone ?? '');
  const [editId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const edit: BillEdit = {
    edit_id: editId,
    base_revision: bill.revision ?? 0,
    items: lines.map((l) => ({ product_id: l.product_id, qty: l.qty, unit_price_paisa: Math.round(Number(l.price) * 100) })),
    discount_type: discountType,
    discount_value: Number(discount) || 0,
    customer_name: name,
    customer_phone: phone,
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
    <ModalFrame onClose={onClose} label="Edit bill" className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-3">
      <div className="bg-surface rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5 space-y-3 shadow-xl">
        <h2 className="text-lg font-semibold text-ink">Edit {bill.receipt_number}</h2>
        {lines.map((l, i) => (
          <div key={l.product_id} className="flex flex-wrap items-center gap-2 border-b border-ink/[0.08] pb-2">
            <span className="flex-1 min-w-[140px] text-sm text-ink">{l.name}</span>
            <QtyInput value={l.qty} onChange={(qty) => set(i, { qty })} label={`Quantity (${l.unit}) for ${l.name}`} className={`${field} w-20`} />
            <span className="text-xs text-ink-3">{l.unit} × Rs</span>
            <input value={l.price} inputMode="decimal" onChange={(e) => set(i, { price: e.target.value })} aria-label={`Price for ${l.name}`} className={`${field} w-24`} />
            <button type="button" onClick={() => setLines(lines.filter((_, n) => n !== i))} className="text-xs font-semibold text-red-700 cursor-pointer">Remove</button>
          </div>
        ))}
        <select
          value=""
          aria-label="Add an item"
          className={`${field} w-full`}
          onChange={(e) => {
            const p = products.find((x) => x.id === e.target.value);
            if (p) setLines([...lines, { product_id: p.id, name: productLabel(p), unit: p.unit, qty: 1, price: String(p.selling_price_paisa / 100) }]);
          }}
        >
          <option value="">Add an item…</option>
          {products.filter((p) => p.is_active === 1 && !lines.some((l) => l.product_id === p.id)).map((p) => (
            <option key={p.id} value={p.id}>{productLabel(p)}</option>
          ))}
        </select>
        <div className="flex flex-wrap gap-2">
          <select value={discountType} onChange={(e) => setDiscountType(e.target.value as DiscountType)} aria-label="Discount type" className={field}>
            <option value="none">No discount</option>
            <option value="fixed">Rs off</option>
            <option value="percent">% off</option>
          </select>
          {discountType !== 'none' && (
            <input value={discount} inputMode="decimal" onChange={(e) => setDiscount(e.target.value)} aria-label="Discount" className={`${field} w-24`} />
          )}
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Customer name" className={`${field} flex-1 min-w-[130px]`} />
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone" className={`${field} w-36`} />
        </div>
        {preview && (
          <div className="rounded-lg bg-brand-tint px-3 py-2 text-sm text-ink">
            New total <strong>{formatPkr(preview.bill.total_paisa)}</strong> (was {formatPkr(bill.total_paisa)})
            {preview.refundPaisa > 0 && <div className="font-semibold text-red-700">Give back {formatPkr(preview.refundPaisa)}</div>}
            {owed > 0 && <div className="font-semibold">Still owed {formatPkr(owed)}</div>}
          </div>
        )}
        {(error || problem) && <div className="text-sm text-red-700">{error || problem}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={`${field} px-4 cursor-pointer`}>Cancel</button>
          <button type="button" disabled={busy || !preview} onClick={save} className="min-h-[38px] px-4 rounded-lg bg-brand text-white text-sm font-semibold disabled:opacity-50 cursor-pointer">Save changes</button>
        </div>
      </div>
    </ModalFrame>
  );
};
