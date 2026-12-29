import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { parsePricePaisa, type Entry, type Side } from '../../shared/chachooLedger';
import { productLabel } from '../../shared/productLabel';
import { formatPkr, formatQty } from '../../lib/currency';
import { searchProducts } from '../../lib/searchMatch';
import type { Product } from '../../shared/types';
import { btn, btnPrimary, card, field } from './styles';

export const AddEntryPanel: React.FC<{ products: Product[]; onAdd: (entry: Entry) => void }> = ({ products, onAdd }) => {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<Side>('his');
  const [mode, setMode] = useState<'amount' | 'items'>('amount');
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [deduct, setDeduct] = useState(false);
  const [query, setQuery] = useState('');
  const [product, setProduct] = useState<Product | null>(null);
  const [qty, setQty] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');

  const results = useMemo(
    () => (query.trim() && !product ? searchProducts(products, query, [], false).slice(0, 6).map((m) => m.product) : []),
    [products, query, product]
  );

  const pick = (p: Product) => {
    setProduct(p);
    setQuery('');
    setUnitPrice(String(p.selling_price_paisa / 100));
  };
  const qtyNum = Number(qty);
  const unitPaisa = parsePricePaisa(unitPrice);
  const itemTotal = product && qtyNum > 0 && unitPaisa !== null ? Math.round(qtyNum * unitPaisa) : null;
  const amountPaisa = parsePricePaisa(amount);

  const reset = () => {
    setLabel('');
    setAmount('');
    setDeduct(false);
    setQuery('');
    setProduct(null);
    setQty('1');
    setUnitPrice('');
    setOpen(false);
  };

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const now = new Date().toISOString();
    if (mode === 'items') {
      if (!product || itemTotal === null || itemTotal <= 0) return;
      onAdd({ id: `x:${crypto.randomUUID()}`, side, date: now, label: `${productLabel(product)} × ${formatQty(qtyNum)}`, paisa: itemTotal, source: 'items' });
    } else {
      if (!label.trim() || !amountPaisa) return;
      onAdd({ id: `x:${crypto.randomUUID()}`, side, date: now, label: label.trim(), paisa: deduct ? -amountPaisa : amountPaisa, source: 'manual' });
    }
    reset();
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`${btn} w-full flex max-md:border-0 max-md:bg-rail items-center justify-center gap-2`}>  Add an entry
      </button>
    );
  }

  const seg = (active: boolean) =>
    `min-h-[44px] flex-1 px-3 rounded-lg text-[13px] font-semibold cursor-pointer ${active ? 'bg-surface text-ink' : 'text-ink-2'}`;
  return (
    <form onSubmit={submit} className={`${card} p-4 space-y-3`}>
      <div className="grid grid-cols-2 gap-0.5 p-0.5 bg-rail rounded-xl">
        <button type="button" className={seg(side === 'his')} onClick={() => setSide('his')}>Chachoo owes me</button>
        <button type="button" className={seg(side === 'mine')} onClick={() => setSide('mine')}>I owe Chachoo</button>
      </div>
      <div className="grid grid-cols-2 gap-0.5 p-0.5 bg-rail rounded-xl">
        <button type="button" className={seg(mode === 'amount')} onClick={() => setMode('amount')}>By amount</button>
        <button type="button" className={seg(mode === 'items')} onClick={() => setMode('items')}>By item</button>
      </div>

      {mode === 'amount' ? (
        <>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="What for" aria-label="What for" className={`${field} w-full`} />
          <div className="flex items-center gap-2">
            <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="Amount in PKR" aria-label="Amount in PKR" className={`${field} flex-1`} />
            <label className="flex items-center gap-2 text-[13px] text-ink-2 min-h-[44px]">
              <input type="checkbox" checked={deduct} onChange={(e) => setDeduct(e.target.checked)} className="h-5 w-5 accent-[#4C1D95]" />
              Subtract
            </label>
          </div>
        </>
      ) : (
        <>
          {product ? (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-canvas px-3 py-2.5">
              <span className="text-sm font-medium text-ink">{productLabel(product)}</span>
              <button type="button" onClick={() => setProduct(null)} className="text-xs font-semibold text-ink-2 min-h-[44px] px-2 cursor-pointer">
                Change
              </button>
            </div>
          ) : (
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search for an item" aria-label="Search for an item" className={`${field} w-full pl-10`} />
              {results.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1.5 z-20 bg-surface border border-ink/[0.08] rounded-2xl shadow-lg divide-y divide-slate-100 max-h-64 overflow-y-auto">
                  {results.map((p) => (
                    <button key={p.id} type="button" onClick={() => pick(p)} className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-canvas cursor-pointer">
                      <span className="text-sm font-medium text-ink truncate">{productLabel(p)}</span>
                      <span className="text-xs text-ink-3 tabular-nums shrink-0">{formatPkr(p.selling_price_paisa)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {product && (
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-medium text-ink-3">
                Quantity ({product.unit})
                <input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" className={`${field} w-full mt-1`} />
              </label>
              <label className="text-xs font-medium text-ink-3">
                Price each (PKR)
                <input value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} inputMode="decimal" className={`${field} w-full mt-1`} />
              </label>
              <p className="col-span-2 text-sm text-ink">
                Total <strong className="tabular-nums">{itemTotal !== null ? formatPkr(itemTotal) : '—'}</strong>
              </p>
            </div>
          )}
        </>
      )}

      <div className="flex gap-2">
        <button type="button" className={btn} onClick={reset}>Cancel</button>
        <button
          type="submit"
          className={`${btnPrimary} flex-1`}
          disabled={mode === 'items' ? !product || !itemTotal : !label.trim() || !amountPaisa}
        >
          Add entry
        </button>
      </div>
    </form>
  );
};
