import React, { useMemo, useState } from 'react';
import { ChevronDown, Plus, Search } from 'lucide-react';
import {
  buildView,
  parsePricePaisa,
  settlementEntries,
  withMark,
  type Entry,
  type EntrySource,
  type Side,
  type ViewEntry,
} from '../shared/chachooLedger';
import { productLabel } from '../shared/productLabel';
import { formatDateTime, formatPkr, formatQty } from '../lib/currency';
import { searchProducts } from '../lib/searchMatch';
import type { Product } from '../shared/types';
import type { ChachooState } from '../lib/useChachooLedger';

const SOURCE_LABEL: Record<EntrySource, string> = {
  bill: 'Bill',
  delivery: 'Delivery',
  removal: 'Stock out',
  manual: 'Manual',
  items: 'Items',
};

const card = 'rounded-2xl border border-ink/[0.07] bg-surface';
const field =
  'min-h-[44px] rounded-xl border border-ink/[0.15] bg-surface px-3 text-sm text-ink focus:outline-none focus:ring-3 focus:ring-brand-ink/15 focus:border-brand-ink';
const btn =
  'min-h-[44px] px-4 rounded-xl border border-ink/[0.15] text-[13px] font-semibold text-ink hover:bg-canvas cursor-pointer disabled:opacity-40 disabled:cursor-default';
const btnPrimary =
  'min-h-[44px] px-4 rounded-xl bg-brand text-white text-[13px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default';

const dayKey = (iso: string) => new Date(iso).toDateString();
function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86400_000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-PK', { weekday: 'short', day: 'numeric', month: 'short' });
}

const verdict = (n: number) =>
  n === 0 ? 'All square' : n > 0 ? `Chachoo owes you ${formatPkr(n)}` : `You owe Chachoo ${formatPkr(-n)}`;

type Action = 'ignore' | 'count' | 'remove' | 'restore' | 'pull' | 'price' | 'reset';

