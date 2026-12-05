/**
 * Cloudflare Workers + D1 + R2 + Backblaze B2 Edge Backend for Jamal Frozen Food.
 * Shares the exact SQL schema defined in /migrations/0001_initial.sql.
 *
 * Configure secrets via Wrangler before deploying:
 *   wrangler secret put OWNER_PASSWORD
 *   wrangler secret put SESSION_SECRET
 *   wrangler secret put BACKUP_ENCRYPTION_KEY
 *   wrangler secret put B2_KEY_ID
 *   wrangler secret put B2_APPLICATION_KEY
 *   wrangler secret put B2_BUCKET_ID
 *   wrangler secret put B2_BUCKET_NAME
 */

export interface Env {
  DB: D1Database;
  R2_BUCKET: R2Bucket;
  OWNER_PASSWORD?: string;
  SESSION_SECRET: string;
  BACKUP_ENCRYPTION_KEY?: string;
  B2_KEY_ID?: string;
  B2_APPLICATION_KEY?: string;
  B2_BUCKET_ID?: string;
  B2_BUCKET_NAME?: string;
  B2_RETENTION_DAYS?: string;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function requireWorkerAuth(request: Request, env: Env): Promise<{ userId: string; sessionId: string } | null> {
  const auth = request.headers.get('Authorization');
  if (!auth?.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  if (!token) return null;
  const tokenHash = await sha256Hex(`${env.SESSION_SECRET}:${token}`);
  const row = await env.DB.prepare(
    'SELECT id, user_id, expires_at, revoked_at FROM sessions WHERE token_hash = ?'
  )
    .bind(tokenHash)
    .first<{ id: string; user_id: string; expires_at: string; revoked_at: string | null }>();
  if (!row || row.revoked_at || row.expires_at <= new Date().toISOString()) return null;
  return { userId: row.user_id, sessionId: row.id };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return json({ ok: true, runtime: 'cloudflare-workers', timestamp: new Date().toISOString() });
    }

    if (url.pathname === '/api/bootstrap' && request.method === 'GET') {
      const auth = await requireWorkerAuth(request, env);
      if (!auth) return json({ error: 'Authentication required' }, 401);

      const [settings, categories, products, bills, stockMovements, stockReceipts] = await Promise.all([
        env.DB.prepare('SELECT * FROM business_settings WHERE id = 1').first(),
        env.DB.prepare('SELECT * FROM categories ORDER BY is_active DESC, name ASC').all(),
        env.DB.prepare('SELECT * FROM products ORDER BY is_active DESC, name ASC').all(),
        env.DB.prepare('SELECT * FROM bills ORDER BY created_at DESC LIMIT 1000').all(),
        env.DB.prepare('SELECT * FROM stock_movements ORDER BY created_at DESC LIMIT 1000').all(),
        env.DB.prepare('SELECT * FROM stock_receipts ORDER BY received_at DESC LIMIT 500').all(),
      ]);

      return json({
        serverTime: new Date().toISOString(),
        settings,
        categories: categories.results,
        products: products.results,
        bills: bills.results,
        stockMovements: stockMovements.results,
        stockReceipts: stockReceipts.results,
      });
    }

    if (url.pathname === '/api/products/image' && request.method === 'POST') {
      const auth = await requireWorkerAuth(request, env);
      if (!auth) return json({ error: 'Authentication required' }, 401);
      const body = (await request.json()) as { dataUrl: string; productId: string };
      const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(body.dataUrl || '');
      if (!match) return json({ error: 'Invalid image payload' }, 400);
      const bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
      const key = `products/${body.productId}-${Date.now()}.${match[1].split('/')[1]}`;
      await env.R2_BUCKET.put(key, bytes, { httpMetadata: { contentType: match[1] } });
      return json({ url: `/r2/${key}`, storage: 'r2' });
    }

    return json({ error: 'Route handled by primary Express/D1 deployment or not found' }, 404);
  },

  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    if (!env.B2_KEY_ID || !env.B2_APPLICATION_KEY || !env.B2_BUCKET_ID || !env.B2_BUCKET_NAME) {
      return;
    }
    const tables = await Promise.all([
      env.DB.prepare('SELECT * FROM business_settings').all(),
      env.DB.prepare('SELECT * FROM categories').all(),
      env.DB.prepare('SELECT * FROM products').all(),
      env.DB.prepare('SELECT * FROM bills').all(),
      env.DB.prepare('SELECT * FROM bill_items').all(),
      env.DB.prepare('SELECT * FROM stock_receipts').all(),
      env.DB.prepare('SELECT * FROM stock_receipt_items').all(),
      env.DB.prepare('SELECT * FROM stock_movements').all(),
      env.DB.prepare('SELECT * FROM void_records').all(),
    ]);
    const payload = JSON.stringify({
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      tables: {
        business_settings: tables[0].results,
        categories: tables[1].results,
        products: tables[2].results,
        bills: tables[3].results,
        bill_items: tables[4].results,
        stock_receipts: tables[5].results,
        stock_receipt_items: tables[6].results,
        stock_movements: tables[7].results,
        void_records: tables[8].results,
      },
    });
    const authResp = await fetch('https://api.backblazeb2.com/b2api/v2/b2_authorize_account', {
      headers: { Authorization: 'Basic ' + btoa(`${env.B2_KEY_ID}:${env.B2_APPLICATION_KEY}`) },
    });
    if (!authResp.ok) return;
    const authData = (await authResp.json()) as { apiUrl: string; authorizationToken: string };
    const upResp = await fetch(`${authData.apiUrl}/b2api/v2/b2_get_upload_url`, {
      method: 'POST',
      headers: { Authorization: authData.authorizationToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ bucketId: env.B2_BUCKET_ID }),
    });
    if (!upResp.ok) return;
    const upData = (await upResp.json()) as { uploadUrl: string; authorizationToken: string };
    const encKey = await crypto.subtle.importKey(
      'raw',
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.BACKUP_ENCRYPTION_KEY || env.SESSION_SECRET)),
      { name: 'AES-GCM' },
      false,
      ['encrypt']
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, encKey, new TextEncoder().encode(payload));
    const body = JSON.stringify({
      format: 'jff-worker-backup-v1',
      iv: Array.from(iv),
      ciphertextBase64: btoa(String.fromCharCode(...new Uint8Array(cipherBuf))),
    });
    const sha1Buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(body));
    const sha1Hex = Array.from(new Uint8Array(sha1Buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    await fetch(upData.uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: upData.authorizationToken,
        'X-Bz-File-Name': encodeURIComponent(`jamal-frozen-food-${new Date().toISOString().replace(/[:.]/g, '-')}.jffbackup`),
        'Content-Type': 'application/octet-stream',
        'X-Bz-Content-Sha1': sha1Hex,
      },
      body,
    });
  },
};
