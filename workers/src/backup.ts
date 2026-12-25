import crypto from 'node:crypto';
import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import type { BackupRecord } from '../../src/shared/types.ts';
import { getSessionSecret } from './auth.ts';
import { authorizeB2, downloadFromB2, getB2Config, pruneOldB2Backups, uploadToB2 } from './b2.ts';
import type { Env } from './types.ts';

export interface EncryptedBackupEnvelope {
  format: 'jff-backup-v1';
  createdAt: string;
  algorithm: 'aes-256-gcm';
  salt: string;
  iv: string;
  authTag: string;
  plaintextSha256: string;
  ciphertextBase64: string;
}

export interface BackupPayload {
  schemaVersion: number;
  exportedAt: string;
  tables: {
    business_settings: unknown[];
    categories: unknown[];
    products: unknown[];
    bills: unknown[];
    bill_items: unknown[];
    stock_receipts: unknown[];
    stock_receipt_items: unknown[];
    stock_movements: unknown[];
    void_records: unknown[];
    synchronization_records: unknown[];
    audit_logs: unknown[];
    /** Added later; backups made before it simply do not have it. */
    chachoo_ledger?: unknown[];
  };
}

function getBackupEncryptionSecret(env: Env): string {
  const key = env.BACKUP_ENCRYPTION_KEY?.trim();
  return key && key.length >= 16 ? key : getSessionSecret(env);
}

export async function buildBackupPayload(db: D1Database): Promise<BackupPayload> {
  const [
    business_settings,
    categories,
    products,
    bills,
    bill_items,
    stock_receipts,
    stock_receipt_items,
    stock_movements,
    void_records,
    synchronization_records,
    audit_logs,
    chachoo_ledger,
  ] = await Promise.all([
    db.prepare('SELECT * FROM business_settings').all(),
    db.prepare('SELECT * FROM categories').all(),
    db.prepare('SELECT * FROM products').all(),
    db.prepare('SELECT * FROM bills').all(),
    db.prepare('SELECT * FROM bill_items').all(),
    db.prepare('SELECT * FROM stock_receipts').all(),
    db.prepare('SELECT * FROM stock_receipt_items').all(),
    db.prepare('SELECT * FROM stock_movements').all(),
    db.prepare('SELECT * FROM void_records').all(),
    db.prepare('SELECT * FROM synchronization_records').all(),
    db.prepare('SELECT * FROM audit_logs').all(),
    db.prepare('SELECT * FROM chachoo_ledger').all().catch(() => ({ results: [] })),
  ]);

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    tables: {
      business_settings: business_settings.results || [],
      categories: categories.results || [],
      products: products.results || [],
      bills: bills.results || [],
      bill_items: bill_items.results || [],
      stock_receipts: stock_receipts.results || [],
      stock_receipt_items: stock_receipt_items.results || [],
      stock_movements: stock_movements.results || [],
      void_records: void_records.results || [],
      synchronization_records: synchronization_records.results || [],
      audit_logs: audit_logs.results || [],
      chachoo_ledger: chachoo_ledger.results || [],
    },
  };
}

export function encryptBackupPayload(
  payload: BackupPayload,
  env: Env
): { envelopeJson: Buffer; checksumSha256: string } {
  const secret = getBackupEncryptionSecret(env);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const checksumSha256 = crypto.createHash('sha256').update(plaintext).digest('hex');

  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(secret, salt, 32);
  const iv = crypto.randomBytes(12);

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const envelope: EncryptedBackupEnvelope = {
    format: 'jff-backup-v1',
    createdAt: payload.exportedAt,
    algorithm: 'aes-256-gcm',
    salt: salt.toString('hex'),
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
    plaintextSha256: checksumSha256,
    ciphertextBase64: ciphertext.toString('base64'),
  };

  return {
    envelopeJson: Buffer.from(JSON.stringify(envelope), 'utf8'),
    checksumSha256,
  };
}