const EntryRow: React.FC<{
  entry: ViewEntry;
  mode: 'open' | 'ignored' | 'removed' | 'older';
  onAct: (entry: ViewEntry, action: Action, price?: number) => void;
}> = ({ entry, mode, onAct }) => {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const dim = mode !== 'open';
  const negative = entry.paisa < 0;

  const save = () => {
    const paisa = parsePricePaisa(text, negative);
    if (paisa === null) return;
    onAct(entry, 'price', paisa);
    setEditing(false);
    setExpanded(false);
  };

  const actions: { label: string; action: Action }[] =
    mode === 'open'
      ? [{ label: 'Ignore', action: 'ignore' }, { label: 'Remove', action: 'remove' }]
      : mode === 'ignored'
        ? [{ label: 'Count again', action: 'count' }, { label: 'Remove', action: 'remove' }]
        : mode === 'removed'
          ? [{ label: 'Put back', action: 'restore' }]
          : [{ label: 'Pull in', action: 'pull' }];

  return (
    <li className="py-1">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full min-h-[56px] py-2 flex items-start justify-between gap-3 text-left cursor-pointer"
      >
        <span className="min-w-0">
          <span className={`block text-[14px] font-medium leading-snug ${dim ? 'text-ink-3' : 'text-ink'}`}>{entry.label}</span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3">
            {entry.source && (
              <span className="rounded-md bg-ink/[0.06] px-1.5 py-0.5 text-[11px] font-semibold text-ink-2">
                {SOURCE_LABEL[entry.source]}
              </span>
            )}
            <span>{formatDateTime(entry.date)}</span>
            {mode === 'ignored' && <span className="font-semibold text-ink-2">Ignored</span>}
          </span>
        </span>
        <span className="shrink-0 text-right tabular-nums">
          <span className={`block text-[15px] font-semibold ${dim ? 'text-ink-3 line-through' : 'text-ink'}`}>
            {formatPkr(entry.amount)}
          </span>
          {entry.edited && <span className="block text-xs text-ink-3">was {formatPkr(entry.originalAmount)}</span>}
        </span>
      </button>

      {expanded && !editing && (
        <div className="pb-2 flex flex-wrap gap-2">
          {mode !== 'removed' && mode !== 'older' && (
            <button
              type="button"
              className={btn}
              onClick={() => {
                setText(String(Math.abs(entry.amount) / 100));
                setEditing(true);
              }}
            >
              Edit price
            </button>
          )}
          {entry.edited && (
            <button type="button" className={btn} onClick={() => { onAct(entry, 'reset'); setExpanded(false); }}>
              Use original price
            </button>
          )}
          {actions.map((a) => (
            <button
              key={a.action}
              type="button"
              className={a.action === 'remove' ? `${btn} text-red-700 border-red-200` : btn}
              onClick={() => {
                onAct(entry, a.action);
                setExpanded(false);
              }}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}

      {expanded && editing && (
        <div className="pb-2 flex flex-wrap items-center gap-2">
          <span className="text-xs text-ink-3">PKR</span>
          <input
            autoFocus
            value={text}
            inputMode="decimal"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && save()}
            aria-label="New price"
            className={`${field} w-32`}
          />
          <button type="button" className={btnPrimary} disabled={parsePricePaisa(text, negative) === null} onClick={save}>
            Save
          </button>
          <button type="button" className={btn} onClick={() => setEditing(false)}>
            Cancel
          </button>
        </div>
      )}
    </li>
  );
};

const Group: React.FC<{
  title: string;
  entries: ViewEntry[];
  mode: 'open' | 'ignored' | 'removed' | 'older';
  empty: string;
  onAct: (entry: ViewEntry, action: Action, price?: number) => void;
}> = ({ entries, mode, empty, onAct }) => {
  if (entries.length === 0) return <p className="py-3 text-sm text-ink-3">{empty}</p>;
  const days: { key: string; label: string; items: ViewEntry[] }[] = [];
  for (const e of entries) {
    const key = dayKey(e.date);
    const last = days[days.length - 1];
    if (last && last.key === key) last.items.push(e);
    else days.push({ key, label: dayLabel(e.date), items: [e] });
  }
  return (
    <div>
      {days.map((d) => (
        <div key={d.key}>
          <p className="pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-3">{d.label}</p>
          <ul className="divide-y divide-ink/[0.06]">
            {d.items.map((e) => (
              <EntryRow key={e.id} entry={e} mode={mode} onAct={onAct} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
};

const Fold: React.FC<{ title: string; count: number; hint?: string; children: React.ReactNode }> = ({ title, count, hint, children }) => {
  const [open, setOpen] = useState(false);
  if (count === 0) return null;
  return (
    <section className={card}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full min-h-[52px] px-4 flex items-center justify-between gap-3 text-left cursor-pointer"
      >
        <span>
          <span className="text-sm font-semibold text-ink">
            {title} <span className="text-ink-3 font-medium">({count})</span>
          </span>
          {hint && <span className="block text-xs text-ink-3">{hint}</span>}
        </span>
        <ChevronDown className={`w-4 h-4 text-ink-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="px-4 pb-3 border-t border-ink/[0.06]">{children}</div>}
    </section>
  );
};

const AddPanel: React.FC<{ products: Product[]; onAdd: (entry: Entry) => void }> = ({ products, onAdd }) => {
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
      <button type="button" onClick={() => setOpen(true)} className={`${btn} w-full flex items-center justify-center gap-2`}>
        <Plus className="w-4 h-4" /> Add an entry
      </button>
    );
  }

  const seg = (active: boolean) =>
    `min-h-[44px] flex-1 px-3 rounded-lg text-[13px] font-semibold cursor-pointer ${active ? 'bg-surface text-ink shadow-xs' : 'text-ink-2'}`;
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

export default function ChachooPage({ state }: { state: ChachooState }) {
  const { ledger, setLedger, derived, products } = state;
  const view = useMemo(() => buildView(ledger, derived), [ledger, derived]);

  const act = (entry: ViewEntry, action: Action, price?: number) => {
    const at = new Date().toISOString();
    setLedger((l) => {
      switch (action) {
        case 'ignore': return withMark(l, entry.id, { state: 'ignored' }, at);
        case 'count':
        case 'restore':
        case 'pull': return withMark(l, entry.id, { state: 'counted' }, at);
        case 'remove': return withMark(l, entry.id, { state: 'removed' }, at);
        case 'price': return withMark(l, entry.id, { state: l.marks[entry.id]?.state ?? 'counted', price: price ?? null }, at);
        case 'reset': return withMark(l, entry.id, { price: null }, at);
      }
    });
  };

  const addEntry = (entry: Entry) => setLedger((l) => ({ ...l, entries: { ...l.entries, [entry.id]: entry } }));

  const settle = () => {
    if (!window.confirm(`Settle now? ${verdict(view.net)}. Ignored and removed entries are left as they are.`)) return;
    setLedger((l) => ({
      ...l,
      settledIds: [...l.settledIds, ...view.open.map((e) => e.id)],
      history: [{ id: crypto.randomUUID(), date: new Date().toISOString(), entries: settlementEntries(view.open) }, ...l.history],
    }));
  };

  const sideList = (side: Side) => view.open.filter((e) => e.side === side);
  const total = (side: Side) => (side === 'his' ? view.owedToMe : view.iOwe);

  return (
    <div className="p-4 sm:p-6 max-w-3xl w-full mx-auto space-y-4 pb-24 md:pb-8">
      <h1 className="text-xl font-semibold text-ink">Chachoo</h1>

      <section className={`${card} p-5`} aria-label="Balance">
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">Balance</p>
        <p className="mt-1 text-sm text-ink-2">
          {view.net === 0 ? 'All square' : view.net > 0 ? 'Chachoo owes you' : 'You owe Chachoo'}
        </p>
        <p className="text-3xl font-semibold text-ink tabular-nums">{formatPkr(Math.abs(view.net))}</p>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-xl bg-canvas px-3 py-2.5">
            <dt className="text-xs text-ink-3">Chachoo owes you</dt>
            <dd className="font-semibold text-ink tabular-nums">{formatPkr(view.owedToMe)}</dd>
          </div>
          <div className="rounded-xl bg-canvas px-3 py-2.5">
            <dt className="text-xs text-ink-3">You owe Chachoo</dt>
            <dd className="font-semibold text-ink tabular-nums">{formatPkr(view.iOwe)}</dd>
          </div>
        </dl>
        <button type="button" onClick={settle} disabled={view.open.length === 0} className={`${btnPrimary} mt-4 w-full sm:w-auto`}>
          Settle up
        </button>
      </section>

      <AddPanel products={products} onAdd={addEntry} />

      {(['his', 'mine'] as const).map((side) => (
        <section key={side} className={`${card} px-4 pt-3 pb-4`}>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-[15px] font-semibold text-ink">{side === 'his' ? 'Chachoo owes you' : 'You owe Chachoo'}</h2>
            <span className="text-[15px] font-semibold text-ink tabular-nums">{formatPkr(total(side))}</span>
          </div>
          <Group title="" entries={sideList(side)} mode="open" empty="Nothing here yet." onAct={act} />
        </section>
      ))}

      <Fold title="Ignored" count={view.ignored.length} hint="Shown here, left out of the balance">
        <Group title="" entries={view.ignored} mode="ignored" empty="" onAct={act} />
      </Fold>
      <Fold title="Removed" count={view.removed.length} hint="Put any of these back">
        <Group title="" entries={view.removed} mode="removed" empty="" onAct={act} />
      </Fold>
      <Fold title="Older records" count={view.older.length} hint="From before the Chachoo tab started. Pull in the ones you want">
        <Group title="" entries={view.older} mode="older" empty="" onAct={act} />
      </Fold>

      {ledger.history.length > 0 && (
        <Fold title="Settled" count={ledger.history.length}>
          {ledger.history.map((h) => (
            <details key={h.id} className="py-2 border-b border-ink/[0.06] last:border-0">
              <summary className="min-h-[44px] flex items-center cursor-pointer text-sm text-ink">
                {formatDateTime(h.date)} · {verdict(h.entries.reduce((n, e) => n + (e.side === 'his' ? e.paisa : -e.paisa), 0))}
              </summary>
              <ul className="divide-y divide-ink/[0.06]">
                {h.entries.map((e) => (
                  <li key={e.id} className="py-2 flex justify-between gap-3 text-[13px]">
                    <span className="text-ink-2">
                      {e.label} <span className="text-ink-3">· {e.side === 'his' ? 'owed you' : 'you owed'}</span>
                    </span>
                    <span className="tabular-nums whitespace-nowrap">{formatPkr(e.paisa)}</span>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </Fold>
      )}
    </div>
  );
}
