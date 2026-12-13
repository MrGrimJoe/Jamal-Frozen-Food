import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initDatabase, type DbConnection } from '../src/server/db.ts';
import {
  completeBill,
  getAnalytics,
  listBillsWithItems,
  processSyncBatch,
  settleBill,
  upsertCategory,
  upsertProduct,
  voidBill,
} from '../src/server/services/posService.ts';
import {
  balancesByCustomer,
  cleanCustomerName,
  cleanCustomerPhone,
  customerKey,
  isUnpaid,
  outstandingPaisa,
} from '../src/shared/credit.ts';

describe('credit sales: shared rules', () => {
  const bill = (over: Record<string, unknown>) =>
    ({ status: 'completed', payment_status: 'unpaid', total_paisa: 1000, created_at: '2026-12-01T10:00:00.000Z', ...over }) as never;

  it('treats only completed, unpaid bills as owed; older bills with no status count as paid', () => {
    expect(isUnpaid(bill({}))).toBe(true);
    expect(isUnpaid(bill({ payment_status: 'paid' }))).toBe(false);
    expect(isUnpaid(bill({ payment_status: undefined }))).toBe(false);
    expect(isUnpaid(bill({ status: 'voided' }))).toBe(false);
  });

  it('cleans names and phones and matches customers regardless of case or spacing', () => {
    expect(cleanCustomerName('  Ali   Raza ')).toBe('Ali Raza');
    expect(customerKey('ALI  raza')).toBe(customerKey('ali raza'));
    expect(cleanCustomerPhone('0300-123 4567 <script>')).toBe('0300-123 4567');
  });

  it('totals what is owed and groups it by customer, largest balance first', () => {
    const bills = [
      bill({ customer_name: 'Ali Raza', total_paisa: 50000, created_at: '2026-12-03T10:00:00.000Z' }),
      bill({ customer_name: 'ali  raza', total_paisa: 25000, created_at: '2026-12-01T10:00:00.000Z' }),
      bill({ customer_name: 'Sana', total_paisa: 90000 }),
      bill({ customer_name: 'Sana', total_paisa: 99999, payment_status: 'paid' }),
      bill({ customer_name: 'Voided', total_paisa: 70000, status: 'voided' }),
    ];
    expect(outstandingPaisa(bills)).toBe(165000);
    const balances = balancesByCustomer(bills);
    expect(balances.map((b) => [b.name, b.owedPaisa, b.billCount])).toEqual([
      ['Sana', 90000, 1],
      ['Ali Raza', 75000, 2],
    ]);
    expect(balances[1].oldestIso).toBe('2026-12-01T10:00:00.000Z');
  });
});

