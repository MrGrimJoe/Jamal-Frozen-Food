/** 'his' = chachoo owes me, 'mine' = I owe chachoo. */
export type Side = 'his' | 'mine';
export interface Entry { id: string; side: Side; date: string; label: string; paisa: number }
export interface Settlement { id: string; date: string; entries: Entry[] }
export interface Ledger {
  seen: Record<string, Entry>;
  settledIds: string[];
  history: Settlement[];
  /** Hand-typed entries that were deleted, so another phone does not bring them back. */
  removed: string[];
}

export const EMPTY_LEDGER: Ledger = { seen: {}, settledIds: [], history: [], removed: [] };

export function normalizeLedger(raw: unknown): Ledger {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Ledger>;
  return {
    seen: r.seen && typeof r.seen === 'object' ? r.seen : {},
    settledIds: Array.isArray(r.settledIds) ? r.settledIds : [],
    history: Array.isArray(r.history) ? r.history : [],
    removed: Array.isArray(r.removed) ? r.removed : [],
  };
}

/**
 * Combine this phone's ledger with the one on the server.
 * Entries that come from bills and receipts are rebuilt from the shop data on every phone, so only hand-typed
 * entries ("x:") and priced removals ("m:") are taken from the other copy.
 */
export function mergeLedgers(local: Ledger, remote: Ledger): Ledger {
  const removed = [...new Set([...local.removed, ...remote.removed])];
  const gone = new Set(removed);
  const seen: Record<string, Entry> = { ...local.seen };
  for (const [id, entry] of Object.entries(remote.seen)) {
    if ((id.startsWith('x:') || id.startsWith('m:')) && !(id in seen)) seen[id] = entry;
  }
  for (const id of gone) delete seen[id];
  const history = new Map<string, Settlement>();
  for (const h of [...remote.history, ...local.history]) history.set(h.id, h);
  return {
    seen,
    settledIds: [...new Set([...local.settledIds, ...remote.settledIds])],
    history: [...history.values()].sort((a, b) => b.date.localeCompare(a.date)),
    removed,
  };
}
