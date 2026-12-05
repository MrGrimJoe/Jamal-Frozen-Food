import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import type { BackupRecord } from '../../shared/types.ts';
import { getSessionSecret } from '../auth.ts';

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
  };
}

export function getB2Config() {
  const keyId = process.env.B2_KEY_ID?.trim() || '';
  const appKey = process.env.B2_APPLICATION_KEY?.trim() || '';
  const bucketId = process.env.B2_BUCKET_ID?.trim() || '';
  const bucketName = process.env.B2_BUCKET_NAME?.trim() || '';
  const retentionDays = Math.max(1, Number(process.env.B2_RETENTION_DAYS || 30));
  const configured = Boolean(keyId && appKey && bucketId && bucketName);
  return { keyId, appKey, bucketId, bucketName, retentionDays, configured };
}

function getBackupEncryptionSecret(): string {
  const key = process.env.BACKUP_ENCRYPTION_KEY?.trim();
  return key && key.length >= 16 ? key : getSessionSecret();
}

export function buildBackupPayload(db: Database.Database): BackupPayload {
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    tables: {
      business_settings: db.prepare('SELECT * FROM business_settings').all(),
      categories: db.prepare('SELECT * FROM categories').all(),
      products: db.prepare('SELECT * FROM products').all(),
      bills: db.prepare('SELECT * FROM bills').all(),
      bill_items: db.prepare('SELECT * FROM bill_items').all(),
      stock_receipts: db.prepare('SELECT * FROM stock_receipts').all(),
      stock_receipt_items: db.prepare('SELECT * FROM stock_receipt_items').all(),
      stock_movements: db.prepare('SELECT * FROM stock_movements').all(),
      void_records: db.prepare('SELECT * FROM void_records').all(),
      synchronization_records: db.prepare('SELECT * FROM synchronization_records').all(),
      audit_logs: db.prepare('SELECT * FROM audit_logs').all(),
    },
  };
}

