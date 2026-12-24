import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initDatabase, type DbConnection } from '../src/server/db.ts';
import { completeBill, editBill, upsertCategory, upsertProduct } from '../src/server/services/posService.ts';

describe('changing the date of a bill', () => {
  let conn: DbConnection;
  beforeEach(() => {
    conn = initDatabase(':memory:');
  });
  afterEach(() => conn.close());

  const readBack = (id: string) => conn.db.prepare('SELECT * FROM bills WHERE id = ?').get(id) as { id: string; created_at: string; paid_at: string | null; revision: number };
  const make = () => {
    const cat = upsertCategory(conn.db, { name: 'Nuggets' });
    const prod = upsertProduct(conn.db, {
      name: 'Nuggets', sku: 'N1', category_id: cat.id, unit: 'packets',
      purchase_cost_paisa: 400, selling_price_paisa: 500, current_qty: 20, low_stock_threshold: 2,
    });
    const { bill } = completeBill(conn.db, { client_tx_id: 't1', payment_method: 'cash', items: [{ product_id: prod.id, qty: 2 }] } as never);
    return { prod, bill };
  };
  const base = (bill: { id: string; revision?: number }, prod: { id: string }, extra: object) => ({
    edit_id: crypto.randomUUID(),
    base_revision: bill.revision ?? 0,
    items: [{ product_id: prod.id, qty: 2, unit_price_paisa: 500 }],
    discount_type: 'none' as const,
    discount_value: 0,
    edited_at: new Date().toISOString(),
    ...extra,
  });

  it('moves the bill (and its payment time) to the new date', () => {
    const { prod, bill } = make();
    const when = new Date(Date.now() - 3 * 86400_000).toISOString();
    editBill(conn.db, bill.id, base(bill, prod, { created_at: when }), 'dev');
    const after = readBack(bill.id);
    expect(after.created_at).toBe(when);
    expect(after.paid_at).toBe(when);
  });

  it('keeps the date when none is sent and rejects the future', () => {
    const { prod, bill } = make();
    editBill(conn.db, bill.id, base(bill, prod, {}), 'dev');
    expect(readBack(bill.id).created_at).toBe(bill.created_at);
    const next = readBack(bill.id);
    const future = new Date(Date.now() + 5 * 86400_000).toISOString();
    expect(() => editBill(conn.db, bill.id, base(next, prod, { created_at: future }), 'dev')).toThrow(/future/);
  });
});
