import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import { b64urlEncode } from '../src/shared/webpush.ts';
import { buildDailySummary, buildSaleMessage } from '../src/shared/pushMessages.ts';
import {
  notifySale,
  saveSubscription,
  sendDailySummary,
  shopDayBounds,
  updatePrefs,
} from '../workers/src/notifications.ts';
import { completeBill, upsertCategory, upsertProduct } from '../workers/src/pos.ts';

/** Minimal D1 look-alike over better-sqlite3, enough for the Worker code under test. */
function d1Shim(sqlite: Database.Database) {
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async <T>() => (sqlite.prepare(sql).get(...args) as T | undefined) ?? null,
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...args) as T[] }),
    run: async () => {
      const r = sqlite.prepare(sql).run(...args);
      return { success: true, meta: { changes: r.changes } };
    },
    __sql: sql,
    __args: args,
  });
  return {
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: Array<ReturnType<typeof stmt>>) => {
      const out: unknown[] = [];
      sqlite.exec('BEGIN');
      try {
        for (const s of stmts) out.push(await s.run());
        sqlite.exec('COMMIT');
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
      return out;
    },
    exec: async (sql: string) => sqlite.exec(sql),
  } as never;
}

async function fakeBrowserSub(endpoint: string) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return {
    endpoint,
    p256dh: b64urlEncode(pub),
    auth: b64urlEncode(crypto.getRandomValues(new Uint8Array(16))),
  };
}

describe('push notifications (Worker)', () => {
  let db: ReturnType<typeof d1Shim>;
  let calls: Array<{ url: string; status: number }>;
  let statusFor: Record<string, number>;
  const fakeFetch = (async (url: string) => {
    const status = statusFor[url] ?? 201;
    calls.push({ url, status });
    return new Response(null, { status });
  }) as unknown as typeof fetch;

  beforeEach(async () => {
    const sqlite = new Database(':memory:');
    const dir = path.resolve(__dirname, '../migrations');
    for (const f of fs.readdirSync(dir).sort()) sqlite.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
    // The Worker only seeds this row once per process, so each fresh test database needs it up front.
    sqlite.exec(`INSERT INTO business_settings (id, business_name, address, phone, receipt_footer, receipt_paper_size,
      currency, default_display_mode, default_low_stock_threshold, allow_oversell, updated_at)
      VALUES (1, 'Jamal Frozen Food', '', '', 'Thanks', '80mm', 'PKR', 'grid', 5, 0, '2026-01-01')`);
    db = d1Shim(sqlite);
    calls = [];
    statusFor = {};
  });

  const seedSale = async (deviceId: string, txId = 'tx-1') => {
    const cat = await upsertCategory(db, { name: 'Nuggets' });
    const prod = await upsertProduct(db, {
      name: 'Chicken Nuggets',
      sku: 'NUG-1',
      category_id: cat.id,
      unit: 'packets',
      purchase_cost_paisa: 42000,
      selling_price_paisa: 55000,
      current_qty: 10,
      low_stock_threshold: 3,
    });
    await completeBill(db, { client_tx_id: txId, device_id: deviceId, payment_method: 'cash', items: [{ product_id: prod.id, qty: 2 }] } as never);
    return prod;
  };

  it('sends a sale alert to other phones but not the selling phone unless it opted in', async () => {
    await saveSubscription(db, { ...(await fakeBrowserSub('https://push.test/owner')), device_id: 'dev-owner' });
    await saveSubscription(db, { ...(await fakeBrowserSub('https://push.test/staff')), device_id: 'dev-staff' });
    await seedSale('dev-staff');

    expect((await notifySale(db, 'tx-1', fakeFetch)).sent).toBe(1);
    expect(calls.map((c) => c.url)).toEqual(['https://push.test/owner']);

    calls = [];
    await updatePrefs(db, 'https://push.test/staff', { own_sales: true });
    expect((await notifySale(db, 'tx-1', fakeFetch)).sent).toBe(2);
  });

  it('respects the sale alert switch and drops expired subscriptions', async () => {
    await saveSubscription(db, { ...(await fakeBrowserSub('https://push.test/a')), device_id: 'dev-a', prefs: { sale_alerts: false } });
    await saveSubscription(db, { ...(await fakeBrowserSub('https://push.test/b')), device_id: 'dev-b' });
    await seedSale('dev-x');
    statusFor['https://push.test/b'] = 410;

    expect((await notifySale(db, 'tx-1', fakeFetch)).sent).toBe(0);
    expect(calls.map((c) => c.url)).toEqual(['https://push.test/b']);
    const left = await (db as never as { prepare: (s: string) => { all: () => Promise<{ results: unknown[] }> } })
      .prepare('SELECT endpoint FROM push_subscriptions')
      .all();
    expect(left.results).toHaveLength(1);
  });

  it('sends one daily summary per phone listing out and low stock', async () => {
    await saveSubscription(db, { ...(await fakeBrowserSub('https://push.test/owner')), device_id: 'dev-owner' });
    const prod = await seedSale('dev-owner');
    expect(prod.id).toBeTruthy();
    const out = await sendDailySummary(db, new Date(), fakeFetch);
    expect(out.sent).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it('builds readable messages', () => {
    const summary = buildDailySummary({
      out: [{ label: 'Samosa', qty: 0, unit: 'packets' }],
      low: [{ label: 'Nuggets', qty: 2, unit: 'packets' }],
      salesCount: 12,
      salesTotalPaisa: 1850000,
    });
    expect(summary.title).toBe('Stock check: 1 out · 1 low');
    expect(summary.body).toContain('Out: Samosa');
    expect(summary.body).toContain('Low: Nuggets (2 left)');
    expect(summary.body).toContain('Today: 12 sales');
    expect(summary.tag).toBe('daily-summary');
    expect(buildDailySummary({ out: [], low: [], salesCount: 0, salesTotalPaisa: 0 }).title).toMatch(/all items in stock/i);
    expect(typeof buildSaleMessage).toBe('function');
  });

  it("uses Pakistan's calendar day for 'today'", () => {
    // 2026-12-21 21:00 in Pakistan is 16:00 UTC.
    const { startIso, endIso } = shopDayBounds(new Date('2026-12-21T16:00:00Z'));
    expect(startIso).toBe('2026-12-20T19:00:00.000Z');
    expect(endIso).toBe('2026-12-21T19:00:00.000Z');
  });
});
