import React, { useEffect, useState } from 'react';
import type { BillWithItems, Product, StockMovement, StockReceiptWithItems } from '../shared/types';
import { customerDisplayName, hasChachooTag } from '../shared/credit';
import { EMPTY_LEDGER, mergeLedgers, normalizeLedger, type Entry, type Ledger, type Side } from '../shared/chachooLedger';
import { formatDateTime, formatPkr, formatQty, pkrToPaisa } from '../lib/currency';

const KEY = 'jff:chachoo';
/** Records made before this stay out of the Chachoo tab. */
const SINCE = '2026-12-25T19:20:22.000Z';
const isChachoo = (s?: string | null) => /chachoo/i.test(s ?? '');
const net = (list: Entry[]) => list.reduce((n, e) => n + (e.side === 'his' ? e.paisa : -e.paisa), 0);
const verdict = (n: number) =>
  n === 0 ? 'All square' : n > 0 ? `Chachoo owes you ${formatPkr(n)}` : `You owe chachoo ${formatPkr(-n)}`;

function load(): Ledger {
  const raw = localStorage.getItem(KEY);
  try {
    return raw ? normalizeLedger(JSON.parse(raw)) : EMPTY_LEDGER;
  } catch {
    return EMPTY_LEDGER;
  }
}

/** Runs in App so a removal's price is saved as soon as it happens. */
export function useChachooLedger(
  products: Product[],
  movements: StockMovement[],
  receipts: StockReceiptWithItems[],
  bills: BillWithItems[],
  authToken: string | null = null,
  isOnline = true
) {
  const [ledger, setLedger] = useState<Ledger>(load);
  const [pulled, setPulled] = useState(false);

  // Keep a copy on the server (so it is shared between phones and backed up): pull and merge once, then push changes.
  useEffect(() => {
    setPulled(false);
    if (!authToken || !isOnline) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/chachoo', { headers: { Authorization: `Bearer ${authToken}` } });
        if (!res.ok) return;
        const { ledger: remote } = (await res.json()) as { ledger: unknown };
        if (cancelled) return;
        if (remote) setLedger((local) => mergeLedgers(local, normalizeLedger(remote)));
        setPulled(true);
      } catch {
        // Offline or server without this feature: the phone's own copy keeps working.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authToken, isOnline]);

  useEffect(() => {
    if (!authToken || !isOnline || !pulled) return;
    const timer = setTimeout(() => {
      void fetch('/api/chachoo', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ ledger }),
      }).catch(() => undefined);
    }, 1500);
    return () => clearTimeout(timer);
  }, [ledger, authToken, isOnline, pulled]);

  useEffect(() => {
    setLedger((prev) => {
      const seen = { ...prev.seen };
      const put = (ok: boolean, e: Entry) => {
        if (ok && e.date >= SINCE) seen[e.id] = e;
        else delete seen[e.id];
      };
      for (const m of movements) {
        if (m.reference_type !== 'manual' || m.qty_change >= 0 || !isChachoo(m.reason) || !products.length) continue;
        const id = `m:${m.tx_id}`;
        // The price of the latest delivery before this removal; the product's cost if it never had one.
        const lastIn = receipts
          .filter((r) => !r.voided_at && r.received_at <= m.created_at && r.items.some((i) => i.product_id === m.product_id))
          .sort((a, b) => b.received_at.localeCompare(a.received_at))[0];
        const cost =
          lastIn?.items.find((i) => i.product_id === m.product_id)?.unit_cost_paisa ??
          products.find((p) => p.id === m.product_id)?.purchase_cost_paisa ??
          0;
        // Keep the first saved amount so later price changes do not rewrite it.
        put(true, seen[id] ?? {
          id, side: 'his', date: m.created_at,
          label: `${m.product_name ?? 'Item'} × ${formatQty(-m.qty_change)}`,
          paisa: Math.round(-m.qty_change * cost),
        });
      }
      for (const r of receipts) {
        r.items.forEach((i, n) =>
          put(isChachoo(r.supplier_name) && !r.voided_at, {
            id: `r:${r.client_tx_id}:${n}`, side: 'mine', date: r.received_at,
            label: `${i.product_name ?? products.find((p) => p.id === i.product_id)?.name ?? 'Item'} × ${formatQty(i.qty)}`,
            paisa: i.line_cost_paisa,
          })
        );
      }
      // A bill counts here only when its customer name carries the tag, e.g. "Pizza Hub /chachoo". It counts at the full selling price.
      for (const b of bills) {
        put(hasChachooTag(b.customer_name) && b.status !== 'voided', {
          id: `b:${b.client_tx_id}`, side: 'his', date: b.created_at,
          label: `Bill ${b.receipt_number} · ${customerDisplayName(b.customer_name) || 'Sale'}`,
          paisa: b.total_paisa,
        });
      }
      return { ...prev, seen };
    });
  }, [products, movements, receipts, bills]);

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(ledger));
  }, [ledger]);

  return [ledger, setLedger] as const;
}

