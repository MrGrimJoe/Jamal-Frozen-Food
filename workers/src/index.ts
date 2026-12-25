import type { ScheduledController } from '@cloudflare/workers-types';
import type { PaymentMethod, SessionInfo, SyncQueueItem } from '../../src/shared/types.ts';
import {
  SESSION_COOKIE,
  changeOwnerPassword,
  checkLoginRateLimit,
  clearedSessionCookie,
  createSession,
  getAuthStatus,
  readCookie,
  recordAuthFailure,
  requireAuth,
  resumeSession,
  sessionCookie,
  setupOwnerAccount,
  verifyOwnerCredentials,
} from './auth.ts';
import { authorizeB2, downloadFromB2, getB2Config, uploadToB2 } from './b2.ts';
import {
  decryptAndVerifyBackup,
  fetchBackupArchiveBytes,
  listBackupRecords,
  restoreBackupPayload,
  runEncryptedBackup,
} from './backup.ts';
import {
  adjustStock,
  completeBill,
  deleteProduct,
  friendlyError,
  getAnalytics,
  getFullHistoryExportPayload,
  getSettings,
  listBillsWithItems,
  listCategories,
  listProducts,
  listStockMovements,
  listStockReceipts,
  processSyncBatch,
  receiveStock,
  voidStockReceipt,
  settleBill,
  updateSettings,
  upsertCategory,
  upsertProduct,
  voidBill,
} from './pos.ts';
import {
  getPushStatus,
  notifySale,
  removeSubscription,
  saveSubscription,
  sendDailySummary,
  sendTest,
  updatePrefs,
  type PushPrefs,
} from './notifications.ts';
import { json, type Env } from './types.ts';

/** The nightly backup runs at 02:00 UTC; the end-of-day stock alert at 17:30 UTC (10:30 pm in Pakistan). */
const DAILY_SUMMARY_CRON = '30 17 * * *';

type WaitUntil = { waitUntil(promise: Promise<unknown>): void };

/** Alerts must never slow down or break a sale, so failures are logged and swallowed. */
function runInBackground(ctx: WaitUntil | undefined, task: Promise<unknown>): void {
  const safe = task.catch((err) => console.error('[push] failed:', err instanceof Error ? err.message : err));
  if (ctx) ctx.waitUntil(safe);
}

const ALLOWED_IMAGE_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown';
}

async function readJson<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new Error('Invalid JSON request body.');
  }
}

