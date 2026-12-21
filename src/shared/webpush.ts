/**
 * Web Push (RFC 8030) with VAPID (RFC 8292) and aes128gcm payload encryption (RFC 8291),
 * written against WebCrypto only so it runs unchanged in Cloudflare Workers, Node 20+ and browsers.
 */

export interface PushSubscriptionKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface VapidKeys {
  /** Uncompressed P-256 public key (65 bytes), base64url. This is what the browser subscribes with. */
  publicKey: string;
  /** Private key as a JWK string, kept server side only. */
  privateJwk: string;
}

export interface PushOptions {
  /** Seconds the push service may hold the message while the phone is offline. */
  ttl?: number;
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
  /** Messages with the same topic replace each other while undelivered. */
  topic?: string;
}

const enc = new TextEncoder();

type Bytes = Uint8Array<ArrayBuffer>;

export function b64urlEncode(bytes: Bytes): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function b64urlDecode(input: string): Bytes {
  const pad = '='.repeat((4 - (input.length % 4)) % 4);
  const bin = atob(input.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export async function generateVapidKeys(): Promise<VapidKeys> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKey: b64urlEncode(raw), privateJwk: JSON.stringify(jwk) };
}

/** Signed VAPID JWT proving to the push service that this server owns the subscription. */
export async function createVapidJwt(
  audience: string,
  subject: string,
  privateJwk: string,
  expiresInSec = 12 * 60 * 60,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<string> {
  const header = b64urlEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64urlEncode(
    enc.encode(JSON.stringify({ aud: audience, exp: nowSec + expiresInSec, sub: subject }))
  );
  const key = await crypto.subtle.importKey(
    'jwk',
    JSON.parse(privateJwk) as JsonWebKey,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`))
  );
  return `${header}.${claims}.${b64urlEncode(sig)}`;
}

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/**
 * Encrypts a payload for one subscription (RFC 8291). `ephemeral` and `salt` are only injected by tests
 * that replay the RFC's published vector; in production both are fresh random values.
 */
export async function encryptPayload(
  plaintext: Bytes,
  sub: { p256dh: string; auth: string },
  inject?: { ephemeral?: CryptoKeyPair; salt?: Bytes }
): Promise<Bytes> {
  const uaPublic = b64urlDecode(sub.p256dh);
  const authSecret = b64urlDecode(sub.auth);
  const salt = inject?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const ephemeral =
    inject?.ephemeral ??
    ((await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair);

  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, ephemeral.privateKey, 256)
  );

  const keyInfo = concat(enc.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdh, keyInfo, 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  // One record: the data followed by the 0x02 "last record" delimiter.
  const record = concat(plaintext, new Uint8Array([2]));
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, record));

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

export interface SendResult {
  ok: boolean;
  status: number;
  /** The push service says this subscription is gone for good (404 / 410): delete it. */
  gone: boolean;
  error?: string;
}

export async function sendWebPush(
  sub: PushSubscriptionKeys,
  payload: unknown,
  vapid: VapidKeys & { subject: string },
  opts: PushOptions = {},
  fetchImpl: typeof fetch = fetch
): Promise<SendResult> {
  try {
    const body = await encryptPayload(enc.encode(JSON.stringify(payload)), sub);
    const audience = new URL(sub.endpoint).origin;
    const jwt = await createVapidJwt(audience, vapid.subject, vapid.privateJwk);
    const headers: Record<string, string> = {
      Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(opts.ttl ?? 60 * 60 * 12),
      Urgency: opts.urgency ?? 'normal',
    };
    if (opts.topic) headers.Topic = opts.topic.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);

    const res = await fetchImpl(sub.endpoint, { method: 'POST', headers, body });
    const gone = res.status === 404 || res.status === 410;
    return { ok: res.status >= 200 && res.status < 300, status: res.status, gone };
  } catch (err) {
    return { ok: false, status: 0, gone: false, error: err instanceof Error ? err.message : 'Push failed' };
  }
}
