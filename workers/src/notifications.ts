import type { D1Database } from '@cloudflare/workers-types';
import type { Bill, BillItem } from '../../src/shared/types.ts';
import { computeInventoryOverview } from '../../src/shared/inventoryStatus.ts';
import { buildDailySummary, buildSaleMessage, type PushMessage } from '../../src/shared/pushMessages.ts';
import { generateVapidKeys, sendWebPush, type PushOptions, type VapidKeys } from '../../src/shared/webpush.ts';
import { listProducts } from './pos.ts';

/** The shop runs on Pakistan time (UTC+5, no daylight saving). "Today" means that calendar day. */
const SHOP_UTC_OFFSET_HOURS = 5;

export interface PushSubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  device_id: string;
  device_label: string;
  sale_alerts: number;
  daily_summary: number;
  own_sales: number;
  created_at: string;
  last_success_at: string | null;
  last_error: string | null;
}

export interface PushPrefs {
  sale_alerts: boolean;
  daily_summary: boolean;
  own_sales: boolean;
}

type FetchImpl = typeof fetch;

/** Reads the signing keys, creating them on first use so there is nothing to set up by hand. */
export async function getVapid(db: D1Database, siteOrigin = ''): Promise<VapidKeys & { subject: string }> {
  let row = await db
    .prepare('SELECT vapid_public, vapid_private_jwk, site_origin FROM push_config WHERE id = 1')
    .first<{ vapid_public: string; vapid_private_jwk: string; site_origin: string }>();
  if (!row) {
    const keys = await generateVapidKeys();
    await db
      .prepare(
        `INSERT OR IGNORE INTO push_config (id, vapid_public, vapid_private_jwk, site_origin, created_at)
         VALUES (1, ?, ?, ?, ?)`
      )
      .bind(keys.publicKey, keys.privateJwk, siteOrigin, new Date().toISOString())
      .run();
    row = await db
      .prepare('SELECT vapid_public, vapid_private_jwk, site_origin FROM push_config WHERE id = 1')
      .first<{ vapid_public: string; vapid_private_jwk: string; site_origin: string }>();
  }
  if (!row) throw new Error('Could not create push keys.');
  if (siteOrigin && row.site_origin !== siteOrigin) {
    await db.prepare('UPDATE push_config SET site_origin = ? WHERE id = 1').bind(siteOrigin).run();
    row.site_origin = siteOrigin;
  }
  return {
    publicKey: row.vapid_public,
    privateJwk: row.vapid_private_jwk,
    // The push services want a contact for the sender: the site address is enough.
    subject: row.site_origin.startsWith('https://') ? row.site_origin : 'mailto:owner@jamal-frozen-food.example',
  };
}

const toPrefs = (r: Pick<PushSubscriptionRow, 'sale_alerts' | 'daily_summary' | 'own_sales'>): PushPrefs => ({
  sale_alerts: r.sale_alerts === 1,
  daily_summary: r.daily_summary === 1,
  own_sales: r.own_sales === 1,
});

export async function getPushStatus(
  db: D1Database,
  endpoint: string | null,
  siteOrigin: string
): Promise<{ publicKey: string; subscribed: boolean; prefs: PushPrefs | null; devices: number }> {
  const vapid = await getVapid(db, siteOrigin);
  const count = await db.prepare('SELECT COUNT(*) AS c FROM push_subscriptions').first<{ c: number }>();
  const mine = endpoint
    ? await db
        .prepare('SELECT sale_alerts, daily_summary, own_sales FROM push_subscriptions WHERE endpoint = ?')
        .bind(endpoint)
        .first<Pick<PushSubscriptionRow, 'sale_alerts' | 'daily_summary' | 'own_sales'>>()
    : null;
  return { publicKey: vapid.publicKey, subscribed: Boolean(mine), prefs: mine ? toPrefs(mine) : null, devices: count?.c ?? 0 };
}

export async function saveSubscription(
  db: D1Database,
  input: {
    endpoint: string;
    p256dh: string;
    auth: string;
    device_id?: string;
    device_label?: string;
    prefs?: Partial<PushPrefs>;
  }
): Promise<PushPrefs> {
  if (!/^https:\/\//.test(input.endpoint) || !input.p256dh || !input.auth) {
    throw new Error('That is not a valid push subscription.');
  }
  const prefs: PushPrefs = {
    sale_alerts: input.prefs?.sale_alerts ?? true,
    daily_summary: input.prefs?.daily_summary ?? true,
    own_sales: input.prefs?.own_sales ?? false,
  };
  await db
    .prepare(
      `INSERT INTO push_subscriptions
         (id, endpoint, p256dh, auth, device_id, device_label, sale_alerts, daily_summary, own_sales, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         p256dh = excluded.p256dh, auth = excluded.auth, device_id = excluded.device_id,
         device_label = excluded.device_label, sale_alerts = excluded.sale_alerts,
         daily_summary = excluded.daily_summary, own_sales = excluded.own_sales, last_error = NULL`
    )
    .bind(
      crypto.randomUUID(),
      input.endpoint,
      input.p256dh,
      input.auth,
      (input.device_id || '').slice(0, 80),
      (input.device_label || '').slice(0, 120),
      prefs.sale_alerts ? 1 : 0,
      prefs.daily_summary ? 1 : 0,
      prefs.own_sales ? 1 : 0,
      new Date().toISOString()
    )
    .run();
  return prefs;
}