export default {
  async fetch(request: Request, env: Env, ctx?: WaitUntil): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const method = request.method.toUpperCase();

    // Serve product images stored privately in Backblaze B2
    if (pathname.startsWith('/uploads/') && method === 'GET') {
      const fileName = pathname.slice('/uploads/'.length);
      if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
        return json({ error: 'Invalid file name' }, 400);
      }
      const b2 = getB2Config(env);
      if (!b2.configured) {
        return json({ error: 'File storage not configured' }, 404);
      }
      try {
        const auth = await authorizeB2(b2.keyId, b2.appKey);
        const file = await downloadFromB2(auth, b2.bucketName, `products/${fileName}`);
        if (!file) return json({ error: 'File not found' }, 404);
        return new Response(file.bytes, {
          status: 200,
          headers: {
            'Content-Type': file.contentType,
            'Cache-Control': 'public, max-age=31536000, immutable',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      } catch (err) {
        return json({ error: err instanceof Error ? err.message : 'Failed to load image' }, 502);
      }
    }

    if (!pathname.startsWith('/api/')) {
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return json({ error: 'Not found' }, 404);
    }

    try {
      if (pathname === '/api/health' && method === 'GET') {
        return json({
          ok: true,
          runtime: 'cloudflare-workers',
          service: 'Jamal Frozen Food POS',
          timestamp: new Date().toISOString(),
        });
      }

      if (pathname === '/api/auth/status' && method === 'GET') {
        return json(await getAuthStatus(env.DB, env));
      }

      if (pathname === '/api/auth/setup' && method === 'POST') {
        const ip = clientIp(request);
        const limit = await checkLoginRateLimit(env.DB, ip);
        if (!limit.allowed) {
          return json(
            { error: 'Too many setup attempts. Please wait before trying again.' },
            429,
            { 'Retry-After': String(limit.retryAfterSec) }
          );
        }
        try {
          const { password, deviceLabel } = await readJson<{ password?: string; deviceLabel?: string }>(request);
          const { userId } = await setupOwnerAccount(env.DB, env, password || '', ip);
          const session = await createSession(
            env.DB,
            env,
            userId,
            deviceLabel || 'Owner Browser',
            request.headers.get('User-Agent') || '',
            ip
          );
          const secure = url.protocol === 'https:' || request.headers.get('X-Forwarded-Proto') === 'https';
          return json(
            { token: session.token, expiresAt: session.expiresAt, username: 'owner' },
            201,
            { 'Set-Cookie': sessionCookie(session.token, session.expiresAt, secure) }
          );
        } catch (err) {
          await recordAuthFailure(env.DB, ip, pathname);
          return json({ error: friendlyError(err, 'Setup failed') }, 400);
        }
      }

      if (pathname === '/api/auth/login' && method === 'POST') {
        const ip = clientIp(request);
        const limit = await checkLoginRateLimit(env.DB, ip);
        if (!limit.allowed) {
          return json(
            { error: 'Too many login attempts. Please wait before trying again.' },
            429,
            { 'Retry-After': String(limit.retryAfterSec) }
          );
        }

        const { password, deviceLabel } = await readJson<{ password?: string; deviceLabel?: string }>(request);
        if (!password) {
          return json({ error: 'Password is required.' }, 400);
        }

        const verified = await verifyOwnerCredentials(env.DB, env, password);
        if (!verified) {
          await recordAuthFailure(env.DB, ip, pathname);
          return json({ error: 'Incorrect password.' }, 401);
        }

        const session = await createSession(
          env.DB,
          env,
          verified.userId,
          deviceLabel || 'POS Browser',
          request.headers.get('User-Agent') || '',
          ip
        );
        const secure = url.protocol === 'https:' || request.headers.get('X-Forwarded-Proto') === 'https';
        return json(
          { token: session.token, expiresAt: session.expiresAt, username: verified.username },
          200,
          { 'Set-Cookie': sessionCookie(session.token, session.expiresAt, secure) }
        );
      }

      if (pathname === '/api/auth/resume' && method === 'POST') {
        const secure = url.protocol === 'https:' || request.headers.get('X-Forwarded-Proto') === 'https';
        const cookieToken = readCookie(request.headers.get('Cookie'), SESSION_COOKIE);
        const resumed = cookieToken
          ? await resumeSession(env.DB, env, cookieToken, request.headers.get('User-Agent') || '', clientIp(request))
          : null;
        if (!resumed) {
          return json({ error: 'No active session' }, 401, { 'Set-Cookie': clearedSessionCookie(secure) });
        }
        return json(resumed, 200, { 'Set-Cookie': sessionCookie(resumed.token, resumed.expiresAt, secure) });
      }

      // All remaining API routes require valid Bearer session token
      const auth = await requireAuth(request, env);
      if (!auth) {
        return json({ error: 'Authentication required' }, 401);
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        const secure = url.protocol === 'https:' || request.headers.get('X-Forwarded-Proto') === 'https';
        await env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?')
          .bind(new Date().toISOString(), auth.sessionId)
          .run();
        return json({ ok: true }, 200, { 'Set-Cookie': clearedSessionCookie(secure) });
      }

      if (pathname === '/api/auth/password' && method === 'POST') {
        try {
          const { currentPassword, newPassword } = await readJson<{
            currentPassword?: string;
            newPassword?: string;
          }>(request);
          await changeOwnerPassword(
            env.DB,
            env,
            auth.userId,
            currentPassword || '',
            newPassword || '',
            auth.sessionId,
            clientIp(request)
          );
          return json({ ok: true });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Unable to update password.' }, 400);
        }
      }

      if (pathname === '/api/auth/sessions' && method === 'GET') {
        const res = await env.DB.prepare(
          `SELECT id, device_label, ip_address, created_at, last_seen_at, expires_at
           FROM sessions
           WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
           ORDER BY last_seen_at DESC`
        )
          .bind(auth.userId, new Date().toISOString())
          .all<Omit<SessionInfo, 'is_current'>>();
        return json({
          sessions: (res.results || []).map((r) => ({ ...r, is_current: r.id === auth.sessionId })),
        });
      }

      if (pathname.startsWith('/api/auth/sessions/') && method === 'DELETE') {
        const targetId = decodeURIComponent(pathname.slice('/api/auth/sessions/'.length));
        await env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ?')
          .bind(new Date().toISOString(), targetId, auth.userId)
          .run();
        return json({ ok: true });
      }

      if (pathname === '/api/bootstrap' && method === 'GET') {
        const [settings, categories, products, bills, stockMovements, stockReceipts] = await Promise.all([
          getSettings(env.DB),
          listCategories(env.DB),
          listProducts(env.DB),
          listBillsWithItems(env.DB, 1000),
          listStockMovements(env.DB, undefined, 1000),
          listStockReceipts(env.DB, 500),
        ]);
        return json({
          serverTime: new Date().toISOString(),
          settings,
          categories,
          products,
          bills,
          stockMovements,
          stockReceipts,
        });
      }

      if (pathname === '/api/settings' && method === 'GET') {
        return json({ settings: await getSettings(env.DB) });
      }

      if (pathname === '/api/settings' && method === 'PUT') {
        try {
          const patch = await readJson<Record<string, unknown>>(request);
          return json({ settings: await updateSettings(env.DB, patch) });
        } catch (err) {
          return json({ error: friendlyError(err, 'Failed to update settings') }, 400);
        }
      }

      if (pathname === '/api/categories' && method === 'GET') {
        return json({ categories: await listCategories(env.DB) });
      }

      if (pathname === '/api/categories' && method === 'POST') {
        try {
          const body = await readJson<{ id?: string; name: string; is_active?: number }>(request);
          return json({ category: await upsertCategory(env.DB, body) });
        } catch (err) {
          return json({ error: friendlyError(err, 'Invalid category') }, 400);
        }
      }

      if (pathname === '/api/products' && method === 'GET') {
        return json({ products: await listProducts(env.DB) });
      }

      if (pathname === '/api/products' && method === 'POST') {
        try {
          const body = await readJson<Parameters<typeof upsertProduct>[1]>(request);
          return json({ product: await upsertProduct(env.DB, body) });
        } catch (err) {
          return json({ error: friendlyError(err, 'Invalid product') }, 400);
        }
      }

      if (pathname.startsWith('/api/products/') && pathname !== '/api/products/image' && method === 'DELETE') {
        try {
          const productId = decodeURIComponent(pathname.slice('/api/products/'.length));
          return json(await deleteProduct(env.DB, productId));
        } catch (err) {
          return json({ error: friendlyError(err, 'Failed to delete product') }, 400);
        }
      }

      if (pathname === '/api/products/image' && method === 'POST') {
        try {
          const { dataUrl, productId } = await readJson<{ dataUrl?: string; productId?: string }>(request);
          if (!dataUrl || !productId) {
            return json({ error: 'dataUrl and productId are required.' }, 400);
          }
          const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
          if (!match) {
            return json({ error: 'Image must be a valid JPEG, PNG, or WebP base64 payload.' }, 400);
          }
          const mimeType = match[1];
          const ext = ALLOWED_IMAGE_MIME[mimeType];
          const bytes = Buffer.from(match[2], 'base64');
          if (bytes.length > 2 * 1024 * 1024) {
            return json({ error: 'Product image exceeds the 2 MB limit.' }, 400);
          }
          const b2 = getB2Config(env);
          if (!b2.configured) {
            return json({ error: 'Backblaze B2 image storage is not configured.' }, 503);
          }
          const safeId = productId.replace(/[^a-zA-Z0-9_-]/g, '');
          const fileName = `${safeId}-${Date.now()}${ext}`;
          const b2Auth = await authorizeB2(b2.keyId, b2.appKey);
          await uploadToB2(b2Auth, b2.bucketId, `products/${fileName}`, new Uint8Array(bytes), mimeType);
          return json({ url: `/uploads/${fileName}`, storage: 'b2' });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Image upload failed' }, 400);
        }
      }

      if (pathname === '/api/chachoo' && method === 'GET') {
        const row = await env.DB.prepare('SELECT data_json, updated_at FROM chachoo_ledger WHERE id = 1').first<{
          data_json: string;
          updated_at: string;
        }>();
        return json({ ledger: row ? JSON.parse(row.data_json) : null, updated_at: row?.updated_at ?? null });
      }

      if (pathname === '/api/chachoo' && method === 'PUT') {
        try {
          const { ledger } = await readJson<{ ledger?: unknown }>(request);
          if (!ledger || typeof ledger !== 'object') return json({ error: 'Missing ledger' }, 400);
          const now = new Date().toISOString();
          await env.DB.prepare(
            `INSERT INTO chachoo_ledger (id, data_json, updated_at) VALUES (1, ?, ?)
             ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`
          )
            .bind(JSON.stringify(ledger), now)
            .run();
          return json({ saved: true, updated_at: now });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Could not save' }, 400);
        }
      }

      if (pathname === '/api/push/status' && method === 'GET') {
        return json(await getPushStatus(env.DB, url.searchParams.get('endpoint'), url.origin));
      }

      if (pathname === '/api/push/subscribe' && method === 'POST') {
        try {
          const body = await readJson<{
            subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
            device_id?: string;
            device_label?: string;
            prefs?: Partial<PushPrefs>;
          }>(request);
          const sub = body.subscription;
          const prefs = await saveSubscription(env.DB, {
            endpoint: sub?.endpoint || '',
            p256dh: sub?.keys?.p256dh || '',
            auth: sub?.keys?.auth || '',
            device_id: body.device_id,
            device_label: body.device_label,
            prefs: body.prefs,
          });
          return json({ subscribed: true, prefs }, 201);
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Could not turn on alerts' }, 400);
        }
      }

      if (pathname === '/api/push/prefs' && method === 'POST') {
        try {
          const { endpoint, prefs } = await readJson<{ endpoint?: string; prefs?: Partial<PushPrefs> }>(request);
          return json({ prefs: await updatePrefs(env.DB, endpoint || '', prefs || {}) });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Could not save alert choices' }, 400);
        }
      }

      if (pathname === '/api/push/unsubscribe' && method === 'POST') {
        const { endpoint } = await readJson<{ endpoint?: string }>(request);
        if (endpoint) await removeSubscription(env.DB, endpoint);
        return json({ subscribed: false });
      }

      if (pathname === '/api/push/test' && method === 'POST') {
        try {
          const { endpoint } = await readJson<{ endpoint?: string }>(request);
          return json(await sendTest(env.DB, endpoint || ''));
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Test alert failed' }, 400);
        }
      }

      if (pathname === '/api/bills' && method === 'GET') {
        return json({ bills: await listBillsWithItems(env.DB, 1000) });
      }

      if (pathname === '/api/bills' && method === 'POST') {
        try {
          const body = await readJson<Parameters<typeof completeBill>[1]>(request);
          const result = await completeBill(env.DB, body);
          if (!result.duplicate) runInBackground(ctx, notifySale(env.DB, body.client_tx_id));
          return json(result, result.duplicate ? 200 : 201);
        } catch (err) {
          return json({ error: friendlyError(err, 'Billing failed') }, 400);
        }
      }

      if (pathname.startsWith('/api/bills/') && pathname.endsWith('/settle') && method === 'POST') {
        try {
          const billId = decodeURIComponent(pathname.slice('/api/bills/'.length, -'/settle'.length));
          const { payment_method, paid_at, device_id } = await readJson<{
            payment_method?: PaymentMethod;
            paid_at?: string;
            device_id?: string;
          }>(request);
          return json(await settleBill(env.DB, billId, payment_method as PaymentMethod, paid_at, device_id || 'server'));
        } catch (err) {
          return json({ error: friendlyError(err, 'Failed to mark bill as paid') }, 400);
        }
      }

      if (pathname.startsWith('/api/bills/') && pathname.endsWith('/void') && method === 'POST') {
        try {
          const billId = decodeURIComponent(pathname.slice('/api/bills/'.length, -'/void'.length));
          const { reason, device_id } = await readJson<{ reason?: string; device_id?: string }>(request);
          return json(await voidBill(env.DB, billId, reason || '', device_id || 'server'));
        } catch (err) {
          return json({ error: friendlyError(err, 'Failed to void bill') }, 400);
        }
      }

      if (pathname === '/api/stock/movements' && method === 'GET') {
        const productId = url.searchParams.get('productId') || undefined;
        return json({ movements: await listStockMovements(env.DB, productId, 1000) });
      }

      if (pathname === '/api/stock/receipts' && method === 'GET') {
        return json({ receipts: await listStockReceipts(env.DB, 500) });
      }

      if (pathname === '/api/stock/receive' && method === 'POST') {
        try {
          const body = await readJson<Parameters<typeof receiveStock>[1]>(request);
          const result = await receiveStock(env.DB, body);
          return json(result, result.duplicate ? 200 : 201);
        } catch (err) {
          return json({ error: friendlyError(err, 'Failed to receive stock') }, 400);
        }
      }

      const voidReceiptMatch = pathname.match(/^\/api\/stock\/receipts\/([^/]+)\/void$/);
      if (voidReceiptMatch && method === 'POST') {
        try {
          const { reason, device_id } = await readJson<{ reason?: string; device_id?: string }>(request);
          const result = await voidStockReceipt(env.DB, decodeURIComponent(voidReceiptMatch[1]), reason || '', device_id || 'server');
          return json(result);
        } catch (err) {
          return json({ error: friendlyError(err, 'Failed to cancel stock receipt') }, 400);
        }
      }

      if (pathname === '/api/stock/adjust' && method === 'POST') {
        try {
          const body = await readJson<Parameters<typeof adjustStock>[1]>(request);
          const result = await adjustStock(env.DB, body);
          return json(result, result.duplicate ? 200 : 201);
        } catch (err) {
          return json({ error: friendlyError(err, 'Failed to adjust stock') }, 400);
        }
      }

      if (pathname === '/api/sync/push' && method === 'POST') {
        try {
          const { operations } = await readJson<{ operations?: SyncQueueItem[] }>(request);
          if (!Array.isArray(operations)) {
            return json({ error: 'operations array is required' }, 400);
          }
          const outcome = await processSyncBatch(env.DB, operations);
          // Sales rung up offline reach the server here, so this is when they are announced.
          const newSales = operations.filter(
            (op) =>
              op.operation_type === 'COMPLETE_BILL' &&
              outcome.results.some(
                (r) => r.client_tx_id === op.client_tx_id && (r.status === 'applied' || r.status === 'conflict_flagged')
              )
          );
          for (const op of newSales) runInBackground(ctx, notifySale(env.DB, op.client_tx_id));
          const [products, categories, settings] = await Promise.all([
            listProducts(env.DB),
            listCategories(env.DB),
            getSettings(env.DB),
          ]);
          return json({
            ...outcome,
            serverTime: new Date().toISOString(),
            products,
            categories,
            settings,
          });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Sync push failed' }, 400);
        }
      }

      if (pathname === '/api/sync/pull' && method === 'GET') {
        const [settings, categories, products, bills, stockMovements, stockReceipts] = await Promise.all([
          getSettings(env.DB),
          listCategories(env.DB),
          listProducts(env.DB),
          listBillsWithItems(env.DB, 1000),
          listStockMovements(env.DB, undefined, 1000),
          listStockReceipts(env.DB, 500),
        ]);
        return json({
          serverTime: new Date().toISOString(),
          settings,
          categories,
          products,
          bills,
          stockMovements,
          stockReceipts,
        });
      }

      if (pathname === '/api/analytics' && method === 'GET') {
        const start = url.searchParams.get('start') || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
        const end = url.searchParams.get('end') || new Date().toISOString();
        return json({ analytics: await getAnalytics(env.DB, start, end) });
      }

      if (pathname === '/api/export/history' && method === 'GET') {
        return json(await getFullHistoryExportPayload(env.DB));
      }

      if (pathname === '/api/backups' && method === 'GET') {
        const b2 = getB2Config(env);
        const [records, pCount, bCount, mCount] = await Promise.all([
          listBackupRecords(env.DB),
          env.DB.prepare('SELECT COUNT(*) as c FROM products').first<{ c: number }>(),
          env.DB.prepare('SELECT COUNT(*) as c FROM bills').first<{ c: number }>(),
          env.DB.prepare('SELECT COUNT(*) as c FROM stock_movements').first<{ c: number }>(),
        ]);
        return json({
          b2Configured: b2.configured,
          b2BucketName: b2.bucketName || null,
          b2RetentionDays: b2.retentionDays,
          r2Configured: false,
          records,
          dbStats: {
            products: pCount?.c ?? 0,
            bills: bCount?.c ?? 0,
            movements: mCount?.c ?? 0,
          },
        });
      }

      if (pathname === '/api/backups/run' && method === 'POST') {
        try {
          const body = await readJson<{ target?: 'auto' | 'b2' | 'local' }>(request).catch(
            () => ({} as { target?: 'auto' | 'b2' | 'local' })
          );
          const result = await runEncryptedBackup(env.DB, env, { target: body.target || 'auto' });
          return json({ record: result.record }, 201);
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Backup failed' }, 400);
        }
      }

      if (pathname.startsWith('/api/backups/download/') && method === 'GET') {
        const key = decodeURIComponent(pathname.slice('/api/backups/download/'.length));
        const bytes = await fetchBackupArchiveBytes(env, key);
        if (!bytes) {
          return json({ error: 'Backup archive not found.' }, 404);
        }
        return new Response(bytes, {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': `attachment; filename="${key}"`,
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      if (pathname === '/api/backups/verify' && method === 'POST') {
        try {
          const { archiveJson, backupKey } = await readJson<{ archiveJson?: string; backupKey?: string }>(request);
          let text = archiveJson;
          if (!text && backupKey) {
            const bytes = await fetchBackupArchiveBytes(env, backupKey);
            if (bytes) text = new TextDecoder().decode(bytes);
          }
          if (!text) {
            return json({ error: 'Provide an encrypted backup archive to verify.' }, 400);
          }
          const verified = decryptAndVerifyBackup(text, env);
          return json({
            valid: true,
            checksumSha256: verified.checksumSha256,
            exportedAt: verified.payload.exportedAt,
            counts: {
              categories: verified.payload.tables.categories.length,
              products: verified.payload.tables.products.length,
              bills: verified.payload.tables.bills.length,
              bill_items: verified.payload.tables.bill_items.length,
              stock_movements: verified.payload.tables.stock_movements.length,
              stock_receipts: verified.payload.tables.stock_receipts.length,
            },
          });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Verification failed' }, 400);
        }
      }

      if (pathname === '/api/backups/restore' && method === 'POST') {
        try {
          const { archiveJson, backupKey } = await readJson<{ archiveJson?: string; backupKey?: string }>(request);
          let text = archiveJson;
          if (!text && backupKey) {
            const bytes = await fetchBackupArchiveBytes(env, backupKey);
            if (bytes) text = new TextDecoder().decode(bytes);
          }
          if (!text) {
            return json({ error: 'Provide an encrypted backup archive to restore.' }, 400);
          }
          const verified = decryptAndVerifyBackup(text, env);
          const outcome = await restoreBackupPayload(env.DB, verified.payload);
          return json({ restored: true, checksumSha256: verified.checksumSha256, ...outcome });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Restore failed' }, 400);
        }
      }

      return json({ error: 'API route not found' }, 404);
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'Internal server error' }, 500);
    }
  },

  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    if (controller.cron === DAILY_SUMMARY_CRON) {
      try {
        await sendDailySummary(env.DB);
      } catch (err) {
        console.error('[cron] daily summary failed:', err instanceof Error ? err.message : err);
      }
      return;
    }
    const b2 = getB2Config(env);
    if (!b2.configured) return;
    try {
      await runEncryptedBackup(env.DB, env, { target: 'b2' });
    } catch (err) {
      console.error('[cron] backup failed:', err instanceof Error ? err.message : err);
    }
  },
};
