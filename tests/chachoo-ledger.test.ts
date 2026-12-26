import { describe, expect, it } from 'vitest';
import {
  CHACHOO_SINCE,
  EMPTY_LEDGER,
  buildView,
  deriveEntries,
  mergeLedgers,
  normalizeLedger,
  parsePricePaisa,
  settlementEntries,
  withMark,
  type DeriveInput,
  type Entry,
} from '../src/shared/chachooLedger.ts';

const LATE = '2026-12-27T10:00:00.000Z';
const EARLY = '2026-12-01T10:00:00.000Z';
const e = (id: string, over: Partial<Entry> = {}): Entry => ({ id, side: 'his', date: LATE, label: id, paisa: 1000, ...over });
const ids = (list: { id: string }[]) => list.map((x) => x.id).sort();

describe('building the Chachoo view', () => {
  it('counts recent entries and parks older ones until they are pulled in', () => {
    const view = buildView(EMPTY_LEDGER, [e('b:1'), e('b:old', { date: EARLY })]);
    expect(ids(view.open)).toEqual(['b:1']);
    expect(ids(view.older)).toEqual(['b:old']);
    const pulled = buildView(withMark(EMPTY_LEDGER, 'b:old', { state: 'counted' }, 't1'), [e('b:old', { date: EARLY })]);
    expect(ids(pulled.open)).toEqual(['b:old']);
    expect(pulled.older).toEqual([]);
  });

  it('ignored entries stay visible but are left out of the balance', () => {
    const ledger = withMark(EMPTY_LEDGER, 'b:1', { state: 'ignored' }, 't1');
    const view = buildView(ledger, [e('b:1', { paisa: 500 }), e('b:2', { paisa: 300 })]);
    expect(ids(view.ignored)).toEqual(['b:1']);
    expect(view.owedToMe).toBe(300);
  });

  it('removed entries go to the bin and come back when put back', () => {
    let ledger = withMark(EMPTY_LEDGER, 'b:1', { state: 'removed' }, 't1');
    expect(ids(buildView(ledger, [e('b:1')]).removed)).toEqual(['b:1']);
    ledger = withMark(ledger, 'b:1', { state: 'counted' }, 't2');
    const view = buildView(ledger, [e('b:1')]);
    expect(ids(view.open)).toEqual(['b:1']);
    expect(view.removed).toEqual([]);
  });

  it('an edited price replaces the amount, shows the original, and can be reset', () => {
    let ledger = withMark(EMPTY_LEDGER, 'b:1', { state: 'counted', price: 750 }, 't1');
    let row = buildView(ledger, [e('b:1', { paisa: 1000 })]).open[0];
    expect(row.amount).toBe(750);
    expect(row.originalAmount).toBe(1000);
    expect(row.edited).toBe(true);
    ledger = withMark(ledger, 'b:1', { price: null }, 't2');
    row = buildView(ledger, [e('b:1', { paisa: 1000 })]).open[0];
    expect(row.amount).toBe(1000);
    expect(row.edited).toBe(false);
  });

  it('computes the net from both sides, and hand-typed deductions subtract', () => {
    const view = buildView(
      { ...EMPTY_LEDGER, entries: { 'x:1': e('x:1', { side: 'mine', paisa: 400, source: 'manual' }), 'x:2': e('x:2', { paisa: -100 }) } },
      [e('b:1', { paisa: 1000 })]
    );
    expect(view.owedToMe).toBe(900);
    expect(view.iOwe).toBe(400);
    expect(view.net).toBe(500);
  });

  it('settled and legacy-deleted entries never show again, and settling records the counted amounts', () => {
    const ledger = withMark(EMPTY_LEDGER, 'b:1', { state: 'counted', price: 600 }, 't1');
    const open = buildView(ledger, [e('b:1')]).open;
    expect(settlementEntries(open)[0].paisa).toBe(600);
    const after = { ...ledger, settledIds: ['b:1'], removed: ['x:gone'] };
    const view = buildView({ ...after, entries: { 'x:gone': e('x:gone') } }, [e('b:1')]);
    expect(view.open).toEqual([]);
  });

  it('the start date is the one the Chachoo tab started with', () => {
    expect(CHACHOO_SINCE).toBe('2026-12-25T19:20:22.000Z');
  });
});

