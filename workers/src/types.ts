import type { D1Database, Fetcher, R2Bucket } from '@cloudflare/workers-types';

export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  R2_BUCKET?: R2Bucket;
  APP_NAME?: string;
  OWNER_PASSWORD?: string;
  SESSION_SECRET?: string;
  BACKUP_ENCRYPTION_KEY?: string;
  B2_KEY_ID?: string;
  B2_APPLICATION_KEY?: string;
  B2_BUCKET_ID?: string;
  B2_BUCKET_NAME?: string;
  B2_RETENTION_DAYS?: string;
}

export interface AuthContext {
  userId: string;
  sessionId: string;
  username: string;
}

export function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      ...extraHeaders,
    },
  });
}

export function roundQty(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export async function writeAudit(
  db: D1Database,
  actor: string,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown>,
  ipAddress = ''
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      actor,
      action,
      entityType,
      entityId,
      JSON.stringify(details),
      ipAddress,
      new Date().toISOString()
    )
    .run();
}
