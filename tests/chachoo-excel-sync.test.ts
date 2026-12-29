import { describe, expect, it } from 'vitest';
import { buildView, EMPTY_LEDGER } from '../src/shared/chachooLedger.ts';
import { buildChachooWorkbook } from '../src/lib/chachooExcel.ts';
import { queueOutcome } from '../src/lib/syncEngine.ts';

describe('Chachoo Excel index', () => {
  it('lists the sheets and keeps a running balance, oldest first', () => {
    const view = buildView(EMPTY_LEDGER, [
      { id: 'x:2', side: 'mine', date: '2026-12-28T10:00:00.000Z', label: 'Delivery', paisa: 30000 },
      { id: 'x:1', side: 'his', date: '2026-12-27T10:00:00.000Z', label: 'Bill', paisa: 100000 },
    ]);
    const wb = buildChachooWorkbook(view, []);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Index', 'Ledger', 'Not counted', 'Settled']);
    expect(wb.getWorksheet('Ledger')!.getCell('F3').value).toMatchObject({ formula: 'F2+N(D3)-N(E3)', result: 700 });
  });
});

describe('queue outcome after a sync', () => {
  it('treats changes queued mid-sync as pending, not as an error', () => {
    expect(queueOutcome([{ last_error: null }]).status).toBe('pending');
    expect(queueOutcome([{ last_error: null }, { last_error: 'boom' }])).toEqual({ status: 'error', lastError: 'boom' });
    expect(queueOutcome([]).status).toBe('online_synced');
  });
});