describe('merging two copies of the ledger', () => {
  it('the newest choice wins, in either direction', () => {
    const a = withMark(EMPTY_LEDGER, 'b:1', { state: 'ignored' }, '2026-12-27T01:00:00Z');
    const b = withMark(EMPTY_LEDGER, 'b:1', { state: 'counted', price: 5 }, '2026-12-27T02:00:00Z');
    expect(mergeLedgers(a, b).marks['b:1'].state).toBe('counted');
    expect(mergeLedgers(b, a).marks['b:1'].state).toBe('counted');
    expect(mergeLedgers(a, b).marks['b:1'].price).toBe(5);
  });

  it('puts a restored entry back everywhere instead of resurrecting the removal', () => {
    const removed = withMark(EMPTY_LEDGER, 'b:1', { state: 'removed' }, 't1');
    const restored = withMark(removed, 'b:1', { state: 'counted' }, 't2');
    expect(mergeLedgers(removed, restored).marks['b:1'].state).toBe('counted');
    expect(mergeLedgers(restored, removed).marks['b:1'].state).toBe('counted');
  });

  it('brings over hand-typed entries and priced removals, and unions settled ids and history', () => {
    const h = (id: string, date: string) => ({ id, date, entries: [] });
    const merged = mergeLedgers(
      { ...EMPTY_LEDGER, entries: { 'x:1': e('x:1') }, settledIds: ['a'], history: [h('1', '2026-12-27')] },
      { ...EMPTY_LEDGER, entries: { 'x:2': e('x:2'), 'm:t': e('m:t') }, settledIds: ['a', 'b'], history: [h('1', '2026-12-27'), h('2', '2026-12-28')] }
    );
    expect(Object.keys(merged.entries).sort()).toEqual(['m:t', 'x:1', 'x:2']);
    expect(merged.settledIds.sort()).toEqual(['a', 'b']);
    expect(merged.history.map((x) => x.id)).toEqual(['2', '1']);
  });
});

describe('older saved copies', () => {
  it('moves old "seen" entries over, drops bills and deliveries (they are rebuilt), and tolerates junk', () => {
    const old = { seen: { 'x:1': e('x:1'), 'm:1': e('m:1'), 'b:1': e('b:1'), 'r:1:0': e('r:1:0') }, settledIds: ['z'], history: [], removed: ['x:dead'] };
    const n = normalizeLedger(old);
    expect(Object.keys(n.entries).sort()).toEqual(['m:1', 'x:1']);
    expect(n.removed).toEqual(['x:dead']);
    expect(n.marks).toEqual({});
    expect(normalizeLedger(null)).toEqual(EMPTY_LEDGER);
    expect(normalizeLedger({ marks: { 'b:1': { state: 'nonsense' } } }).marks).toEqual({});
  });
});

describe('typed prices', () => {
  it('reads rupees into paisa and rejects nonsense', () => {
    expect(parsePricePaisa('1,250.50')).toBe(125050);
    expect(parsePricePaisa('300', true)).toBe(-30000);
    expect(parsePricePaisa('')).toBeNull();
    expect(parsePricePaisa('abc')).toBeNull();
    expect(parsePricePaisa('-5')).toBeNull();
  });
});