export function encryptBackupPayload(payload: BackupPayload, secretOverride?: string): {
  envelopeJson: Buffer;
  checksumSha256: string;
} {
  const secret = secretOverride || getBackupEncryptionSecret();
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
  archiveBuffer: Buffer,
  secretOverride?: string
): { payload: BackupPayload; checksumSha256: string } {
  const envelope = JSON.parse(archiveBuffer.toString('utf8')) as EncryptedBackupEnvelope;
  if (envelope.format !== 'jff-backup-v1' || envelope.algorithm !== 'aes-256-gcm') {
    throw new Error('Invalid backup archive format.');
  }

  const secret = secretOverride || getBackupEncryptionSecret();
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

export function restoreBackupPayload(
  db: Database.Database,
  payload: BackupPayload
): { restoredCounts: Record<string, number> } {
  const tx = db.transaction(() => {
    // Clear business tables in reverse dependency order (keep users/sessions intact)
    db.prepare('DELETE FROM void_records').run();
    db.prepare('DELETE FROM stock_movements').run();
    db.prepare('DELETE FROM stock_receipt_items').run();
    db.prepare('DELETE FROM stock_receipts').run();
    db.prepare('DELETE FROM bill_items').run();
    db.prepare('DELETE FROM bills').run();
    db.prepare('DELETE FROM products').run();
    db.prepare('DELETE FROM categories').run();
    db.prepare('DELETE FROM synchronization_records').run();

    const insertMany = (table: string, rows: Record<string, unknown>[]) => {
      if (!rows.length) return 0;
      const cols = Object.keys(rows[0]);
      const placeholders = cols.map(() => '?').join(', ');
      const stmt = db.prepare(`INSERT OR REPLACE INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`);
      for (const row of rows) {
        stmt.run(...cols.map((c) => row[c]));
      }
      return rows.length;
    };

    const counts: Record<string, number> = {};
    counts.business_settings = insertMany(
      'business_settings',
      payload.tables.business_settings as Record<string, unknown>[]
    );
    counts.categories = insertMany('categories', payload.tables.categories as Record<string, unknown>[]);
    counts.products = insertMany('products', payload.tables.products as Record<string, unknown>[]);
    counts.bills = insertMany('bills', payload.tables.bills as Record<string, unknown>[]);
    counts.bill_items = insertMany('bill_items', payload.tables.bill_items as Record<string, unknown>[]);
    counts.stock_receipts = insertMany('stock_receipts', payload.tables.stock_receipts as Record<string, unknown>[]);
    counts.stock_receipt_items = insertMany(
      'stock_receipt_items',
      payload.tables.stock_receipt_items as Record<string, unknown>[]
    );
    counts.stock_movements = insertMany('stock_movements', payload.tables.stock_movements as Record<string, unknown>[]);
    counts.void_records = insertMany('void_records', payload.tables.void_records as Record<string, unknown>[]);
    counts.synchronization_records = insertMany(
      'synchronization_records',
      payload.tables.synchronization_records as Record<string, unknown>[]
    );

    db.prepare(
      `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at)
       VALUES (?, 'owner', 'BACKUP_RESTORED', 'system', 'restore', ?, '', ?)`
    ).run(crypto.randomUUID(), JSON.stringify(counts), new Date().toISOString());

    return { restoredCounts: counts };
  });

  return tx();
}

async function authorizeB2(keyId: string, appKey: string) {
  const authHeader = 'Basic ' + Buffer.from(`${keyId}:${appKey}`, 'utf8').toString('base64');
  const resp = await fetch('https://api.backblazeb2.com/b2api/v2/b2_authorize_account', {
    headers: { Authorization: authHeader },
  });
  if (!resp.ok) {
    throw new Error(`Backblaze B2 authorization failed (${resp.status})`);
  }
  return (await resp.json()) as {
    apiUrl: string;
    downloadUrl: string;
    authorizationToken: string;
  };
}

export async function runEncryptedBackup(
  db: Database.Database,
  options: { target: 'auto' | 'b2' | 'local'; secretOverride?: string } = { target: 'auto' }
): Promise<{ record: BackupRecord; localFilePath?: string }> {
  const b2 = getB2Config();
  const payload = buildBackupPayload(db);
  const { envelopeJson, checksumSha256 } = encryptBackupPayload(payload, options.secretOverride);
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `jamal-frozen-food-${timestamp}.jffbackup`;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  // Always verify decryption round-trip before declaring success
  decryptAndVerifyBackup(envelopeJson, options.secretOverride);

  const shouldUploadB2 = options.target === 'b2' || (options.target === 'auto' && b2.configured);

  if (shouldUploadB2) {
    if (!b2.configured) {
      const errMsg = 'Backblaze B2 credentials are not configured in server environment variables.';
      const record: BackupRecord = {
        id,
        backup_key: fileName,
        provider: 'backblaze_b2',
        size_bytes: envelopeJson.length,
        checksum_sha256: checksumSha256,
        encrypted: 1,
        status: 'failed',
        verified_at: null,
        error_message: errMsg,
        created_at: now,
      };
      insertBackupRecord(db, record);
      throw new Error(errMsg);
    }

    try {
      const auth = await authorizeB2(b2.keyId, b2.appKey);
      const upUrlResp = await fetch(`${auth.apiUrl}/b2api/v2/b2_get_upload_url`, {
        method: 'POST',
        headers: {
          Authorization: auth.authorizationToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ bucketId: b2.bucketId }),
      });
      if (!upUrlResp.ok) {
        throw new Error(`b2_get_upload_url failed (${upUrlResp.status})`);
      }
      const upData = (await upUrlResp.json()) as { uploadUrl: string; authorizationToken: string };
      const fileSha1 = crypto.createHash('sha1').update(envelopeJson).digest('hex');

      const uploadResp = await fetch(upData.uploadUrl, {
        method: 'POST',
        headers: {
          Authorization: upData.authorizationToken,
          'X-Bz-File-Name': encodeURIComponent(fileName),
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(envelopeJson.length),
          'X-Bz-Content-Sha1': fileSha1,
        },
        body: new Uint8Array(envelopeJson),
      });
      if (!uploadResp.ok) {
        throw new Error(`b2_upload_file failed (${uploadResp.status})`);
      }

      // Download back from B2 to validate recoverability (never treat upload alone as proof)
      const verifyResp = await fetch(`${auth.downloadUrl}/file/${b2.bucketName}/${fileName}`, {
        headers: { Authorization: auth.authorizationToken },
      });
      if (!verifyResp.ok) {
        throw new Error(`B2 read-back verification failed (${verifyResp.status})`);
      }
      const downloadedBuf = Buffer.from(await verifyResp.arrayBuffer());
      decryptAndVerifyBackup(downloadedBuf, options.secretOverride);

      // Apply retention policy: prune older B2 backups beyond retentionDays
      await pruneOldB2Backups(auth.apiUrl, auth.authorizationToken, b2.bucketId, b2.retentionDays);

      const record: BackupRecord = {
        id,
        backup_key: fileName,
        provider: 'backblaze_b2',
        size_bytes: envelopeJson.length,
        checksum_sha256: checksumSha256,
        encrypted: 1,
        status: 'verified',
        verified_at: new Date().toISOString(),
        error_message: '',
        created_at: now,
      };
      insertBackupRecord(db, record);
      return { record };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Backblaze B2 upload error';
      const record: BackupRecord = {
        id,
        backup_key: fileName,
        provider: 'backblaze_b2',
        size_bytes: envelopeJson.length,
        checksum_sha256: checksumSha256,
        encrypted: 1,
        status: 'failed',
        verified_at: null,
        error_message: msg,
        created_at: now,
      };
      insertBackupRecord(db, record);
      throw err;
    }
  }

  // Local encrypted archive backup (when B2 is not configured or local export requested)
  const backupsDir = path.resolve('./data/backups');
  fs.mkdirSync(backupsDir, { recursive: true });
  const localPath = path.join(backupsDir, fileName);
  fs.writeFileSync(localPath, envelopeJson);

  // Verify written file can be read and decrypted cleanly
  const readBack = fs.readFileSync(localPath);
  decryptAndVerifyBackup(readBack, options.secretOverride);

  const record: BackupRecord = {
    id,
    backup_key: fileName,
    provider: 'local_archive',
    size_bytes: envelopeJson.length,
    checksum_sha256: checksumSha256,
    encrypted: 1,
    status: 'verified',
    verified_at: new Date().toISOString(),
    error_message: '',
    created_at: now,
  };
  insertBackupRecord(db, record);
  return { record, localFilePath: localPath };
}

