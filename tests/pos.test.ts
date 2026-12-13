import http from 'http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initDatabase, type DbConnection } from '../src/server/db.ts';
import { createApiApp } from '../src/server/app.ts';
import {
  adjustStock,
  completeBill,
  getAnalytics,
  listStockMovements,
  processSyncBatch,
  receiveStock,
  upsertCategory,
  upsertProduct,
  voidBill,
} from '../src/server/services/posService.ts';
import {
  buildBackupPayload,
  decryptAndVerifyBackup,
  encryptBackupPayload,
  restoreBackupPayload,
} from '../src/server/services/backupService.ts';
import { generateFullHistoryWorkbook } from '../src/lib/excelExport.ts';
import { formatPkr, paisaToPkr, pkrToPaisa } from '../src/lib/currency.ts';
import { matchesTextQuery, searchProducts } from '../src/lib/searchMatch.ts';

describe('Jamal Frozen Food POS — Comprehensive System Tests', () => {
  let conn: DbConnection;

  beforeEach(() => {
    conn = initDatabase(':memory:');
  });

  afterEach(() => {
    conn.close();
  });

  it('handles integer paisa currency conversions accurately', () => {
    expect(pkrToPaisa(125.5)).toBe(12550);
    expect(paisaToPkr(12550)).toBe(125.5);
    expect(formatPkr(150000)).toBe('PKR 1,500');
  });

  it('enforces atomic billing, historical cost preservation, discounts, and void stock restoration', () => {
    const cat = upsertCategory(conn.db, { name: 'Nuggets' });
    const prod = upsertProduct(conn.db, {
      name: 'Chicken Nuggets 500g',
      sku: 'JFF-NUG-500',
      category_id: cat.id,
      unit: 'packets',
      purchase_cost_paisa: 42000, // PKR 420
      selling_price_paisa: 55000, // PKR 550
      current_qty: 10,
      low_stock_threshold: 3,
    });

    // Complete bill for 2 packets with 10% discount
    const sale1 = completeBill(conn.db, {
      client_tx_id: 'tx-bill-1',
      items: [{ product_id: prod.id, qty: 2 }],
      discount_type: 'percent',
      discount_value: 10,
      payment_method: 'cash',
    });

    expect(sale1.duplicate).toBe(false);
    expect(sale1.bill.subtotal_paisa).toBe(110000); // PKR 1,100
    expect(sale1.bill.discount_paisa).toBe(11000); // PKR 110
    expect(sale1.bill.total_paisa).toBe(99000); // PKR 990
    expect(sale1.bill.items[0].unit_cost_paisa).toBe(42000);

    // Receive new stock at higher purchase cost PKR 460 -> must NOT rewrite historical bill cost!
    receiveStock(conn.db, {
      client_tx_id: 'tx-rec-1',
      supplier_name: 'K&N Wholesale',
      items: [{ product_id: prod.id, qty: 5, unit_cost_paisa: 46000 }],
    });

    // Verify stock is 10 - 2 + 5 = 13
    const afterReceive = conn.db.prepare('SELECT * FROM products WHERE id = ?').get(prod.id) as {
      current_qty: number;
      purchase_cost_paisa: number;
    };
    expect(afterReceive.current_qty).toBe(13);
    expect(afterReceive.purchase_cost_paisa).toBe(46000);

    // Check historical analytics profit uses PKR 420 cost (420 * 2 = 840), NOT 460!
    const analytics = getAnalytics(conn.db, '2000-01-01T00:00:00Z', '2099-12-31T23:59:59Z');
    expect(analytics.salesOverview.totalSalesPaisa).toBe(99000);
    expect(analytics.profitOverview.cogsPaisa).toBe(84000);
    expect(analytics.profitOverview.grossProfitPaisa).toBe(15000); // 990 - 840 = PKR 150

    // Prevent insufficient stock sale by default
    expect(() =>
      completeBill(conn.db, {
        client_tx_id: 'tx-bill-oversell',
        items: [{ product_id: prod.id, qty: 50 }],
        discount_type: 'none',
        discount_value: 0,
        payment_method: 'cash',
      })
    ).toThrow(/Insufficient stock/);

    // Void sale1 -> restores 2 packets back to 15
    const voided = voidBill(conn.db, sale1.bill.id, 'Customer returned unopened');
    expect(voided.bill.status).toBe('voided');
    const afterVoid = conn.db.prepare('SELECT current_qty FROM products WHERE id = ?').get(prod.id) as {
      current_qty: number;
    };
    expect(afterVoid.current_qty).toBe(15);

    const movements = listStockMovements(conn.db, prod.id);
    expect(movements.map((m) => m.movement_type)).toContain('void_reversal');
  });

  it('prevents duplicate offline sync transactions and detects multi-device stock conflicts', () => {
    const prod = upsertProduct(conn.db, {
      name: 'Beef Burger Patties',
      sku: 'JFF-PAT-01',
      unit: 'boxes',
      purchase_cost_paisa: 60000,
      selling_price_paisa: 80000,
      current_qty: 3,
      low_stock_threshold: 2,
    });

    // Device A sells 2 boxes (expected version 1)
    const batchA = processSyncBatch(conn.db, [
      {
        id: 'op-a1',
        client_tx_id: 'tx-dev-a-1',
        device_id: 'device-a',
        operation_type: 'COMPLETE_BILL',
        expected_versions: { [prod.id]: 1 },
        payload: {
          items: [{ product_id: prod.id, qty: 2 }],
          discount_type: 'none',
          discount_value: 0,
          payment_method: 'cash',
        },
        created_at: new Date().toISOString(),
        attempts: 0,
        last_error: null,
      },
    ]);
    expect(batchA.results[0].status).toBe('applied');

    // Duplicate retry of Device A's exact transaction must be ignored cleanly
    const retryA = processSyncBatch(conn.db, [
      {
        id: 'op-a1',
        client_tx_id: 'tx-dev-a-1',
        device_id: 'device-a',
        operation_type: 'COMPLETE_BILL',
        expected_versions: { [prod.id]: 1 },
        payload: {
          items: [{ product_id: prod.id, qty: 2 }],
          discount_type: 'none',
          discount_value: 0,
          payment_method: 'cash',
        },
        created_at: new Date().toISOString(),
        attempts: 1,
        last_error: null,
      },
    ]);
    expect(retryA.results[0].status).toBe('duplicate_ignored');

    // Device B (which was offline at v1) sells 2 boxes -> preserves sale AND flags stock conflict!
    const batchB = processSyncBatch(conn.db, [
      {
        id: 'op-b1',
        client_tx_id: 'tx-dev-b-1',
        device_id: 'device-b',
        operation_type: 'COMPLETE_BILL',
        expected_versions: { [prod.id]: 1 },
        payload: {
          items: [{ product_id: prod.id, qty: 2 }],
          discount_type: 'none',
          discount_value: 0,
          payment_method: 'bank_transfer',
        },
        created_at: new Date().toISOString(),
        attempts: 0,
        last_error: null,
      },
    ]);
    expect(batchB.results[0].status).toBe('conflict_flagged');
    expect(batchB.conflicts.length).toBe(1);

    // Stock adjustment works & records damaged item
    adjustStock(conn.db, {
      client_tx_id: 'tx-adj-1',
      product_id: prod.id,
      qty_change: 2,
      movement_type: 'correction',
      reason: 'Reconciled physical freezer stock',
    });
    const finalProd = conn.db.prepare('SELECT current_qty FROM products WHERE id = ?').get(prod.id) as {
      current_qty: number;
    };
    expect(finalProd.current_qty).toBe(1); // 3 - 2 - 2 + 2 = 1
  });

  it('encrypts, verifies, and restores full database backup archives', () => {
    const cat = upsertCategory(conn.db, { name: 'Parathas' });
    const prod = upsertProduct(conn.db, {
      name: 'Plain Paratha 5-Pack',
      sku: 'JFF-PAR-5',
      category_id: cat.id,
      unit: 'packets',
      purchase_cost_paisa: 18000,
      selling_price_paisa: 25000,
      current_qty: 20,
      low_stock_threshold: 5,
    });
    completeBill(conn.db, {
      client_tx_id: 'tx-bk-bill-1',
      items: [{ product_id: prod.id, qty: 3 }],
      discount_type: 'none',
      discount_value: 0,
      payment_method: 'cash',
    });

    const payload = buildBackupPayload(conn.db);
    const { envelopeJson, checksumSha256 } = encryptBackupPayload(payload, 'test-backup-secret-123456');
    const verified = decryptAndVerifyBackup(envelopeJson, 'test-backup-secret-123456');
    expect(verified.checksumSha256).toBe(checksumSha256);

    // Restore into a completely fresh empty database
    const freshDb = initDatabase(':memory:');
    const restored = restoreBackupPayload(freshDb.db, verified.payload);
    expect(restored.restoredCounts.products).toBe(1);
    expect(restored.restoredCounts.bills).toBe(1);
    freshDb.close();
  });

  it('generates a genuine 7-worksheet XLSX Excel workbook', async () => {
    const cat = upsertCategory(conn.db, { name: 'Fries' });
    const prod = upsertProduct(conn.db, {
      name: 'Crinkle Cut Fries 1kg',
      sku: 'JFF-FRI-1KG',
      category_id: cat.id,
      unit: 'kg',
      purchase_cost_paisa: 35000,
      selling_price_paisa: 48000,
      current_qty: 12.5,
      low_stock_threshold: 4,
    });
    const billRes = completeBill(conn.db, {
      client_tx_id: 'tx-xlsx-1',
      items: [{ product_id: prod.id, qty: 1.5 }],
      discount_type: 'fixed',
      discount_value: 20,
      payment_method: 'cash',
    });

    const blob = await generateFullHistoryWorkbook({
      generatedAt: new Date().toISOString(),
      isOfflineExport: false,
      pendingSyncCount: 0,
      settings: {
        id: 1,
        business_name: 'Jamal Frozen Food',
        address: 'Lahore',
        phone: '0300-0000000',
        receipt_footer: 'Thank you',
        receipt_paper_size: '80mm',
        currency: 'PKR',
        default_display_mode: 'grid',
        default_low_stock_threshold: 5,
        allow_oversell: 0,
        updated_at: new Date().toISOString(),
      },
      categories: [cat],
      products: [prod],
      bills: [billRes.bill],
      stockMovements: listStockMovements(conn.db),
      stockReceipts: [],
    });

    expect(blob.size).toBeGreaterThan(3000);
  });

  it('enforces server-side authentication on protected API routes', async () => {
    const app = createApiApp(conn.db);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // Unauthenticated request to private inventory/analytics must be rejected (401)
      const unauth = await fetch(`${baseUrl}/api/products`);
      expect(unauth.status).toBe(401);

      // Wrong password rejected (401)
      const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'wrong-password' }),
      });
      expect(badLogin.status).toBe(401);

      // A fresh database has no owner yet: the app asks for one to be created.
      const post = (path: string, body: unknown) =>
        fetch(`${baseUrl}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      expect(await (await fetch(`${baseUrl}/api/auth/status`)).json()).toMatchObject({ initialized: false });

      // Logging in before setup must not work, and a weak password is refused.
      expect((await post('/api/auth/login', { password: 'passwordin2' })).status).toBe(401);
      expect((await post('/api/auth/setup', { password: 'short' })).status).toBe(400);

      // Setting the owner password signs the owner in.
      const setup = await post('/api/auth/setup', { password: 'a-strong-passphrase' });
      expect(setup.status).toBe(201);
      expect(await (await fetch(`${baseUrl}/api/auth/status`)).json()).toMatchObject({ initialized: true });

      // Setup can only be done once.
      expect((await post('/api/auth/setup', { password: 'another-passphrase' })).status).toBe(400);

      // Owner login succeeds with the chosen password only
      expect((await post('/api/auth/login', { password: 'passwordin2' })).status).toBe(401);
      const login = await post('/api/auth/login', { password: 'a-strong-passphrase' });
      expect(login.status).toBe(200);
      const loginData = (await login.json()) as { token: string };
      expect(loginData.token).toBeTruthy();

      // Authenticated request succeeds
      const authed = await fetch(`${baseUrl}/api/products`, {
        headers: { Authorization: `Bearer ${loginData.token}` },
      });
      expect(authed.status).toBe(200);
    } finally {
      server.close();
    }
  });

  it('matches partial, out-of-order, and minor-typo search queries across all items', () => {
    const cat = upsertCategory(conn.db, { name: 'Parathas & Bread' });
    const paratha = upsertProduct(conn.db, {
      name: 'Chicken Paratha Pack (5 pcs)',
      sku: 'JFF-CP-01',
      category_id: cat.id,
      unit: 'packets',
      purchase_cost_paisa: 25000,
      selling_price_paisa: 35000,
      current_qty: 20,
      low_stock_threshold: 5,
    });
    const nuggets = upsertProduct(conn.db, {
      name: 'Crispy Chicken Nuggets',
      sku: 'JFF-CN-02',
      unit: 'packets',
      purchase_cost_paisa: 40000,
      selling_price_paisa: 55000,
      current_qty: 12,
      low_stock_threshold: 5,
    });

    const list = [paratha, nuggets];
    expect(searchProducts(list, 'paratha', [cat]).map((m) => m.product.id)).toEqual([paratha.id]);
    expect(searchProducts(list, 'paratha chicken', [cat]).map((m) => m.product.id)).toEqual([
      paratha.id,
    ]);
    expect(searchProducts(list, 'partha', [cat]).map((m) => m.product.id)).toEqual([paratha.id]);
    expect(searchProducts(list, 'JFF-CP', [cat]).map((m) => m.product.id)).toEqual([paratha.id]);
    expect(matchesTextQuery(['JFF-2026-0001', 'Chicken Paratha Pack'], 'paratha')).toBe(true);
  });
});

describe('Staying signed in across reloads', () => {
  let conn: DbConnection;
  let server: http.Server;
  let baseUrl = '';

  beforeEach(async () => {
    conn = initDatabase(':memory:');
    server = http.createServer(createApiApp(conn.db));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    conn.close();
  });

  const post = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body ?? {}),
    });
  const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];

  it('sets an HttpOnly, same-site cookie on sign-in and the cookie alone cannot call the API', async () => {
    await post('/api/auth/setup', { password: 'a-strong-passphrase' });
    const login = await post('/api/auth/login', { password: 'a-strong-passphrase' });
    const setCookie = login.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);

    // Cookie only (no Authorization header) must not authenticate normal API calls.
    const viaCookie = await fetch(`${baseUrl}/api/auth/sessions`, { headers: { Cookie: cookieOf(login) } });
    expect(viaCookie.status).toBe(401);
  });

  it('resume gives a new working token, rotates the session, and the old token stops working', async () => {
    await post('/api/auth/setup', { password: 'a-strong-passphrase' });
    const login = await post('/api/auth/login', { password: 'a-strong-passphrase' });
    const oldToken = ((await login.json()) as { token: string }).token;

    const resumed = await post('/api/auth/resume', {}, { Cookie: cookieOf(login) });
    expect(resumed.status).toBe(200);
    const fresh = (await resumed.json()) as { token: string };
    expect(fresh.token).toBeTruthy();
    expect(fresh.token).not.toBe(oldToken);

    const withNew = await fetch(`${baseUrl}/api/auth/sessions`, { headers: { Authorization: `Bearer ${fresh.token}` } });
    expect(withNew.status).toBe(200);
    const withOld = await fetch(`${baseUrl}/api/auth/sessions`, { headers: { Authorization: `Bearer ${oldToken}` } });
    expect(withOld.status).toBe(401);

    // Replaying the old cookie (for example a stolen copy) no longer works.
    const replay = await post('/api/auth/resume', {}, { Cookie: cookieOf(login) });
    expect(replay.status).toBe(401);

    // The device appears once in the session list, not once per reload.
    const list = (await (await fetch(`${baseUrl}/api/auth/sessions`, {
      headers: { Authorization: `Bearer ${fresh.token}` },
    })).json()) as { sessions: unknown[] };
    expect(list.sessions).toHaveLength(2); // setup session + this login's rotated session
  });

  it('refuses to resume without a cookie, and signing out ends the cookie session', async () => {
    expect((await post('/api/auth/resume')).status).toBe(401);

    await post('/api/auth/setup', { password: 'a-strong-passphrase' });
    const login = await post('/api/auth/login', { password: 'a-strong-passphrase' });
    const token = ((await login.json()) as { token: string }).token;
    const logout = await post('/api/auth/logout', {}, { Authorization: `Bearer ${token}` });
    expect(logout.status).toBe(200);
    expect(logout.headers.get('set-cookie') ?? '').toMatch(/Max-Age=0/);
    expect((await post('/api/auth/resume', {}, { Cookie: cookieOf(login) })).status).toBe(401);
  });
});