describe('what the shop data puts on the tab', () => {
  const base = (): DeriveInput => ({
    movements: [],
    receipts: [],
    bills: [],
    products: [{ id: 'p1', name: 'Nuggets', purchase_cost_paisa: 400 }],
    locked: {},
    isChachoo: (s) => /chachoo/i.test(s ?? ''),
    hasTag: (s) => /\/chachoo\b/i.test(s ?? ''),
    displayName: (s) => (s ?? '').replace(/\s*\/chachoo\b/gi, '').trim(),
    qty: String,
  });

  it('prices a removal at the latest delivery before it and locks the price once saved', () => {
    const input = base();
    input.movements = [{ tx_id: 't1', product_id: 'p1', qty_change: -3, reference_type: 'manual', reason: 'for chachoo', created_at: LATE, product_name: 'Nuggets' }];
    input.receipts = [{ client_tx_id: 'r1', supplier_name: 'Metro', received_at: '2026-12-26T00:00:00Z', items: [{ product_id: 'p1', qty: 10, unit_cost_paisa: 500, line_cost_paisa: 5000 }] }];
    const first = deriveEntries(input).find((x) => x.id === 'm:t1')!;
    expect(first.paisa).toBe(1500);
    input.locked = { 'm:t1': first };
    input.products = [{ id: 'p1', name: 'Nuggets', purchase_cost_paisa: 9999 }];
    expect(deriveEntries(input).find((x) => x.id === 'm:t1')!.paisa).toBe(1500);
  });

  it('counts tagged bills at the selling price, skips voided and untagged ones, and ignores cancelled deliveries', () => {
    const input = base();
    input.bills = [
      { client_tx_id: 'a', customer_name: 'Pizza Hub /chachoo', receipt_number: 'JFF-1', status: 'completed', created_at: LATE, total_paisa: 5500 },
      { client_tx_id: 'b', customer_name: 'Pizza Hub', receipt_number: 'JFF-2', status: 'completed', created_at: LATE, total_paisa: 900 },
      { client_tx_id: 'c', customer_name: 'X /chachoo', receipt_number: 'JFF-3', status: 'voided', created_at: LATE, total_paisa: 900 },
    ];
    input.receipts = [
      { client_tx_id: 'r1', supplier_name: 'Chachoo', received_at: LATE, items: [{ product_id: 'p1', qty: 2, unit_cost_paisa: 400, line_cost_paisa: 800 }] },
      { client_tx_id: 'r2', supplier_name: 'Chachoo', received_at: LATE, voided_at: LATE, items: [{ product_id: 'p1', qty: 2, unit_cost_paisa: 400, line_cost_paisa: 800 }] },
    ];
    const out = deriveEntries(input);
    expect(ids(out)).toEqual(['b:a', 'r:r1:0']);
    expect(out.find((x) => x.id === 'b:a')).toMatchObject({ paisa: 5500, side: 'his', label: 'Bill JFF-1 · Pizza Hub' });
    expect(out.find((x) => x.id === 'r:r1:0')).toMatchObject({ side: 'mine', paisa: 800 });
  });
});

import { balancesByCustomer, customerDisplayName, hasChachooTag } from '../src/shared/credit.ts';

describe('the /chachoo tag on a customer name', () => {
  it('is detected but never shown', () => {
    expect(hasChachooTag('Pizza Hub /chachoo')).toBe(true);
    expect(hasChachooTag('Pizza Hub /Chachoo ')).toBe(true);
    expect(hasChachooTag('Chachoo')).toBe(false);
    expect(customerDisplayName('Pizza Hub /chachoo')).toBe('Pizza Hub');
    expect(customerDisplayName('/chachoo Pizza Hub')).toBe('Pizza Hub');
    expect(customerDisplayName('Pizza Hub')).toBe('Pizza Hub');
  });

  it('keeps one customer balance whether or not the tag was typed', () => {
    const bill = (id: string, name: string) =>
      ({ id, status: 'completed', payment_status: 'unpaid', customer_name: name, total_paisa: 1000, paid_paisa: 0 }) as never;
    const rows = balancesByCustomer([bill('1', 'Pizza Hub /chachoo'), bill('2', 'pizza hub')]);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Pizza Hub');
  });
});
