import { useEffect, useMemo, useRef, useState } from 'react';
import type { BillWithItems, Product, StockMovement, StockReceiptWithItems } from '../shared/types';
import { customerDisplayName, hasChachooTag } from '../shared/credit';
import {
  EMPTY_LEDGER,
  deriveEntries,
  mergeLedgers,
  normalizeLedger,
  type Entry,
  type Ledger,
} from '../shared/chachooLedger';
import { formatQty } from './currency';

const KEY = 'jff:chachoo';
const isChachoo = (s?: string | null) => /chachoo/i.test(s ?? '');

function load(): Ledger {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? normalizeLedger(JSON.parse(raw)) : EMPTY_LEDGER;
  } catch {
    return EMPTY_LEDGER;
  }
}

/**
 * The Chachoo ledger: the owner's choices and hand-typed entries (saved here and on the server), plus entries
 * rebuilt from bills, deliveries and stock removals. Lives in App so a removal's price is locked in as it happens.
 */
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
  const serverCopy = useRef('');

  // Keep a copy on the server (shared between phones, included in backups): pull and merge once, then push changes.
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
        serverCopy.current = remote ? JSON.stringify(normalizeLedger(remote)) : '';
        if (remote) setLedger((local) => mergeLedgers(local, normalizeLedger(remote)));
        setPulled(true);
      } catch {
        // Offline, or a server without this feature: the phone's own copy keeps working.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authToken, isOnline]);

  useEffect(() => {
    if (!authToken || !isOnline || !pulled) return;
    const body = JSON.stringify(ledger);
    if (body === serverCopy.current) return;
    const timer = setTimeout(() => {
      void fetch('/api/chachoo', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ ledger }),
      })
        .then((res) => {
          if (res.ok) serverCopy.current = body;
        })
        .catch(() => undefined);
    }, 1500);
    return () => clearTimeout(timer);
  }, [ledger, authToken, isOnline, pulled]);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(ledger));
    } catch {
      // Storage full or blocked: the server copy still holds it.
    }
  }, [ledger]);

  const derived = useMemo(
    () =>
      deriveEntries({
        movements,
        receipts,
        bills,
        products,
        locked: ledger.entries,
        isChachoo,
        hasTag: hasChachooTag,
        displayName: customerDisplayName,
        qty: formatQty,
      }),
    [movements, receipts, bills, products, ledger.entries]
  );

  // Save the price of each stock removal the first time it is seen, so a later cost change cannot rewrite it.
  useEffect(() => {
    const fresh = derived.filter((e: Entry) => e.id.startsWith('m:') && !ledger.entries[e.id]);
    if (!fresh.length) return;
    setLedger((l) => ({ ...l, entries: { ...l.entries, ...Object.fromEntries(fresh.map((e: Entry) => [e.id, e])) } }));
  }, [derived, ledger.entries]);

  return { ledger, setLedger, derived, products };
}

export type ChachooState = ReturnType<typeof useChachooLedger>;