export default function ChachooPage({ state }: { state: ReturnType<typeof useChachooLedger> }) {
  const [ledger, setLedger] = state;
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [side, setSide] = useState<Side>('his');
  const [kind, setKind] = useState<'expense' | 'deduction'>('expense');

  const settled = new Set(ledger.settledIds);
  const open = Object.values(ledger.seen)
    .filter((e) => !settled.has(e.id) && e.date >= SINCE)
    .sort((a, b) => b.date.localeCompare(a.date));

  const add = (ev: React.FormEvent) => {
    ev.preventDefault();
    const paisa = pkrToPaisa(amount);
    if (!label.trim() || !(paisa > 0)) return;
    const id = `x:${crypto.randomUUID()}`;
    const entry: Entry = { id, side, date: new Date().toISOString(), label: label.trim(), paisa: kind === 'expense' ? paisa : -paisa };
    setLedger((l) => ({ ...l, seen: { ...l.seen, [id]: entry } }));
    setLabel('');
    setAmount('');
  };

  const remove = (id: string) =>
    setLedger((l) => {
      const seen = { ...l.seen };
      delete seen[id];
      return { ...l, seen, removed: [...l.removed, id] };
    });

  const settle = () => {
    if (!window.confirm(`Settle now? ${verdict(net(open))}.`)) return;
    setLedger((l) => ({
      ...l,
      settledIds: [...l.settledIds, ...open.map((e) => e.id)],
      history: [{ id: crypto.randomUUID(), date: new Date().toISOString(), entries: open }, ...l.history],
    }));
  };

  const rows = (list: Entry[], removable: boolean) =>
    list.map((e) => (
      <li key={e.id} className="flex justify-between gap-3 py-1.5 text-[13px]">
        <span>{e.label} <span className="text-ink-3">· {formatDateTime(e.date)}</span></span>
        <span className="whitespace-nowrap">
          {formatPkr(e.paisa)}
          {removable && e.id.startsWith('x:') && (
            <button type="button" onClick={() => remove(e.id)} className="ml-2 text-ink-3" aria-label="Delete entry">✕</button>
          )}
        </span>
      </li>
    ));

  const card = 'rounded-2xl border border-slate-200 bg-white p-4';
  const field = 'min-h-[40px] rounded-xl border border-slate-200 px-3 text-sm';

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      <h1 className="text-xl font-semibold">Chachoo</h1>
      <div className={`${card} flex flex-wrap items-center justify-between gap-3`}>
        <strong>{verdict(net(open))}</strong>
        <button type="button" onClick={settle} disabled={!open.length} className={`${field} font-medium disabled:opacity-40`}>Settle</button>
      </div>

      <form onSubmit={add} className={`${card} flex flex-wrap gap-2`}>
        <select value={side} onChange={(e) => setSide(e.target.value as Side)} className={field} aria-label="Which bill">
          <option value="his">Chachoo owes me</option>
          <option value="mine">I owe chachoo</option>
        </select>
        <select value={kind} onChange={(e) => setKind(e.target.value as 'expense' | 'deduction')} className={field} aria-label="Type">
          <option value="expense">Expense (adds)</option>
          <option value="deduction">Deduction (subtracts)</option>
        </select>
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="What for" className={field} />
        <input value={amount} onChange={(e) => setAmount(e.target.value)} type="number" min="0" step="0.01" placeholder="Rs" className={field} />
        <button type="submit" className={`${field} font-medium`}>Add</button>
      </form>

      <div className="grid gap-4 lg:grid-cols-2">
        {(['his', 'mine'] as const).map((s) => {
          const list = open.filter((e) => e.side === s);
          return (
            <section key={s} className={card}>
              <h2 className="font-semibold">{s === 'his' ? 'Chachoo owes me' : 'I owe chachoo'}</h2>
              <ul className="divide-y divide-slate-100">{rows(list, true)}</ul>
              <p className="mt-2 text-right font-semibold">Total {formatPkr(list.reduce((n, e) => n + e.paisa, 0))}</p>
            </section>
          );
        })}
      </div>

      {ledger.history.map((h) => (
        <details key={h.id} className={card}>
          <summary className="cursor-pointer text-sm">Settled {formatDateTime(h.date)} · {verdict(net(h.entries))}</summary>
          {(['his', 'mine'] as const).map((s) => (
            <div key={s} className="mt-2">
              <p className="text-[13px] font-semibold">{s === 'his' ? 'Chachoo owed me' : 'I owed chachoo'}</p>
              <ul>{rows(h.entries.filter((e) => e.side === s), false)}</ul>
            </div>
          ))}
        </details>
      ))}
    </div>
  );
}
