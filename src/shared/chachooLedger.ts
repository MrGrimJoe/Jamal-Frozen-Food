/** 'his' = chachoo owes me, 'mine' = I owe chachoo. */
export type Side = 'his' | 'mine';
export type EntrySource = 'bill' | 'delivery' | 'removal' | 'manual' | 'items';

export interface Entry {
  id: string;
  side: Side;
  date: string;
  label: string;
  /** Amount in paisa. Negative for a hand-typed deduction. */
  paisa: number;
  source?: EntrySource;
}

/** What the owner decided about one entry. `counted` is an explicit "yes, include it". */
export type MarkState = 'counted' | 'ignored' | 'removed';
export interface Mark {
  state: MarkState;
  /** Replacement amount in paisa; null or absent keeps the entry's own amount. */
  price?: number | null;
  /** When the choice was made. The newest choice wins when two phones disagree. */
  at: string;
}

export interface Settlement { id: string; date: string; entries: Entry[] }

export interface Ledger {
  /** Hand-typed entries ("x:") and removals priced when they happened ("m:"). Bills and deliveries are never stored. */
  entries: Record<string, Entry>;
  marks: Record<string, Mark>;
  settledIds: string[];
  history: Settlement[];
  /** Entries deleted for good in an earlier version; kept so they never come back from another phone. */
  removed: string[];
}

/** Records made before this stay out of the Chachoo tab unless they are pulled in. */
export const CHACHOO_SINCE = '2026-12-25T19:20:22.000Z';

export const EMPTY_LEDGER: Ledger = { entries: {}, marks: {}, settledIds: [], history: [], removed: [] };

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

export function normalizeLedger(raw: unknown): Ledger {
  const r = (isObject(raw) ? raw : {}) as Record<string, unknown>;
  // Older copies called the stored entries "seen" and also kept bills and deliveries in it; those are rebuilt now.
  const stored = isObject(r.entries) ? r.entries : isObject(r.seen) ? r.seen : {};
  const entries: Record<string, Entry> = {};
  for (const [id, e] of Object.entries(stored)) {
    if ((id.startsWith('x:') || id.startsWith('m:')) && isObject(e)) entries[id] = e as unknown as Entry;
  }
  const marks: Record<string, Mark> = {};
  if (isObject(r.marks)) {
    for (const [id, m] of Object.entries(r.marks)) {
      if (isObject(m) && (m.state === 'counted' || m.state === 'ignored' || m.state === 'removed')) {
        marks[id] = { state: m.state, price: typeof m.price === 'number' ? m.price : null, at: typeof m.at === 'string' ? m.at : '' };
      }
    }
  }
  return {
    entries,
    marks,
    settledIds: Array.isArray(r.settledIds) ? (r.settledIds as string[]) : [],
    history: Array.isArray(r.history) ? (r.history as Settlement[]) : [],
    removed: Array.isArray(r.removed) ? (r.removed as string[]) : [],
  };
}

/**
 * Combine this phone's ledger with the server's copy.
 * Only hand-typed entries and priced removals are copied across; bills and deliveries are rebuilt on every phone.
 * For ignore/remove/price choices the most recent one wins.
 */
export function mergeLedgers(local: Ledger, remote: Ledger): Ledger {
  const removed = [...new Set([...local.removed, ...remote.removed])];
  const gone = new Set(removed);
  const entries: Record<string, Entry> = { ...remote.entries, ...local.entries };
  for (const id of gone) delete entries[id];

  const marks: Record<string, Mark> = { ...local.marks };
  for (const [id, m] of Object.entries(remote.marks)) {
    const mine = marks[id];
    if (!mine || m.at > mine.at) marks[id] = m;
  }

  const history = new Map<string, Settlement>();
  for (const h of [...remote.history, ...local.history]) history.set(h.id, h);
  return {
    entries,
    marks,
    settledIds: [...new Set([...local.settledIds, ...remote.settledIds])],
    history: [...history.values()].sort((a, b) => b.date.localeCompare(a.date)),
    removed,
  };
}

export interface ViewEntry extends Entry {
  /** The amount actually counted (the edited price when there is one). */
  amount: number;
  /** The entry's own amount, shown as "was ..." when the price was edited. */
  originalAmount: number;
  edited: boolean;
  mark?: Mark;
}

export interface LedgerView {
  open: ViewEntry[];
  ignored: ViewEntry[];
  removed: ViewEntry[];
  older: ViewEntry[];
  owedToMe: number;
  iOwe: number;
  net: number;
}

export const netOf = (list: Pick<Entry, 'side' | 'paisa'>[]) =>
  list.reduce((n, e) => n + (e.side === 'his' ? e.paisa : -e.paisa), 0);

/**
 * Sort every entry into what the owner sees: counted, ignored, removed, or "older" (before the start date and
 * not pulled in). `derived` are the entries rebuilt from bills, deliveries and priced removals.
 */
