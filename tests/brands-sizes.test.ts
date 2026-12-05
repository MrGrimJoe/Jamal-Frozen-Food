import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initDatabase, type DbConnection } from '../src/server/db.ts';
import {
  completeBill,
  deleteProduct,
  listProducts,
  listStockMovements,
  processSyncBatch,
  receiveStock,
  upsertProduct,
} from '../src/server/services/posService.ts';
import { productLabel, sizeRank } from '../src/shared/productLabel.ts';

const base = {
  unit: 'packets',
  purchase_cost_paisa: 40000,
  selling_price_paisa: 55000,
  current_qty: 10,
  low_stock_threshold: 2,
};

describe('Brands, sizes and delete', () => {
  let conn: DbConnection;

  beforeEach(() => {
    conn = initDatabase(':memory:');
  });

  afterEach(() => {
    conn.close();
  });

  it('stores brand and size and builds a readable label', () => {
    const p = upsertProduct(conn.db, { ...base, name: 'Chicken Nuggets', sku: 'N-L', brand: "K&N's", size_label: 'Large' });
    expect(p.brand).toBe("K&N's");
    expect(p.size_label).toBe('Large');
    expect(productLabel(p)).toBe("K&N's Chicken Nuggets (Large)");
    expect(productLabel({ name: 'Samosa', brand: '', size_label: '' })).toBe('Samosa');
    expect(productLabel({ name: "K&N's Nuggets", brand: "K&N's", size_label: '' })).toBe("K&N's Nuggets");
  });

  it('keeps one spelling per brand regardless of case or spacing', () => {
    upsertProduct(conn.db, { ...base, name: 'Nuggets', sku: 'A', brand: 'Kolson', size_label: 'Small' });
    const second = upsertProduct(conn.db, { ...base, name: 'Nuggets', sku: 'B', brand: '  kolson  ', size_label: 'Large' });
    expect(second.brand).toBe('Kolson');
  });

  it('supports custom sizes and rejects the same brand + name + size twice', () => {
    upsertProduct(conn.db, { ...base, name: 'Ice Cream', sku: 'IC-1', brand: 'Walls', size_label: '1.5 kg tub' });
    expect(() =>
      upsertProduct(conn.db, { ...base, name: 'ice cream', sku: 'IC-2', brand: 'walls', size_label: '1.5 KG TUB' })
    ).toThrow(/already exists/);
    const other = upsertProduct(conn.db, { ...base, name: 'Ice Cream', sku: 'IC-3', brand: 'Walls', size_label: 'Family pack' });
    expect(other.size_label).toBe('Family pack');
  });

  it('does not block editing legacy items that have no brand or size', () => {
    const a = upsertProduct(conn.db, { ...base, name: 'Paratha', sku: 'P-1' });
    upsertProduct(conn.db, { ...base, name: 'Paratha', sku: 'P-2' });
    const edited = upsertProduct(conn.db, { ...base, id: a.id, name: 'Paratha', sku: 'P-1', selling_price_paisa: 60000 });
    expect(edited.selling_price_paisa).toBe(60000);
  });

  it('orders sizes Small < Medium < Large < Big Jar < Packet < custom', () => {
    const sizes = ['Family pack', 'Packet', 'Large', 'Small', 'Big Jar', 'Medium'];
    sizes.sort((a, b) => sizeRank(a) - sizeRank(b) || a.localeCompare(b));
    expect(sizes).toEqual(['Small', 'Medium', 'Large', 'Big Jar', 'Packet', 'Family pack']);
  });

  it('snapshots the full label on bills and shows it in stock history', () => {
    const p = upsertProduct(conn.db, { ...base, name: 'Seekh Kabab', sku: 'SK-L', brand: 'Menu', size_label: 'Big Jar' });
    const { bill } = completeBill(conn.db, {
      client_tx_id: 'tx-label-1',
      items: [{ product_id: p.id, qty: 1 }],
      discount_type: 'none',
      discount_value: 0,
      payment_method: 'cash',
    });
    expect(bill.items[0].product_name_snapshot).toBe('Menu Seekh Kabab (Big Jar)');
    const moves = listStockMovements(conn.db, p.id);
    expect(moves.every((m) => m.product_name === 'Menu Seekh Kabab (Big Jar)')).toBe(true);
  });

  it('erases an item that was never sold, including its opening stock history', () => {
    const p = upsertProduct(conn.db, { ...base, name: 'Fries', sku: 'F-1' });
    const result = deleteProduct(conn.db, p.id);
    expect(result.outcome).toBe('deleted');
    expect(listProducts(conn.db).find((x) => x.id === p.id)).toBeUndefined();
    expect(listStockMovements(conn.db, p.id)).toHaveLength(0);
    expect(deleteProduct(conn.db, p.id).outcome).toBe('deleted'); // safe to replay
  });

  it('archives instead of erasing an item that is on a bill or a stock receipt', () => {
    const sold = upsertProduct(conn.db, { ...base, name: 'Wings', sku: 'W-1' });
    completeBill(conn.db, {
      client_tx_id: 'tx-wings',
      items: [{ product_id: sold.id, qty: 1 }],
      discount_type: 'none',
      discount_value: 0,
      payment_method: 'cash',
    });
    expect(deleteProduct(conn.db, sold.id).outcome).toBe('archived');
    const kept = listProducts(conn.db).find((x) => x.id === sold.id);
    expect(kept?.is_active).toBe(0);

    const received = upsertProduct(conn.db, { ...base, name: 'Kebab', sku: 'K-1' });
    receiveStock(conn.db, {
      client_tx_id: 'tx-recv',
      items: [{ product_id: received.id, qty: 5, unit_cost_paisa: 41000 }],
    });
    expect(deleteProduct(conn.db, received.id).outcome).toBe('archived');
  });

  it('applies DELETE_PRODUCT through the offline sync queue and ignores replays', () => {
    const p = upsertProduct(conn.db, { ...base, name: 'Rolls', sku: 'R-1' });
    const op = {
      id: 'op-1',
      client_tx_id: 'op-1',
      device_id: 'dev-test',
      operation_type: 'DELETE_PRODUCT' as const,
      payload: { id: p.id },
      created_at: new Date().toISOString(),
      attempts: 0,
      last_error: null,
    };
    expect(processSyncBatch(conn.db, [op]).results[0].status).toBe('applied');
    expect(listProducts(conn.db)).toHaveLength(0);
    expect(processSyncBatch(conn.db, [op]).results[0].status).toBe('duplicate_ignored');
  });

  it('upgrades an existing 0001 database without losing products', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jff-migrate-'));
    const dbPath = path.join(dir, 'legacy.db');
    const legacy = new Database(dbPath);
    legacy.exec(fs.readFileSync(path.resolve('migrations/0001_initial.sql'), 'utf8'));
    legacy
      .prepare("INSERT INTO schema_migrations (version, applied_at) VALUES ('0001_initial.sql', ?)")
      .run(new Date().toISOString());
    const now = new Date().toISOString();
    legacy
      .prepare(
        `INSERT INTO products (id, name, sku, unit, created_at, updated_at) VALUES ('legacy-1', 'Old Item', 'OLD-1', 'pcs', ?, ?)`
      )
      .run(now, now);
    legacy.close();

    const upgraded = initDatabase(dbPath);
    try {
      const row = upgraded.db.prepare("SELECT brand, size_label FROM products WHERE id = 'legacy-1'").get() as {
        brand: string;
        size_label: string;
      };
      expect(row).toEqual({ brand: '', size_label: '' });
    } finally {
      upgraded.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
