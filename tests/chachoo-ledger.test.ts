import { describe, expect, it } from 'vitest';
import { EMPTY_LEDGER, mergeLedgers, normalizeLedger, type Entry } from '../src/shared/chachooLedger.ts';

const e = (id: string, paisa = 100): Entry => ({ id, side: 'his', date: '2026-12-26T00:00:00Z', label: id, paisa });

describe('chachoo ledger merge', () => {
  it('brings over hand-typed entries and priced removals from the other copy', () => {
    const local = { ...EMPTY_LEDGER, seen: { 'x:1': e('x:1') } };
    const remote = { ...EMPTY_LEDGER, seen: { 'x:2': e('x:2'), 'm:t': e('m:t', 500) } };
    expect(Object.keys(mergeLedgers(local, remote).seen).sort()).toEqual(['m:t', 'x:1', 'x:2']);
  });

  it('does not copy entries that each phone rebuilds from bills and receipts', () => {
    const remote = { ...EMPTY_LEDGER, seen: { 'b:1': e('b:1'), 'r:1:0': e('r:1:0') } };
    expect(mergeLedgers(EMPTY_LEDGER, remote).seen).toEqual({});
  });

  it('keeps a deleted entry deleted everywhere', () => {
    const local = { ...EMPTY_LEDGER, removed: ['x:1'] };
    const remote = { ...EMPTY_LEDGER, seen: { 'x:1': e('x:1') } };
    expect(mergeLedgers(local, remote).seen).toEqual({});
  });

  it('unions settled ids and history, and tolerates old or odd data', () => {
    const h = (id: string, date: string) => ({ id, date, entries: [] });
    const merged = mergeLedgers(
      { ...EMPTY_LEDGER, settledIds: ['a'], history: [h('1', '2026-12-27')] },
      { ...EMPTY_LEDGER, settledIds: ['a', 'b'], history: [h('1', '2026-12-27'), h('2', '2026-12-28')] }
    );
    expect(merged.settledIds.sort()).toEqual(['a', 'b']);
    expect(merged.history.map((x) => x.id)).toEqual(['2', '1']);
    expect(normalizeLedger({ seen: {}, settledIds: [], history: [] }).removed).toEqual([]);
    expect(normalizeLedger(null)).toEqual(EMPTY_LEDGER);
  });
});