describe('credit sales: server', () => {
  let conn: DbConnection;
  let productId: string;

  beforeEach(() => {
    conn = initDatabase(':memory:');
    const cat = upsertCategory(conn.db, { name: 'Nuggets' });
    productId = upsertProduct(conn.db, {
      name: 'Chicken Nuggets',
      sku: 'JFF-NUG',
      category_id: cat.id,
      unit: 'pack',
      purchase_cost_paisa: 40000,
      selling_price_paisa: 55000,
      current_qty: 20,
      low_stock_threshold: 3,
    }).id;
  });
  afterEach(() => conn.close());

  const sell = (extra: Record<string, unknown> = {}, tx = 'tx-1') =>
    completeBill(conn.db, {
      client_tx_id: tx,
      items: [{ product_id: productId, qty: 2 }],
      discount_type: 'none',
      discount_value: 0,
      payment_method: 'cash',
      ...extra,
    } as never);

  it('a normal sale is paid and unchanged', () => {
    const { bill } = sell();
    expect(bill.payment_status).toBe('paid');
    expect(bill.payment_method).toBe('cash');
    expect(bill.customer_name).toBeNull();
    expect(bill.paid_at).toBeTruthy();
  });

  it('records a credit sale against a customer, takes the stock, and counts it as owed', () => {
    const { bill } = sell({ payment_status: 'unpaid', customer_name: '  Ali  Raza ', customer_phone: '0300-1234567' });
    expect(bill.payment_status).toBe('unpaid');
    expect(bill.customer_name).toBe('Ali Raza');
    expect(bill.customer_phone).toBe('0300-1234567');
    expect(bill.paid_at).toBeNull();
    expect(bill.total_paisa).toBe(110000);

    const stock = conn.db.prepare('SELECT current_qty FROM products WHERE id = ?').get(productId) as { current_qty: number };
    expect(stock.current_qty).toBe(18);

    const analytics = getAnalytics(conn.db, '2000-01-01T00:00:00.000Z', '2100-01-01T00:00:00.000Z');
    expect(analytics.salesOverview.totalSalesPaisa).toBe(110000);
    expect(analytics.salesOverview.unpaidPaisa).toBe(110000);
    expect(analytics.salesOverview.unpaidCount).toBe(1);
  });

  it('refuses a credit sale with no customer name', () => {
    expect(() => sell({ payment_status: 'unpaid', customer_name: '   ' })).toThrow(/customer name/i);
    expect(() => sell({ payment_status: 'unpaid' }, 'tx-2')).toThrow(/customer name/i);
  });

  it('settling records how it was paid and when, and is safe to repeat', () => {
    const { bill } = sell({ payment_status: 'unpaid', customer_name: 'Ali' });
    const paid = settleBill(conn.db, bill.id, 'bank_transfer', '2026-12-10T09:00:00.000Z', 'dev-1');
    expect(paid.alreadyPaid).toBe(false);
    expect(paid.bill.payment_status).toBe('paid');
    expect(paid.bill.payment_method).toBe('bank_transfer');
    expect(paid.bill.paid_at).toBe('2026-12-10T09:00:00.000Z');
    expect(paid.bill.customer_name).toBe('Ali');

    // A retried sync must not change the original settlement.
    const again = settleBill(conn.db, bill.id, 'cash', '2026-12-11T09:00:00.000Z', 'dev-1');
    expect(again.alreadyPaid).toBe(true);
    expect(again.bill.payment_method).toBe('bank_transfer');
    expect(again.bill.paid_at).toBe('2026-12-10T09:00:00.000Z');

    const analytics = getAnalytics(conn.db, '2000-01-01T00:00:00.000Z', '2100-01-01T00:00:00.000Z');
    expect(analytics.salesOverview.unpaidPaisa).toBe(0);
  });

  it('will not settle a voided bill, a missing bill, or with an invalid method', () => {
    const { bill } = sell({ payment_status: 'unpaid', customer_name: 'Ali' });
    expect(() => settleBill(conn.db, bill.id, 'credit' as never, undefined, 'd')).toThrow(/how the customer paid/i);
    expect(() => settleBill(conn.db, 'nope', 'cash', undefined, 'd')).toThrow(/not found/i);
    voidBill(conn.db, bill.id, 'Customer returned goods', 'd');
    expect(() => settleBill(conn.db, bill.id, 'cash', undefined, 'd')).toThrow(/voided/i);
    const analytics = getAnalytics(conn.db, '2000-01-01T00:00:00.000Z', '2100-01-01T00:00:00.000Z');
    expect(analytics.salesOverview.unpaidPaisa).toBe(0);
  });

  it('works through the offline sync queue: a credit sale and its later settlement', () => {
    const result = processSyncBatch(conn.db, [
        {
          id: 'q1',
          client_tx_id: 'tx-offline-1',
          device_id: 'phone-1',
          operation_type: 'COMPLETE_BILL',
          created_at: '2026-12-10T08:00:00.000Z',
          attempts: 0,
          last_error: null,
          payload: {
            id: 'bill-offline-1',
            items: [{ product_id: productId, qty: 1 }],
            discount_type: 'none',
            discount_value: 0,
            payment_method: 'other',
            payment_status: 'unpaid',
            customer_name: 'Sana',
            created_at: '2026-12-10T08:00:00.000Z',
          },
        },
        {
          id: 'q2',
          client_tx_id: 'tx-offline-2',
          device_id: 'phone-1',
          operation_type: 'SETTLE_BILL',
          created_at: '2026-12-11T08:00:00.000Z',
          attempts: 0,
          last_error: null,
          payload: { bill_id: 'bill-offline-1', payment_method: 'cash', paid_at: '2026-12-11T08:00:00.000Z' },
        },
    ] as never);
    expect(result.results.map((r) => r.status)).toEqual(['applied', 'applied']);
    const bills = listBillsWithItems(conn.db);
    expect(bills).toHaveLength(1);
    expect(bills[0].payment_status).toBe('paid');
    expect(bills[0].payment_method).toBe('cash');
    expect(bills[0].customer_name).toBe('Sana');
  });
});

describe('credit sales: upgrading an existing shop database', () => {
  it('keeps every existing bill, marks it paid, and leaves it unaffected by the new columns', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const Database = (await import('better-sqlite3')).default;

    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jff-migrate-')), 'old.db');
    // Build a database as it was before credit sales: only migrations 0001 and 0002 applied.
    const old = new Database(file);
    old.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    for (const name of ['0001_initial.sql', '0002_brands_and_sizes.sql']) {
      old.exec(fs.readFileSync(path.resolve('migrations', name), 'utf8'));
      old.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(name, new Date().toISOString());
    }
    old
      .prepare(
        `INSERT INTO bills (id, receipt_number, client_tx_id, subtotal_paisa, discount_type, discount_value, discount_paisa,
           total_paisa, payment_method, status, device_id, created_at, voided_at)
         VALUES ('old-1', 'JFF-20260101-0001', 'tx-old', 5000, 'none', 0, 0, 5000, 'cash', 'completed', 'server', '2026-01-01T10:00:00.000Z', NULL)`
      )
      .run();
    old.close();

    const upgraded = initDatabase(file);
    try {
      const row = upgraded.db.prepare("SELECT * FROM bills WHERE id = 'old-1'").get() as Record<string, unknown>;
      expect(row.payment_status).toBe('paid');
      expect(row.payment_method).toBe('cash');
      expect(row.customer_name).toBeNull();
      expect(row.total_paisa).toBe(5000);
    } finally {
      upgraded.close();
    }
  });
});
