import React, { useState } from 'react';
import { parsePricePaisa, type EntrySource, type ViewEntry } from '../../shared/chachooLedger';
import { formatDateTime, formatPkr } from '../../lib/currency';
import { btn, btnPrimary, field } from './styles';

const SOURCE_LABEL: Record<EntrySource, string> = {
  bill: 'Bill',
  delivery: 'Delivery',
  removal: 'Stock out',
  manual: 'Manual',
  items: 'Items',
};

const dayKey = (iso: string) => new Date(iso).toDateString();
function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86400_000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-PK', { weekday: 'short', day: 'numeric', month: 'short' });
}

export type Action = 'ignore' | 'count' | 'remove' | 'restore' | 'pull' | 'price' | 'reset';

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
    <li className="md:px-3">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full min-h-[56px] py-2 flex flex-row md:flex-col lg:flex-row items-start justify-between gap-1 lg:gap-3 text-left cursor-pointer"
      >
        <span className="min-w-0">
          <span className={`block text-[14px] font-medium leading-snug ${dim ? 'text-ink-3' : 'text-ink'}`}>{entry.label}</span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3">
            {entry.source && (
              <span className="rounded-[4px] bg-ink/[0.05] px-1.5 text-ink-2">
                {SOURCE_LABEL[entry.source]}
              </span>
            )}
            <span>{formatDateTime(entry.date)}</span>
            {mode === 'ignored' && <span className="rounded-[4px] bg-ink/[0.05] px-1.5 text-ink-2">Ignored</span>}
          </span>
        </span>
        <span className="shrink-0 text-right md:text-left lg:text-right tabular-nums">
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

export const EntryList: React.FC<{
  entries: ViewEntry[];
  mode: 'open' | 'ignored' | 'removed' | 'older';
  empty: string;
  onAct: (entry: ViewEntry, action: Action, price?: number) => void;
}> = ({ entries, mode, empty, onAct }) => {
  if (entries.length === 0) return <p className="py-3 md:px-3 text-sm text-ink-3">{empty}</p>;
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
          <p className="pt-3 pb-1 md:px-3 md:py-1 md:border-y md:border-ink/[0.1] md:bg-subtle text-[11px] font-semibold text-ink-3">{d.label}</p>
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