export function decryptAndVerifyBackup(
  archiveText: string,
  env: Env
): { payload: BackupPayload; checksumSha256: string } {
  const envelope = JSON.parse(archiveText) as EncryptedBackupEnvelope;
  if (envelope.format !== 'jff-backup-v1' || envelope.algorithm !== 'aes-256-gcm') {
    throw new Error('Invalid backup archive format.');
  }

  const secret = getBackupEncryptionSecret(env);
  const salt = Buffer.from(envelope.salt, 'hex');
  const iv = Buffer.from(envelope.iv, 'hex');
  const authTag = Buffer.from(envelope.authTag, 'hex');
  const ciphertext = Buffer.from(envelope.ciphertextBase64, 'base64');
  const key = crypto.scryptSync(secret, salt, 32);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);

  const actualSha = crypto.createHash('sha256').update(plaintext).digest('hex');
  if (actualSha !== envelope.plaintextSha256) {
    throw new Error('Backup checksum verification failed: archive may be corrupted.');
  }

  const payload = JSON.parse(plaintext.toString('utf8')) as BackupPayload;
  if (!payload || payload.schemaVersion !== 1 || !payload.tables) {
    throw new Error('Backup payload structure is invalid.');
  }

  const requiredTables = [
    'business_settings',
    'categories',
    'products',
    'bills',
    'bill_items',
    'stock_receipts',
    'stock_receipt_items',
    'stock_movements',
  ] as const;

  for (const t of requiredTables) {
    if (!Array.isArray(payload.tables[t])) {
      throw new Error(`Backup archive missing required table: ${t}`);
    }
  }

  return { payload, checksumSha256: actualSha };
}

export async function restoreBackupPayload(
  db: D1Database,
  payload: BackupPayload
): Promise<{ restoredCounts: Record<string, number> }> {
  const stmts: D1PreparedStatement[] = [
    db.prepare('DELETE FROM void_records'),
    db.prepare('DELETE FROM stock_movements'),
    db.prepare('DELETE FROM stock_receipt_items'),
    db.prepare('DELETE FROM stock_receipts'),
    db.prepare('DELETE FROM bill_items'),
    db.prepare('DELETE FROM bills'),
    db.prepare('DELETE FROM products'),
    db.prepare('DELETE FROM categories'),
    db.prepare('DELETE FROM synchronization_records'),
  ];

  const queueInserts = (table: string, rows: Record<string, unknown>[]) => {
    if (!rows?.length) return 0;
    const cols = Object.keys(rows[0]);
    const placeholders = cols.map(() => '?').join(', ');
    const sql = `INSERT OR REPLACE INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`;
    for (const row of rows) {
      stmts.push(db.prepare(sql).bind(...cols.map((c) => row[c] ?? null)));
    }
    return rows.length;
  };

  const counts: Record<string, number> = {};
  counts.business_settings = queueInserts(
    'business_settings',
    (payload.tables.business_settings || []) as Record<string, unknown>[]
  );
  counts.categories = queueInserts('categories', (payload.tables.categories || []) as Record<string, unknown>[]);
  counts.products = queueInserts('products', (payload.tables.products || []) as Record<string, unknown>[]);
  counts.bills = queueInserts('bills', (payload.tables.bills || []) as Record<string, unknown>[]);
  counts.bill_items = queueInserts('bill_items', (payload.tables.bill_items || []) as Record<string, unknown>[]);
  counts.stock_receipts = queueInserts(
    'stock_receipts',
    (payload.tables.stock_receipts || []) as Record<string, unknown>[]
  );
  counts.stock_receipt_items = queueInserts(
    'stock_receipt_items',
    (payload.tables.stock_receipt_items || []) as Record<string, unknown>[]
  );
  counts.stock_movements = queueInserts(
    'stock_movements',
    (payload.tables.stock_movements || []) as Record<string, unknown>[]
  );
  counts.void_records = queueInserts('void_records', (payload.tables.void_records || []) as Record<string, unknown>[]);
  counts.synchronization_records = queueInserts(
    'synchronization_records',
    (payload.tables.synchronization_records || []) as Record<string, unknown>[]
  );

  // Only touch the Chachoo ledger when the backup carries one (older backups do not).
  if (payload.tables.chachoo_ledger?.length) {
    stmts.push(db.prepare('DELETE FROM chachoo_ledger'));
    counts.chachoo_ledger = queueInserts('chachoo_ledger', payload.tables.chachoo_ledger as Record<string, unknown>[]);
  }

  stmts.push(
    db
      .prepare(
        `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at)
         VALUES (?, 'owner', 'BACKUP_RESTORED', 'system', 'restore', ?, '', ?)`
      )
      .bind(crypto.randomUUID(), JSON.stringify(counts), new Date().toISOString())
  );

  await db.batch(stmts);
  return { restoredCounts: counts };
}