async function pruneOldB2Backups(
  apiUrl: string,
  authToken: string,
  bucketId: string,
  retentionDays: number
): Promise<void> {
  try {
    const listResp = await fetch(`${apiUrl}/b2api/v2/b2_list_file_names`, {
      method: 'POST',
      headers: {
        Authorization: authToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bucketId, prefix: 'jamal-frozen-food-', maxFileCount: 100 }),
    });
    if (!listResp.ok) return;
    const listData = (await listResp.json()) as {
      files: Array<{ fileId: string; fileName: string; uploadTimestamp: number }>;
    };
    const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
    for (const f of listData.files || []) {
      if (f.uploadTimestamp < cutoff) {
        await fetch(`${apiUrl}/b2api/v2/b2_delete_file_version`, {
          method: 'POST',
          headers: { Authorization: authToken, 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileId: f.fileId, fileName: f.fileName }),
        });
      }
    }
  } catch {
    // Non-fatal retention cleanup error
  }
}

function insertBackupRecord(db: Database.Database, record: BackupRecord): void {
  db.prepare(
    `INSERT INTO backup_records (
      id, backup_key, provider, size_bytes, checksum_sha256, encrypted, status, verified_at, error_message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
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
  );
}

export function listBackupRecords(db: Database.Database): BackupRecord[] {
  return db.prepare('SELECT * FROM backup_records ORDER BY created_at DESC LIMIT 50').all() as BackupRecord[];
}

export function getLocalBackupFilePath(backupKey: string): string | null {
  const safeName = path.basename(backupKey);
  if (safeName !== backupKey || !safeName.endsWith('.jffbackup')) return null;
  const baseDir = path.resolve('./data/backups');
  const resolved = path.resolve(baseDir, safeName);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  if (!fs.existsSync(resolved)) return null;
  return resolved;
}

export function startDailyBackupScheduler(db: Database.Database): NodeJS.Timeout {
  const checkAndRun = async () => {
    try {
      const latest = db
        .prepare("SELECT created_at FROM backup_records WHERE status IN ('success', 'verified') ORDER BY created_at DESC LIMIT 1")
        .get() as { created_at: string } | undefined;
      const ageMs = latest ? Date.now() - Date.parse(latest.created_at) : Infinity;
      if (ageMs >= 24 * 60 * 60 * 1000) {
        await runEncryptedBackup(db, { target: 'auto' });
      }
    } catch {
      // Logged in backup_records
    }
  };
  return setInterval(checkAndRun, 60 * 60 * 1000);
}
