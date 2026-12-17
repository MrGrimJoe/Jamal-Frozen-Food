import crypto from 'node:crypto';
import type { D1Database } from '@cloudflare/workers-types';
import { writeAudit, type AuthContext, type Env } from './types.ts';

let ephemeralSecret: string | null = null;
let defaultsEnsured = false;

export const SESSION_COOKIE = 'jff_session';

export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim();
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

export function sessionCookie(token: string, expiresAt: string, secure: boolean): string {
  const maxAge = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

export function clearedSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;
}

export function getSessionSecret(env: Env): string {
  const raw = env.SESSION_SECRET?.trim();
  if (raw && raw.length >= 16) return raw;
  if (!ephemeralSecret) {
    ephemeralSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralSecret;
}

export function getEffectiveEnvOwnerPassword(env: Env): string | null {
  const raw = env.OWNER_PASSWORD?.trim();
  if (!raw || raw.length < 8 || raw.startsWith('MY_') || raw === 'test') {
    return null;
  }
  return raw;
}

export async function ensureDefaults(db: D1Database): Promise<void> {
  if (defaultsEnsured) return;
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT OR IGNORE INTO business_settings (
        id, business_name, address, phone, receipt_footer, receipt_paper_size,
        currency, default_display_mode, default_low_stock_threshold, allow_oversell, updated_at
      ) VALUES (1, 'Jamal Frozen Food', '', '', 'Thank you for shopping at Jamal Frozen Food.', '80mm', 'PKR', 'grid', 5, 0, ?)`
    )
    .bind(now)
    .run();
  defaultsEnsured = true;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hexHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(token: string, env: Env): string {
  return crypto.createHmac('sha256', getSessionSecret(env)).update(token).digest('hex');
}

export async function checkLoginRateLimit(
  db: D1Database,
  ip: string
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const cutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const row = await db
    .prepare(
      `SELECT COUNT(*) as c, MIN(created_at) as oldest
       FROM audit_logs
       WHERE action = 'AUTH_FAILED' AND ip_address = ? AND created_at >= ?`
    )
    .bind(ip, cutoff)
    .first<{ c: number; oldest: string | null }>();
  if ((row?.c ?? 0) >= 12) {
    const oldestMs = row?.oldest ? Date.parse(row.oldest) : Date.now();
    const retryAfterSec = Math.max(1, Math.ceil((oldestMs + 15 * 60 * 1000 - Date.now()) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export async function getAuthStatus(
  db: D1Database,
  env: Env
): Promise<{ initialized: boolean; envPasswordActive: boolean }> {
  await ensureDefaults(db);
  const envPw = getEffectiveEnvOwnerPassword(env);
  const row = await db.prepare('SELECT COUNT(*) as c FROM users').first<{ c: number }>();
  return {
    initialized: Boolean(envPw) || (row?.c ?? 0) > 0,
    envPasswordActive: Boolean(envPw),
  };
}

export async function setupOwnerAccount(
  db: D1Database,
  env: Env,
  password: string,
  ipAddress: string
): Promise<{ userId: string }> {
  const envPw = getEffectiveEnvOwnerPassword(env);
  if (envPw) {
    throw new Error('Owner password is managed by server environment configuration.');
  }
  if (!password || password.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }

  const existing = await db.prepare('SELECT id FROM users LIMIT 1').first();
  if (existing) {
    throw new Error('Owner account is already initialized.');
  }

  const now = new Date().toISOString();
  const userId = 'owner-1';
  const passwordHash = hashPassword(password);

  await db.batch([
    db
      .prepare(
        'INSERT INTO users (id, username, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .bind(userId, 'owner', passwordHash, 'owner', now, now),
    db
      .prepare(
        'INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(crypto.randomUUID(), 'owner', 'OWNER_SETUP', 'users', userId, '{}', ipAddress, now),
  ]);

  return { userId };
}

export async function verifyOwnerCredentials(
  db: D1Database,
  env: Env,
  password: string
): Promise<{ userId: string; username: string } | null> {
  await ensureDefaults(db);
  const envPw = getEffectiveEnvOwnerPassword(env);
  if (envPw) {
    const a = Buffer.from(password, 'utf8');
    const b = Buffer.from(envPw, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const existing = await db
      .prepare('SELECT id, username FROM users LIMIT 1')
      .first<{ id: string; username: string }>();
    if (existing) return { userId: existing.id, username: existing.username };

    const now = new Date().toISOString();
    const userId = 'owner-1';
    await db
      .prepare(
        'INSERT INTO users (id, username, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .bind(userId, 'owner', hashPassword(envPw), 'owner', now, now)
      .run();
    return { userId, username: 'owner' };
  }

  const user = await db
    .prepare('SELECT id, username, password_hash FROM users LIMIT 1')
    .first<{ id: string; username: string; password_hash: string }>();
  if (!user) return null;
  if (!verifyPassword(password, user.password_hash)) return null;
  return { userId: user.id, username: user.username };
}

export async function createSession(
  db: D1Database,
  env: Env,
  userId: string,
  deviceLabel: string,
  userAgent: string,
  ipAddress: string
): Promise<{ token: string; sessionId: string; expiresAt: string }> {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(token, env);
  const sessionId = crypto.randomUUID();
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  await db
    .prepare(
      `INSERT INTO sessions (id, user_id, token_hash, device_label, user_agent, ip_address, created_at, expires_at, last_seen_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    )
    .bind(
      sessionId,
      userId,
      tokenHash,
      deviceLabel.slice(0, 80) || 'POS Browser',
      userAgent.slice(0, 240),
      ipAddress.slice(0, 64),
      now.toISOString(),
      expires.toISOString(),
      now.toISOString()
    )
    .run();

  return { token, sessionId, expiresAt: expires.toISOString() };
}

export async function requireAuth(request: Request, env: Env): Promise<AuthContext | null> {
  const header = request.headers.get('Authorization');
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  if (!token) return null;

  const tokenHash = hashToken(token, env);
  const nowIso = new Date().toISOString();

  const session = await env.DB.prepare(
    `SELECT s.id as session_id, s.user_id, s.expires_at, s.revoked_at, u.username
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`
  )
    .bind(tokenHash)
    .first<{
      session_id: string;
      user_id: string;
      expires_at: string;
      revoked_at: string | null;
      username: string;
    }>();

  if (!session || session.revoked_at || session.expires_at <= nowIso) {
    return null;
  }

  await env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?')
    .bind(nowIso, session.session_id)
    .run();

  return {
    userId: session.user_id,
    sessionId: session.session_id,
    username: session.username,
  };
}

export async function changeOwnerPassword(
  db: D1Database,
  env: Env,
  userId: string,
  currentPassword: string,
  newPassword: string,
  currentSessionId: string,
  ipAddress: string
): Promise<void> {
  if (getEffectiveEnvOwnerPassword(env)) {
    throw new Error('Password is controlled by the OWNER_PASSWORD environment variable.');
  }
  if (!newPassword || newPassword.length < 8) {
    throw new Error('New password must be at least 8 characters.');
  }

  const user = await db
    .prepare('SELECT password_hash FROM users WHERE id = ?')
    .bind(userId)
    .first<{ password_hash: string }>();
  if (!user || !verifyPassword(currentPassword, user.password_hash)) {
    throw new Error('Current password is incorrect.');
  }

  const now = new Date().toISOString();
  const newHash = hashPassword(newPassword);

  await db.batch([
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(newHash, now, userId),
    db
      .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL')
      .bind(now, userId, currentSessionId),
    db
      .prepare(
        'INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(crypto.randomUUID(), 'owner', 'PASSWORD_CHANGED', 'users', userId, '{}', ipAddress, now),
  ]);
}

export async function recordAuthFailure(db: D1Database, ipAddress: string, route: string): Promise<void> {
  await writeAudit(db, 'anonymous', 'AUTH_FAILED', 'auth', route, {}, ipAddress);
}

/**
 * Exchanges a still-valid session token cookie for a fresh session on the same device and revokes
 * the old one, keeping reloads signed in without storing tokens in JS-accessible storage.
 */
export async function resumeSession(
  db: D1Database,
  env: Env,
  token: string,
  userAgent: string,
  ipAddress: string
): Promise<{ token: string; expiresAt: string; username: string } | null> {
  const nowIso = new Date().toISOString();
  const row = await db
    .prepare(
      `SELECT s.id, s.user_id, s.device_label, s.expires_at, s.revoked_at, u.username
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .bind(hashToken(token, env))
    .first<{
      id: string;
      user_id: string;
      device_label: string;
      expires_at: string;
      revoked_at: string | null;
      username: string;
    }>();

  if (!row || row.revoked_at || row.expires_at <= nowIso) return null;

  const nextToken = crypto.randomBytes(32).toString('base64url');
  const nextTokenHash = hashToken(nextToken, env);
  const nextSessionId = crypto.randomUUID();
  const now = new Date();
  const expiresIso = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const createdIso = now.toISOString();

  await db.batch([
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').bind(nowIso, row.id),
    db
      .prepare(
        `INSERT INTO sessions (id, user_id, token_hash, device_label, user_agent, ip_address, created_at, expires_at, last_seen_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .bind(
        nextSessionId,
        row.user_id,
        nextTokenHash,
        (row.device_label || 'POS Browser').slice(0, 80),
        userAgent.slice(0, 240),
        ipAddress.slice(0, 64),
        createdIso,
        expiresIso,
        createdIso
      ),
  ]);

  return { token: nextToken, expiresAt: expiresIso, username: row.username };
}