export function buildView(ledger: Ledger, derived: Entry[], since = CHACHOO_SINCE): LedgerView {
  const byId = new Map<string, Entry>();
  for (const e of derived) byId.set(e.id, e);
  for (const e of Object.values(ledger.entries)) if (!byId.has(e.id)) byId.set(e.id, e);

  const settled = new Set(ledger.settledIds);
  const hidden = new Set(ledger.removed);
  const view: LedgerView = { open: [], ignored: [], removed: [], older: [], owedToMe: 0, iOwe: 0, net: 0 };

  for (const e of byId.values()) {
    if (settled.has(e.id) || hidden.has(e.id)) continue;
    const mark = ledger.marks[e.id];
    const amount = typeof mark?.price === 'number' ? mark.price : e.paisa;
    const item: ViewEntry = { ...e, amount, originalAmount: e.paisa, edited: amount !== e.paisa, mark };
    if (mark?.state === 'removed') view.removed.push(item);
    else if (mark?.state === 'ignored') view.ignored.push(item);
    else if (mark?.state === 'counted' || e.date >= since) view.open.push(item);
    else view.older.push(item);
  }

  const newest = (a: ViewEntry, b: ViewEntry) => b.date.localeCompare(a.date);
  for (const list of [view.open, view.ignored, view.removed, view.older]) list.sort(newest);
  for (const e of view.open) {
    if (e.side === 'his') view.owedToMe += e.amount;
    else view.iOwe += e.amount;
  }
  view.net = view.owedToMe - view.iOwe;
  return view;
}

/** Entries as they were when settled, with the amounts that were counted. */
export function settlementEntries(open: ViewEntry[]): Entry[] {
  return open.map(({ amount, originalAmount: _o, edited: _e, mark: _m, ...rest }) => ({ ...rest, paisa: amount }));
}

/** Record a choice. A newer choice always replaces an older one, and choosing "counted" with no price clears the mark's effect. */
export function withMark(ledger: Ledger, id: string, patch: Partial<Pick<Mark, 'state' | 'price'>>, at: string): Ledger {
  const current = ledger.marks[id];
  const next: Mark = {
    state: patch.state ?? current?.state ?? 'counted',
    price: 'price' in patch ? (patch.price ?? null) : (current?.price ?? null),
    at,
  };
  return { ...ledger, marks: { ...ledger.marks, [id]: next } };
}

/** Parse what someone typed as a price ("1,250.50") into paisa; null when it is not a usable amount. */
export function parsePricePaisa(text: string, keepNegative = false): number | null {
  const n = Number(text.replace(/,/g, '').trim());
  if (!text.trim() || !Number.isFinite(n) || n < 0) return null;
  const paisa = Math.round(n * 100);
  return keepNegative ? -paisa : paisa;
}

export interface DeriveInput {
  movements: { tx_id: string; product_id: string; qty_change: number; reference_type: string; reason?: string | null; created_at: string; product_name?: string | null }[];
  receipts: {
    client_tx_id: string;
    supplier_name?: string | null;
    received_at: string;
    created_at?: string;
    voided_at?: string | null;
    items: { product_id: string; qty: number; unit_cost_paisa: number; line_cost_paisa: number; product_name?: string | null }[];
  }[];
  bills: {
    client_tx_id: string;
    customer_name?: string | null;
    receipt_number: string;
    status: string;
    created_at: string;
    total_paisa: number;
  }[];
  products: { id: string; name: string; purchase_cost_paisa: number }[];
  /** Prices already saved for earlier removals, so later cost changes do not rewrite them. */
  locked: Record<string, Entry>;
  isChachoo: (s?: string | null) => boolean;
  hasTag: (s?: string | null) => boolean;
  displayName: (s?: string | null) => string;
  qty: (n: number) => string;
}

/** Everything the shop data says belongs on the Chachoo tab, before any choices or start date are applied. */
export function deriveEntries(input: DeriveInput): Entry[] {
  const out: Entry[] = [];
  const { products, receipts, locked } = input;

  for (const m of input.movements) {
    if (m.reference_type !== 'manual' || m.qty_change >= 0 || !input.isChachoo(m.reason) || !products.length) continue;
    const id = `m:${m.tx_id}`;
    if (locked[id]) {
      out.push(locked[id]);
      continue;
    }
    // The price of the latest delivery before this removal; the product's own cost if it never had one.
    const lastIn = receipts
      .filter((r) => !r.voided_at && r.received_at <= m.created_at && r.items.some((i) => i.product_id === m.product_id))
      .sort((a, b) => b.received_at.localeCompare(a.received_at))[0];
    const cost =
      lastIn?.items.find((i) => i.product_id === m.product_id)?.unit_cost_paisa ??
      products.find((p) => p.id === m.product_id)?.purchase_cost_paisa ??
      0;
    out.push({
      id,
      side: 'his',
      date: m.created_at,
      label: `${m.product_name ?? 'Item'} × ${input.qty(-m.qty_change)}`,
      paisa: Math.round(-m.qty_change * cost),
      source: 'removal',
    });
  }

  for (const r of receipts) {
    if (!input.isChachoo(r.supplier_name) || r.voided_at) continue;
    r.items.forEach((i, n) =>
      out.push({
        id: `r:${r.client_tx_id}:${n}`,
        side: 'mine',
        // A delivery entered today but dated earlier still belongs with today's records.
        date: r.created_at && r.received_at < CHACHOO_SINCE && r.created_at >= CHACHOO_SINCE ? r.created_at : r.received_at,
        label: `${i.product_name ?? products.find((p) => p.id === i.product_id)?.name ?? 'Item'} × ${input.qty(i.qty)}`,
        paisa: i.line_cost_paisa,
        source: 'delivery',
      })
    );
  }

  // A bill counts only when its customer name carries the tag ("Pizza Hub /chachoo"), at the full selling price.
  for (const b of input.bills) {
    if (!input.hasTag(b.customer_name) || b.status === 'voided') continue;
    out.push({
      id: `b:${b.client_tx_id}`,
      side: 'his',
      date: b.created_at,
      label: `Bill ${b.receipt_number} · ${input.displayName(b.customer_name) || 'Sale'}`,
      paisa: b.total_paisa,
      source: 'bill',
    });
  }
  return out;
}
