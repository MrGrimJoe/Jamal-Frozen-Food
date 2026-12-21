import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initDatabase, type DbConnection } from '../src/server/db.ts';
import {
  completeBill,
  listStockMovements,
  listStockReceipts,
  processSyncBatch,
  receiveStock,
  upsertCategory,
  upsertProduct,
  voidStockReceipt,
} from '../src/server/services/posService.ts';

describe('cancelling a stock receipt', () => {
  let conn: DbConnection;
  beforeEach(() => {
    conn = initDatabase(':memory:');
  });
  afterEach(() => conn.close());

  const setup = () => {
    const cat = upsertCategory(conn.db, { name: 'Nuggets' });
    const prod = upsertProduct(conn.db, {
      name: 'Chicken Nuggets',
      sku: 'NUG-1',
      category_id: cat.id,
      unit: 'packets',
      purchase_cost_paisa: 42000,
      selling_price_paisa: 55000,
      current_qty: 5,
      low_stock_threshold: 2,
    });
    const { receipt } = receiveStock(conn.db, {
      client_tx_id: 'rx-1',
      items: [{ product_id: prod.id, qty: 10, unit_cost_paisa: 43000 }],
    });
    return { prod, receipt };
  };
  const qty = (id: string) => (conn.db.prepare('SELECT current_qty q FROM products WHERE id = ?').get(id) as { q: number }).q;

  it('takes the stock back off, logs a reversal and keeps the receipt marked cancelled', () => {
    const { prod, receipt } = setup();
    expect(qty(prod.id)).toBe(15);
    const out = voidStockReceipt(conn.db, receipt.id, 'entered by mistake');
    expect(out.alreadyVoided).toBe(false);
    expect(qty(prod.id)).toBe(5);
    expect(listStockMovements(conn.db, prod.id, 50).some((m) => m.movement_type === 'void_reversal' && m.qty_change === -10)).toBe(true);
    const listed = listStockReceipts(conn.db, 10).find((r) => r.id === receipt.id)!;
    expect(listed.voided_at).toBeTruthy();
    expect(listed.void_reason).toBe('entered by mistake');
    // Cancelling twice changes nothing.
    expect(voidStockReceipt(conn.db, receipt.id, 'again').alreadyVoided).toBe(true);
    expect(qty(prod.id)).toBe(5);
  });

  it('refuses when the received stock has already been sold, and changes nothing', () => {
    const { prod, receipt } = setup();
    completeBill(conn.db, {
      client_tx_id: 'sale-1',
      payment_method: 'cash',
      items: [{ product_id: prod.id, qty: 8 }],
    } as never);
    expect(qty(prod.id)).toBe(7);
    expect(() => voidStockReceipt(conn.db, receipt.id, 'oops')).toThrow(/already been sold or used/);
    expect(qty(prod.id)).toBe(7);
    expect(listStockReceipts(conn.db, 10).find((r) => r.id === receipt.id)!.voided_at).toBeFalsy();
  });

  it('requires a reason and works through the sync queue', () => {
    const { prod, receipt } = setup();
    expect(() => voidStockReceipt(conn.db, receipt.id, '  ')).toThrow(/reason/i);
    processSyncBatch(conn.db, [
      {
        id: 'op1',
        client_tx_id: 'op1',
        device_id: 'dev-a',
        operation_type: 'VOID_STOCK_RECEIPT',
        payload: { receipt_id: receipt.id, reason: 'wrong supplier' },
        created_at: new Date().toISOString(),
        attempts: 0,
        last_error: null,
      },
    ] as never);
    expect(qty(prod.id)).toBe(5);
  });
});
