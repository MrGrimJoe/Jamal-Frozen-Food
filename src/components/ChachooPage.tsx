import { useMemo, useState } from 'react';
import { buildView, netOf, settlementEntries, withMark, type Entry, type Side, type ViewEntry } from '../shared/chachooLedger';
import { formatDateTime, formatPkr } from '../lib/currency';
import type { ChachooState } from '../lib/useChachooLedger';
import { AddEntryPanel } from './chachoo/AddEntryPanel';
import { EntryList, type Action } from './chachoo/EntryList';
import { Fold } from './chachoo/Fold';
import { btn, btnPrimary, card } from './chachoo/styles';

const verdict = (n: number) =>
  n === 0 ? 'All square' : n > 0 ? `Chachoo owes you ${formatPkr(n)}` : `You owe Chachoo ${formatPkr(-n)}`;

export default function ChachooPage({ state }: { state: ChachooState }) {
  const { ledger, setLedger, derived, products } = state;
  const view = useMemo(() => buildView(ledger, derived), [ledger, derived]);

  const [shown, setShown] = useState<Side>('his'); // Phones show one side at a time.
  const [exporting, setExporting] = useState(false);
  const exportIndex = async () => {
    setExporting(true);
    try {
      // Loaded on demand: the spreadsheet library is large.
      const { downloadChachooIndex } = await import('../lib/chachooExcel');
      await downloadChachooIndex(view, ledger.history);
    } catch {
      window.alert('Could not create the Excel file. Please try again.');
    } finally {
      setExporting(false);
    }
  };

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
    <div className="p-4 sm:p-6 max-w-6xl w-full mx-auto space-y-4 pb-24 md:pb-8">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-ink">Chachoo</h1>
        <button type="button" onClick={exportIndex} disabled={exporting} className={btn}>
          {exporting ? 'Preparing…' : 'Excel index'}
        </button>
      </div>

      <section className={"flex flex-wrap items-center justify-between gap-3 md:rounded-[8px] md:border md:border-ink/[0.12] md:p-3"} aria-label="Balance">
        <p className="text-lg font-semibold text-ink tabular-nums">
          {view.net === 0 ? 'All square' : verdict(view.net)}
        </p>
        <button type="button" onClick={settle} disabled={view.open.length === 0} className={btnPrimary}>
          Settle up
        </button>
      </section>

      <AddEntryPanel products={products} onAdd={addEntry} />

      <div className="md:hidden grid grid-cols-2 gap-1 rounded-[8px] bg-rail p-1">
        {(['his', 'mine'] as const).map((side) => (
          <button
            key={side}
            type="button"
            onClick={() => setShown(side)}
            aria-pressed={shown === side}
            className={`min-h-[52px] rounded-[6px] px-2 cursor-pointer ${shown === side ? 'bg-surface text-brand-ink' : 'text-ink-3'}`}
          >
            <span className="block text-xs">{side === 'his' ? 'Chachoo owes me' : 'I owe Chachoo'}</span>
            <span className="block text-sm font-bold tabular-nums">{formatPkr(total(side))}</span>
          </button>
        ))}
      </div>

      {/* From tablet width up the two sides sit next to each other, like two columns of a register. */}
      <div className="md:grid md:grid-cols-2 md:divide-x md:divide-ink/[0.12] md:overflow-hidden md:rounded-[8px] md:border md:border-ink/[0.12]">
        {(['his', 'mine'] as const).map((side) => (
          <section key={side} className={`min-w-0 ${shown === side ? '' : 'hidden md:block'}`}>
            <div className="hidden md:flex bg-brand/[0.04] px-3 py-2 min-h-[64px] flex-col lg:flex-row lg:items-center justify-between gap-1 border-b border-ink/[0.12]">
              <h2 className="text-sm font-semibold text-brand-ink">{side === 'his' ? 'Chachoo owes you' : 'You owe Chachoo'}</h2>
              <span className="text-base font-bold text-ink tabular-nums">{formatPkr(total(side))}</span>
            </div>
            <EntryList entries={sideList(side)} mode="open" empty="Nothing here yet." onAct={act} />
          </section>
        ))}
      </div>

      <Fold title="Ignored" count={view.ignored.length} hint="Shown here, left out of the balance">
        <EntryList entries={view.ignored} mode="ignored" empty="" onAct={act} />
      </Fold>
      <Fold title="Removed" count={view.removed.length} hint="Put any of these back">
        <EntryList entries={view.removed} mode="removed" empty="" onAct={act} />
      </Fold>
      <Fold title="Older records" count={view.older.length} hint="From before the Chachoo tab started. Pull in the ones you want">
        <EntryList entries={view.older} mode="older" empty="" onAct={act} />
      </Fold>

      {ledger.history.length > 0 && (
        <Fold title="Settled" count={ledger.history.length}>
          {ledger.history.map((h) => (
            <details key={h.id} className="py-2 border-b border-ink/[0.06] last:border-0">
              <summary className="min-h-[44px] flex items-center cursor-pointer text-sm text-ink">
                {formatDateTime(h.date)} · {verdict(netOf(h.entries))}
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
