import express from 'express';
import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import type { PaymentMethod } from '../shared/types.ts';
import {
  AuthRateLimiter,
  changeOwnerPassword,
  createSession,
  getAuthStatus,
  requireAuth,
  setupOwnerAccount,
  verifyOwnerCredentials,
  type AuthenticatedRequest,
  SESSION_COOKIE,
  clearedSessionCookie,
  readCookie,
  resumeSession,
  sessionCookie,
} from './auth.ts';
import {
  decryptAndVerifyBackup,
  getB2Config,
  getLocalBackupFilePath,
  listBackupRecords,
  restoreBackupPayload,
  runEncryptedBackup,
} from './services/backupService.ts';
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
  updateSettings,
  upsertCategory,
  upsertProduct,
  voidBill,
  voidStockReceipt,
  settleBill,
} from './services/posService.ts';
import { getR2Config, saveProductImage } from './services/r2Service.ts';
import type { SessionInfo, SyncQueueItem } from '../shared/types.ts';

export function createApiApp(db: Database.Database) {
  const app = express();
  const authLimiter = new AuthRateLimiter(12, 15 * 60 * 1000);

  app.set('trust proxy', 1);
  const isSecure = (req: express.Request) => req.secure || req.headers['x-forwarded-proto'] === 'https';
  app.use(express.json({ limit: '12mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Safe local upload serving
  app.get('/uploads/:fileName', (req, res) => {
    const fileName = path.basename(req.params.fileName || '');
    if (!fileName || fileName !== req.params.fileName) {
      res.status(400).json({ error: 'Invalid file name' });
      return;
    }
    const baseDir = path.resolve('./data/uploads');
    const target = path.resolve(baseDir, fileName);
    if (!target.startsWith(baseDir + path.sep) || !fs.existsSync(target)) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    res.sendFile(target);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'Jamal Frozen Food POS', timestamp: new Date().toISOString() });
  });

  // Auth routes (public only for login/setup/status)
  app.get('/api/auth/status', (_req, res) => {
    res.json(getAuthStatus(db));
  });

  app.post('/api/auth/setup', (req, res) => {
    const ip = req.ip || 'unknown';
    const limit = authLimiter.check(`setup:${ip}`);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      res.status(429).json({ error: 'Too many setup attempts. Please wait before trying again.' });
      return;
    }

    try {
      const { password, deviceLabel } = req.body as { password?: string; deviceLabel?: string };
      const { userId } = setupOwnerAccount(db, password || '', ip);
      const session = createSession(
        db,
        userId,
        deviceLabel || 'Owner Browser',
        req.headers['user-agent'] || '',
        ip
      );
      authLimiter.reset(`setup:${ip}`);
      res.setHeader('Set-Cookie', sessionCookie(session.token, session.expiresAt, isSecure(req)));
      res.status(201).json({
        token: session.token,
        expiresAt: session.expiresAt,
        username: 'owner',
      });
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Setup failed') });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const ip = req.ip || 'unknown';
    const limit = authLimiter.check(`login:${ip}`);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      res.status(429).json({ error: 'Too many login attempts. Please wait before trying again.' });
      return;
    }

    const { password, deviceLabel } = req.body as { password?: string; deviceLabel?: string };
    if (!password) {
      res.status(400).json({ error: 'Password is required.' });
      return;
    }

    const verified = verifyOwnerCredentials(db, password);
    if (!verified) {
      res.status(401).json({ error: 'Incorrect password.' });
      return;
    }

    authLimiter.reset(`login:${ip}`);
    const session = createSession(
      db,
      verified.userId,
      deviceLabel || 'POS Browser',
      req.headers['user-agent'] || '',
      ip
    );
    res.setHeader('Set-Cookie', sessionCookie(session.token, session.expiresAt, isSecure(req)));
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      username: verified.username,
    });
  });

  // Called when the page loads: trades the HttpOnly cookie for a fresh in-memory token (see auth.ts).
  app.post('/api/auth/resume', (req, res) => {
    const cookieToken = readCookie(req.headers.cookie, SESSION_COOKIE);
    const resumed = cookieToken
      ? resumeSession(db, cookieToken, req.headers['user-agent'] || '', req.ip || 'unknown')
      : null;
    if (!resumed) {
      res.setHeader('Set-Cookie', clearedSessionCookie(isSecure(req)));
      res.status(401).json({ error: 'No active session' });
      return;
    }
    res.setHeader('Set-Cookie', sessionCookie(resumed.token, resumed.expiresAt, isSecure(req)));
    res.json(resumed);
  });

  const authMiddleware = requireAuth(db);

  app.post('/api/auth/logout', authMiddleware, (req: AuthenticatedRequest, res) => {
    const now = new Date().toISOString();
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(now, req.auth!.sessionId);
    res.setHeader('Set-Cookie', clearedSessionCookie(isSecure(req)));
    res.json({ ok: true });
  });

  app.post('/api/auth/password', authMiddleware, (req: AuthenticatedRequest, res) => {
    try {
      const { currentPassword, newPassword } = req.body as {
        currentPassword?: string;
        newPassword?: string;
      };
      changeOwnerPassword(
        db,
        req.auth!.userId,
        currentPassword || '',
        newPassword || '',
        req.auth!.sessionId,
        req.ip || ''
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Unable to update password.') });
    }
  });

  app.get('/api/auth/sessions', authMiddleware, (req: AuthenticatedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT id, device_label, ip_address, created_at, last_seen_at, expires_at
         FROM sessions
         WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
         ORDER BY last_seen_at DESC`
      )
      .all(req.auth!.userId, new Date().toISOString()) as Array<Omit<SessionInfo, 'is_current'>>;

    res.json({
      sessions: rows.map((r) => ({
        ...r,
        is_current: r.id === req.auth!.sessionId,
      })),
    });
  });

  app.delete('/api/auth/sessions/:id', authMiddleware, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '');
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ?').run(
      new Date().toISOString(),
      targetId,
      req.auth!.userId
    );
    res.json({ ok: true });
  });

  // Bootstrap snapshot for offline IndexedDB hydration
  app.get('/api/bootstrap', authMiddleware, (_req, res) => {
    res.json({
      serverTime: new Date().toISOString(),
      settings: getSettings(db),
      categories: listCategories(db),
      products: listProducts(db),
      bills: listBillsWithItems(db, 1000),
      stockMovements: listStockMovements(db, undefined, 1000),
      stockReceipts: listStockReceipts(db, 500),
    });
  });

  app.get('/api/settings', authMiddleware, (_req, res) => {
    res.json({ settings: getSettings(db) });
  });

  app.put('/api/settings', authMiddleware, (req, res) => {
    try {
      const settings = updateSettings(db, req.body);
      res.json({ settings });
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Failed to update settings') });
    }
  });

  app.get('/api/categories', authMiddleware, (_req, res) => {
    res.json({ categories: listCategories(db) });
  });

  app.post('/api/categories', authMiddleware, (req, res) => {
    try {
      const category = upsertCategory(db, req.body);
      res.json({ category });
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Invalid category') });
    }
  });

  app.get('/api/products', authMiddleware, (_req, res) => {
    res.json({ products: listProducts(db) });
  });

  app.post('/api/products', authMiddleware, (req, res) => {
    try {
      const product = upsertProduct(db, req.body);
      res.json({ product });
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Invalid product') });
    }
  });

  app.delete('/api/products/:id', authMiddleware, (req, res) => {
    try {
      res.json(deleteProduct(db, String(req.params.id || '')));
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Failed to delete product') });
    }
  });

  app.post('/api/products/image', authMiddleware, async (req, res) => {
    try {
      const { dataUrl, productId } = req.body as { dataUrl?: string; productId?: string };
      if (!dataUrl || !productId) {
        res.status(400).json({ error: 'dataUrl and productId are required.' });
        return;
      }
      const uploaded = await saveProductImage(dataUrl, productId);
      res.json(uploaded);
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Image upload failed') });
    }
  });

  app.get('/api/bills', authMiddleware, (_req, res) => {
    res.json({ bills: listBillsWithItems(db, 1000) });
  });

  app.post('/api/bills', authMiddleware, (req, res) => {
    try {
      const result = completeBill(db, req.body);
      res.status(result.duplicate ? 200 : 201).json(result);
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Billing failed') });
    }
  });

  app.post('/api/bills/:id/settle', authMiddleware, (req, res) => {
    try {
      const { payment_method, paid_at, device_id } = req.body as {
        payment_method?: PaymentMethod;
        paid_at?: string;
        device_id?: string;
      };
      const result = settleBill(db, String(req.params.id), payment_method as PaymentMethod, paid_at, device_id || 'server');
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Failed to mark bill as paid') });
    }
  });

  app.post('/api/bills/:id/void', authMiddleware, (req, res) => {
    try {
      const { reason, device_id } = req.body as { reason?: string; device_id?: string };
      const result = voidBill(db, String(req.params.id), reason || '', device_id || 'server');
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Failed to void bill') });
    }
  });

  app.get('/api/stock/movements', authMiddleware, (req, res) => {
    const productId = typeof req.query.productId === 'string' ? req.query.productId : undefined;
    res.json({ movements: listStockMovements(db, productId, 1000) });
  });

  app.get('/api/stock/receipts', authMiddleware, (_req, res) => {
    res.json({ receipts: listStockReceipts(db, 500) });
  });

  app.post('/api/stock/receive', authMiddleware, (req, res) => {
    try {
      const result = receiveStock(db, req.body);
      res.status(result.duplicate ? 200 : 201).json(result);
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Failed to receive stock') });
    }
  });

  app.post('/api/stock/receipts/:id/void', authMiddleware, (req, res) => {
    try {
      const { reason, device_id } = req.body || {};
      res.json(voidStockReceipt(db, String(req.params.id), reason || '', device_id || 'server'));
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Failed to cancel stock receipt') });
    }
  });

  app.post('/api/stock/adjust', authMiddleware, (req, res) => {
    try {
      const result = adjustStock(db, req.body);
      res.status(result.duplicate ? 200 : 201).json(result);
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Failed to adjust stock') });
    }
  });

  // Synchronization endpoints
  app.post('/api/sync/push', authMiddleware, (req, res) => {
    try {
      const { operations } = req.body as { operations?: SyncQueueItem[] };
      if (!Array.isArray(operations)) {
        res.status(400).json({ error: 'operations array is required' });
        return;
      }
      const outcome = processSyncBatch(db, operations);
      res.json({
        ...outcome,
        serverTime: new Date().toISOString(),
        products: listProducts(db),
        categories: listCategories(db),
        settings: getSettings(db),
      });
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Sync push failed') });
    }
  });

  app.get('/api/sync/pull', authMiddleware, (_req, res) => {
    res.json({
      serverTime: new Date().toISOString(),
      settings: getSettings(db),
      categories: listCategories(db),
      products: listProducts(db),
      bills: listBillsWithItems(db, 1000),
      stockMovements: listStockMovements(db, undefined, 1000),
      stockReceipts: listStockReceipts(db, 500),
    });
  });

  app.get('/api/analytics', authMiddleware, (req, res) => {
    const start =
      typeof req.query.start === 'string' && req.query.start
        ? req.query.start
        : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const end =
      typeof req.query.end === 'string' && req.query.end
        ? req.query.end
        : new Date().toISOString();

    if (Number.isNaN(Date.parse(start)) || Number.isNaN(Date.parse(end))) {
      res.status(400).json({ error: 'Start and end must be valid dates.' });
      return;
    }
    if (Date.parse(start) > Date.parse(end)) {
      res.status(400).json({ error: 'The start date must be before the end date.' });
      return;
    }

    res.json({ analytics: getAnalytics(db, start, end) });
  });

  app.get('/api/export/history', authMiddleware, (_req, res) => {
    res.json(getFullHistoryExportPayload(db));
  });

  // Infrastructure, Backups & Restoration
  app.get('/api/backups', authMiddleware, (_req, res) => {
    const b2 = getB2Config();
    const r2 = getR2Config();
    const records = listBackupRecords(db);
    const dbStats = {
      products: (db.prepare('SELECT COUNT(*) as c FROM products').get() as { c: number }).c,
      bills: (db.prepare('SELECT COUNT(*) as c FROM bills').get() as { c: number }).c,
      movements: (db.prepare('SELECT COUNT(*) as c FROM stock_movements').get() as { c: number }).c,
    };

    res.json({
      b2Configured: b2.configured,
      b2BucketName: b2.bucketName || null,
      b2RetentionDays: b2.retentionDays,
      r2Configured: r2.configured,
      records,
      dbStats,
    });
  });

  app.post('/api/backups/run', authMiddleware, async (req, res) => {
    try {
      const target = (req.body as { target?: 'auto' | 'b2' | 'local' })?.target || 'auto';
      const result = await runEncryptedBackup(db, { target });
      res.status(201).json({ record: result.record });
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Backup failed') });
    }
  });

  app.get('/api/backups/download/:key', authMiddleware, (req, res) => {
    const filePath = getLocalBackupFilePath(String(req.params.key || ''));
    if (!filePath) {
      res.status(404).json({ error: 'Local backup file not found.' });
      return;
    }
    res.download(filePath);
  });

  app.post('/api/backups/verify', authMiddleware, (req, res) => {
    try {
      const { archiveJson, backupKey } = req.body as { archiveJson?: string; backupKey?: string };
      let buf: Buffer | null = null;
      if (archiveJson) {
        buf = Buffer.from(archiveJson, 'utf8');
      } else if (backupKey) {
        const fp = getLocalBackupFilePath(backupKey);
        if (fp) buf = fs.readFileSync(fp);
      }
      if (!buf) {
        res.status(400).json({ error: 'Provide an encrypted backup archive to verify.' });
        return;
      }
      const verified = decryptAndVerifyBackup(buf);
      res.json({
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
      res.status(400).json({ error: friendlyError(err, 'Verification failed') });
    }
  });

  app.post('/api/backups/restore', authMiddleware, async (req, res) => {
    try {
      const { archiveJson, backupKey } = req.body as { archiveJson?: string; backupKey?: string };
      let buf: Buffer | null = null;
      if (archiveJson) {
        buf = Buffer.from(archiveJson, 'utf8');
      } else if (backupKey) {
        const fp = getLocalBackupFilePath(backupKey);
        if (fp) buf = fs.readFileSync(fp);
      }
      if (!buf) {
        res.status(400).json({ error: 'Provide an encrypted backup archive to restore.' });
        return;
      }
      const verified = decryptAndVerifyBackup(buf);
      // Restoring replaces everything, so keep a copy of the current database first.
      const snapshotDir = path.join(path.dirname(path.resolve(db.name)), 'pre-restore');
      fs.mkdirSync(snapshotDir, { recursive: true });
      await db.backup(path.join(snapshotDir, `before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.db`));
      const outcome = restoreBackupPayload(db, verified.payload);
      res.json({
        restored: true,
        checksumSha256: verified.checksumSha256,
        ...outcome,
      });
    } catch (err) {
      res.status(400).json({ error: friendlyError(err, 'Restore failed') });
    }
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  return app;
}