export async function updatePrefs(db: D1Database, endpoint: string, patch: Partial<PushPrefs>): Promise<PushPrefs> {
  const row = await db
    .prepare('SELECT sale_alerts, daily_summary, own_sales FROM push_subscriptions WHERE endpoint = ?')
    .bind(endpoint)
    .first<Pick<PushSubscriptionRow, 'sale_alerts' | 'daily_summary' | 'own_sales'>>();
  if (!row) throw new Error('This device is not subscribed to alerts.');
  const next: PushPrefs = { ...toPrefs(row), ...patch };
  await db
    .prepare('UPDATE push_subscriptions SET sale_alerts = ?, daily_summary = ?, own_sales = ? WHERE endpoint = ?')
    .bind(next.sale_alerts ? 1 : 0, next.daily_summary ? 1 : 0, next.own_sales ? 1 : 0, endpoint)
    .run();
  return next;
}

export async function removeSubscription(db: D1Database, endpoint: string): Promise<void> {
  await db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(endpoint).run();
}

/** Sends one message to the given subscriptions and tidies up: dead ones are removed, results are recorded. */
async function deliver(
  db: D1Database,
  subs: PushSubscriptionRow[],
  message: PushMessage,
  opts: PushOptions,
  fetchImpl: FetchImpl
): Promise<{ sent: number; failed: number; removed: number; lastError?: string }> {
  if (subs.length === 0) return { sent: 0, failed: 0, removed: 0 };
  const vapid = await getVapid(db);
  let sent = 0;
  let failed = 0;
  let removed = 0;
  let lastError: string | undefined;
  await Promise.all(
    subs.map(async (s) => {
      const res = await sendWebPush(
        { endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth },
        message,
        vapid,
        { ...opts, topic: opts.topic ?? message.tag },
        fetchImpl
      );
      if (res.ok) {
        sent += 1;
        await db
          .prepare('UPDATE push_subscriptions SET last_success_at = ?, last_error = NULL WHERE id = ?')
          .bind(new Date().toISOString(), s.id)
          .run();
      } else if (res.gone) {
        removed += 1;
        await db.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(s.id).run();
      } else {
        failed += 1;
        lastError = res.error || `Push service answered ${res.status}`;
        await db.prepare('UPDATE push_subscriptions SET last_error = ? WHERE id = ?').bind(lastError, s.id).run();
      }
    })
  );
  return { sent, failed, removed, lastError };
}

export async function sendTest(
  db: D1Database,
  endpoint: string,
  fetchImpl: FetchImpl = fetch
): Promise<{ sent: number; failed: number; removed: number; lastError?: string }> {
  const sub = await db
    .prepare('SELECT * FROM push_subscriptions WHERE endpoint = ?')
    .bind(endpoint)
    .first<PushSubscriptionRow>();
  if (!sub) throw new Error('This device is not subscribed to alerts.');
  return deliver(
    db,
    [sub],
    { title: 'Alerts are on', body: 'Sales and the end-of-day stock check will show up here.', url: '/', tag: 'test' },
    { urgency: 'high', ttl: 120 },
    fetchImpl
  );
}

/** Alert for one finished sale. The phone that made the sale is skipped unless it asked to hear about its own. */
export async function notifySale(
  db: D1Database,
  clientTxId: string,
  fetchImpl: FetchImpl = fetch
): Promise<{ sent: number }> {
  const bill = await db.prepare('SELECT * FROM bills WHERE client_tx_id = ?').bind(clientTxId).first<Bill>();
  if (!bill || bill.status !== 'completed') return { sent: 0 };
  const items = (
    await db.prepare('SELECT * FROM bill_items WHERE bill_id = ?').bind(bill.id).all<BillItem>()
  ).results;

  const subs = (
    await db
      .prepare(
        `SELECT * FROM push_subscriptions
         WHERE sale_alerts = 1 AND (own_sales = 1 OR device_id = '' OR device_id != ?)`
      )
      .bind(bill.device_id || '')
      .all<PushSubscriptionRow>()
  ).results;

  const out = await deliver(db, subs, buildSaleMessage(bill, items ?? []), { urgency: 'high', ttl: 60 * 60 * 6 }, fetchImpl);
  return { sent: out.sent };
}

/** UTC bounds of the shop's current calendar day. */
export function shopDayBounds(now: Date): { startIso: string; endIso: string } {
  const shift = SHOP_UTC_OFFSET_HOURS * 3600_000;
  const localMidnight = Math.floor((now.getTime() + shift) / 86_400_000) * 86_400_000;
  return {
    startIso: new Date(localMidnight - shift).toISOString(),
    endIso: new Date(localMidnight - shift + 86_400_000).toISOString(),
  };
}

/** The one end-of-day alert: what is out, what is low, and a closing line for today's sales. */
export async function sendDailySummary(
  db: D1Database,
  now = new Date(),
  fetchImpl: FetchImpl = fetch
): Promise<{ sent: number }> {
  const subs = (
    await db.prepare('SELECT * FROM push_subscriptions WHERE daily_summary = 1').all<PushSubscriptionRow>()
  ).results;
  if (!subs || subs.length === 0) return { sent: 0 };

  const { startIso, endIso } = shopDayBounds(now);
  const sales = await db
    .prepare(
      `SELECT COUNT(*) AS c, COALESCE(SUM(total_paisa), 0) AS total FROM bills
       WHERE status = 'completed' AND created_at >= ? AND created_at < ?`
    )
    .bind(startIso, endIso)
    .first<{ c: number; total: number }>();

  const overview = computeInventoryOverview(await listProducts(db));
  const line = (i: { label: string; qty: number; unit: string }) => ({ label: i.label, qty: i.qty, unit: i.unit });
  const message = buildDailySummary({
    out: overview.outOfStockItems.map(line),
    low: overview.lowStockItems.map(line),
    salesCount: sales?.c ?? 0,
    salesTotalPaisa: sales?.total ?? 0,
  });
  const out = await deliver(db, subs, message, { urgency: 'normal', ttl: 60 * 60 * 10 }, fetchImpl);
  return { sent: out.sent };
}
