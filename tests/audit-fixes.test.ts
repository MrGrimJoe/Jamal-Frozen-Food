import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initDatabase, type DbConnection } from '../src/server/db.ts';
import {
  completeBill,
  friendlyError,
  listProducts,
  updateSettings,
  upsertProduct,
} from '../src/server/services/posService.ts';

const base = {
  unit: 'pcs',
  purchase_cost_paisa: 1000,
  selling_price_paisa: 2000,
  current_qty: 8,
  low_stock_threshold: 1,
};

const bill = (productId: string, lines: number[], extra: Record<string, unknown> = {}) => ({
  client_tx_id: `tx-${Math.random()}`,
  items: lines.map((qty) => ({ product_id: productId, qty })),
  discount_type: 'none' as const,
  discount_value: 0,
  payment_method: 'cash' as const,
  ...extra,
});

describe('Audit fixes', () => {
  let conn: DbConnection;
  beforeEach(() => {
    conn = initDatabase(':memory:');
  });
  afterEach(() => conn.close());

  it('counts repeated lines of the same product together against stock', () => {
    const p = upsertProduct(conn.db, { ...base, name: 'Wings', sku: 'W-1' });
    expect(() => completeBill(conn.db, bill(p.id, [5, 5]))).toThrow(/Insufficient stock/);
    expect(listProducts(conn.db).find((x) => x.id === p.id)?.current_qty).toBe(8);
    completeBill(conn.db, bill(p.id, [4, 4]));
    expect(listProducts(conn.db).find((x) => x.id === p.id)?.current_qty).toBe(0);
  });

  it('rejects an unknown payment method or discount type with a clear message', () => {
    const p = upsertProduct(conn.db, { ...base, name: 'Wings', sku: 'W-2' });
    expect(() => completeBill(conn.db, bill(p.id, [1], { payment_method: 'card' }))).toThrow(
      'Payment method must be cash, bank transfer or other.'
    );
    expect(() => completeBill(conn.db, bill(p.id, [1], { discount_type: 'bogus' }))).toThrow(
      'Discount type must be none, fixed or percent.'
    );
  });

  it('validates product fields', () => {
    const make = (o: Record<string, unknown>) =>
      upsertProduct(conn.db, { ...base, name: 'Fries', sku: `F-${Math.random()}`, ...o } as never);
    expect(() => make({ current_qty: -4 })).toThrow(/Opening stock/);
    expect(() => make({ current_qty: null })).toThrow(/Opening stock/);
    expect(() => make({ low_stock_threshold: -1 })).toThrow(/Low-stock alert/);
    expect(() => make({ selling_price_paisa: 1e20 })).toThrow(/maximum/);
    expect(() => make({ name: 'x'.repeat(121) })).toThrow(/120 characters/);
    expect(() => make({})).not.toThrow();
  });

  it('validates settings', () => {
    expect(() => updateSettings(conn.db, { business_name: 'n'.repeat(81) })).toThrow(/80 characters/);
    expect(() => updateSettings(conn.db, { default_low_stock_threshold: -5 })).toThrow(/zero or more/);
    expect(() => updateSettings(conn.db, { receipt_paper_size: 'A0' as never })).toThrow(/58mm, 80mm or A4/);
    expect(updateSettings(conn.db, { business_name: 'Jamal' }).business_name).toBe('Jamal');
  });

  it('turns database constraint errors into plain language', () => {
    expect(friendlyError(new Error('UNIQUE constraint failed: products.sku'))).toBe('That SKU is already used by another item.');
    expect(friendlyError(new Error('FOREIGN KEY constraint failed'))).toMatch(/no longer exists/);
    expect(friendlyError(new Error("CHECK constraint failed: payment_method IN ('cash')"))).toMatch(/Payment method/);
    expect(friendlyError(new Error('Something specific'))).toBe('Something specific');
    expect(friendlyError('x', 'Fallback')).toBe('Fallback');
  });
});