async function insertBackupRecord(db: D1Database, record: BackupRecord): Promise<void> {
  await db
    .prepare(
      `INSERT INTO backup_records (
        id, backup_key, provider, size_bytes, checksum_sha256, encrypted, status, verified_at, error_message, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      record.id,
      record.backup_key,
      record.provider,
      record.size_bytes,
      record.checksum_sha256,
      record.encrypted,
      record.status,
      record.verified_at,
      record.error_message,
      record.created_at
    )
    .run();
}

export async function runEncryptedBackup(
  db: D1Database,
  env: Env,
  options: { target: 'auto' | 'b2' | 'local' } = { target: 'auto' }
): Promise<{ record: BackupRecord }> {
  const b2 = getB2Config(env);
  const payload = await buildBackupPayload(db);
  const { envelopeJson, checksumSha256 } = encryptBackupPayload(payload, env);
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `jamal-frozen-food-${timestamp}.jffbackup`;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  // Verify decryption round-trip before upload
  decryptAndVerifyBackup(envelopeJson.toString('utf8'), env);

  if (!b2.configured) {
    const errMsg = 'Backblaze B2 credentials are not configured in Worker secrets.';
    const record: BackupRecord = {
      id,
      backup_key: fileName,
      provider: options.target === 'local' ? 'local_archive' : 'backblaze_b2',
      size_bytes: envelopeJson.length,
      checksum_sha256: checksumSha256,
      encrypted: 1,
      status: 'failed',
      verified_at: null,
      error_message: errMsg,
      created_at: now,
    };
    await insertBackupRecord(db, record);
    throw new Error(errMsg);
  }

  const isDownloadArchive = options.target === 'local';
  const b2Path = isDownloadArchive ? `archives/${fileName}` : fileName;

  try {
    const auth = await authorizeB2(b2.keyId, b2.appKey);
    await uploadToB2(auth, b2.bucketId, b2Path, new Uint8Array(envelopeJson), 'application/octet-stream');

    const readBack = await downloadFromB2(auth, b2.bucketName, b2Path);
    if (!readBack) {
      throw new Error('B2 read-back verification failed: uploaded archive missing.');
    }
    decryptAndVerifyBackup(Buffer.from(readBack.bytes).toString('utf8'), env);

    if (!isDownloadArchive) {
      await pruneOldB2Backups(auth, b2.bucketId, b2.retentionDays);
    }

    const record: BackupRecord = {
      id,
      backup_key: fileName,
      provider: isDownloadArchive ? 'local_archive' : 'backblaze_b2',
      size_bytes: envelopeJson.length,
      checksum_sha256: checksumSha256,
      encrypted: 1,
      status: 'verified',
      verified_at: new Date().toISOString(),
      error_message: '',
      created_at: now,
    };
    await insertBackupRecord(db, record);
    return { record };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Backblaze B2 upload error';
    const record: BackupRecord = {
      id,
      backup_key: fileName,
      provider: isDownloadArchive ? 'local_archive' : 'backblaze_b2',
      size_bytes: envelopeJson.length,
      checksum_sha256: checksumSha256,
      encrypted: 1,
      status: 'failed',
      verified_at: null,
      error_message: msg,
      created_at: now,
    };
    await insertBackupRecord(db, record);
    throw err;
  }
}

export async function listBackupRecords(db: D1Database): Promise<BackupRecord[]> {
  const res = await db.prepare('SELECT * FROM backup_records ORDER BY created_at DESC LIMIT 50').all<BackupRecord>();
  return res.results || [];
}

export async function fetchBackupArchiveBytes(env: Env, backupKey: string): Promise<Uint8Array | null> {
  if (!backupKey || backupKey.includes('/') || backupKey.includes('\\') || !backupKey.endsWith('.jffbackup')) {
    return null;
  }
  const b2 = getB2Config(env);
  if (!b2.configured) return null;
  const auth = await authorizeB2(b2.keyId, b2.appKey);
  const archive =
    (await downloadFromB2(auth, b2.bucketName, `archives/${backupKey}`)) ||
    (await downloadFromB2(auth, b2.bucketName, backupKey));
  return archive?.bytes ?? null;
}
