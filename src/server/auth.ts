import crypto from 'crypto';
import type Database from 'better-sqlite3';
import type { NextFunction, Request, Response } from 'express';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

export function getSessionSecret(): string {
  return process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : EPHEMERAL_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, hexHash] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hexHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(token: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(token).digest('hex');
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export class AuthRateLimiter {
  private buckets = new Map<string, RateBucket>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;

  constructor(maxAttempts = 10, windowMs = 15 * 60 * 1000) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
  }

  check(key: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const bucket = this.buckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return { allowed: true, retryAfterSec: 0 };
    }
    if (bucket.count >= this.maxAttempts) {
      return {
        allowed: false,
        retryAfterSec: Math.ceil((bucket.resetAt - now) / 1000),
      };
    }
    bucket.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }
}

export interface AuthenticatedRequest extends Request {
  auth?: {
    userId: string;
    sessionId: string;
    username: string;
  };
}

function getEffectiveEnvOwnerPassword(): string | null {
  const raw = process.env.OWNER_PASSWORD?.trim();
  if (!raw || raw.length < 8 || raw.startsWith('MY_') || raw === 'test') {
    return null;
  }
  return raw;
}

export function getAuthStatus(db: Database.Database): {
  initialized: boolean;
  envPasswordActive: boolean;
} {
  const envPw = getEffectiveEnvOwnerPassword();
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  return {
    initialized: Boolean(envPw) || userCount > 0,
    envPasswordActive: Boolean(envPw),
  };
}

export function setupOwnerAccount(
  db: Database.Database,
  password: string,
  ipAddress: string
): { userId: string } {
  const envPw = getEffectiveEnvOwnerPassword();
  if (envPw) {
    throw new Error('Owner password is managed by server environment configuration.');
  }
  if (!password || password.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }

  const now = new Date().toISOString();
  const userId = 'owner-1';
  const passwordHash = hashPassword(password);

  const tx = db.transaction(() => {
    const existing = db.prepare('SELECT id FROM users LIMIT 1').get();
    if (existing) {
      throw new Error('Owner account is already initialized.');
    }
    db.prepare(
      'INSERT INTO users (id, username, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(userId, 'owner', passwordHash, 'owner', now, now);

    db.prepare(
      'INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), 'owner', 'OWNER_SETUP', 'users', userId, '{}', ipAddress, now);
  });

  tx();
  return { userId };
}

export function verifyOwnerCredentials(db: Database.Database, password: string): { userId: string; username: string } | null {
  const envPw = getEffectiveEnvOwnerPassword();
  if (envPw) {
    const a = Buffer.from(password, 'utf8');
    const b = Buffer.from(envPw, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    // Ensure a matching owner row exists for session FK integrity
    const existing = db.prepare('SELECT id, username FROM users LIMIT 1').get() as
      | { id: string; username: string }
      | undefined;
    if (existing) return { userId: existing.id, username: existing.username };

    const now = new Date().toISOString();
    const userId = 'owner-1';
    db.prepare(
      'INSERT INTO users (id, username, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(userId, 'owner', hashPassword(envPw), 'owner', now, now);
    return { userId, username: 'owner' };
  }

  const user = db.prepare('SELECT id, username, password_hash FROM users LIMIT 1').get() as
    | { id: string; username: string; password_hash: string }
    | undefined;
  if (!user) return null;
  if (!verifyPassword(password, user.password_hash)) return null;
  return { userId: user.id, username: user.username };
}

export function createSession(
  db: Database.Database,
  userId: string,
  deviceLabel: string,
  userAgent: string,
  ipAddress: string
): { token: string; sessionId: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(token);
  const sessionId = crypto.randomUUID();
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000); // 30 days

  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, device_label, user_agent, ip_address, created_at, expires_at, last_seen_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
  ).run(
    sessionId,
    userId,
    tokenHash,
    deviceLabel.slice(0, 80) || 'POS Browser',
    userAgent.slice(0, 240),
    ipAddress.slice(0, 64),
    now.toISOString(),
    expires.toISOString(),
    now.toISOString()
  );

  return { token, sessionId, expiresAt: expires.toISOString() };
}

export function requireAuth(db: Database.Database) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const tokenHash = hashToken(token);
    const nowIso = new Date().toISOString();

    const session = db
      .prepare(
        `SELECT s.id as session_id, s.user_id, s.expires_at, s.revoked_at, u.username
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`
      )
      .get(tokenHash) as
      | {
          session_id: string;
          user_id: string;
          expires_at: string;
          revoked_at: string | null;
          username: string;
        }
      | undefined;

    if (!session || session.revoked_at || session.expires_at <= nowIso) {
      res.status(401).json({ error: 'Session expired or revoked' });
      return;
    }

    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(nowIso, session.session_id);

    req.auth = {
      userId: session.user_id,
      sessionId: session.session_id,
      username: session.username,
    };
    next();
  };
}

export function changeOwnerPassword(
  db: Database.Database,
  userId: string,
  currentPassword: string,
  newPassword: string,
  currentSessionId: string,
  ipAddress: string
): void {
  const envPw = process.env.OWNER_PASSWORD?.trim();
  if (envPw) {
    throw new Error('Password is controlled by the OWNER_PASSWORD environment variable.');
  }
  if (!newPassword || newPassword.length < 8) {
    throw new Error('New password must be at least 8 characters.');
  }

  const user = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as
    | { password_hash: string }
    | undefined;
  if (!user || !verifyPassword(currentPassword, user.password_hash)) {
    throw new Error('Current password is incorrect.');
  }

  const now = new Date().toISOString();
  const newHash = hashPassword(newPassword);

  const tx = db.transaction(() => {
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(newHash, now, userId);
    // Revoke other active sessions for safety
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL').run(
      now,
      userId,
      currentSessionId
    );
    db.prepare(
      'INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), 'owner', 'PASSWORD_CHANGED', 'users', userId, '{}', ipAddress, now);
  });

  tx();
}

// ---------------------------------------------------------------------------
// Staying signed in across page reloads
//
// The browser keeps the session token only in memory, so a reload would sign the owner out. To avoid that
// without putting the token anywhere scripts can read it, the server also sets it in an HttpOnly cookie.
// API routes ignore that cookie (they accept the Authorization header only, so the cookie cannot be used
// to forge requests from another site). Only POST /api/auth/resume reads it: it swaps the cookie's session
// for a fresh one and hands the new token back to the page, which keeps it in memory again.
// ---------------------------------------------------------------------------

export const SESSION_COOKIE = 'jff_session';

export function readCookie(header: string | undefined, name: string): string | null {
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

/**
 * Exchanges a still-valid session token for a brand new session on the same device and revokes the old one,
 * so a stolen cookie stops working as soon as the real owner reloads. Returns null if the token is not valid.
 */
export function resumeSession(
  db: Database.Database,
  token: string,
  userAgent: string,
  ipAddress: string
): { token: string; expiresAt: string; username: string } | null {
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT s.id, s.user_id, s.device_label, s.expires_at, s.revoked_at, u.username
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(hashToken(token)) as
    | { id: string; user_id: string; device_label: string; expires_at: string; revoked_at: string | null; username: string }
    | undefined;
  if (!row || row.revoked_at || row.expires_at <= nowIso) return null;

  const rotate = db.transaction(() => {
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(nowIso, row.id);
    return createSession(db, row.user_id, row.device_label, userAgent, ipAddress);
  });
  const next = rotate();
  return { token: next.token, expiresAt: next.expiresAt, username: row.username };
}
