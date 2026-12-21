import { describe, expect, it } from 'vitest';
import {
  b64urlDecode,
  b64urlEncode,
  createVapidJwt,
  encryptPayload,
  generateVapidKeys,
  sendWebPush,
} from '../src/shared/webpush.ts';

/** The worked example from RFC 8291 appendix A. If this passes, the encryption matches every browser. */
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

async function ecdhPair(priv: string, pub: string): Promise<CryptoKeyPair> {
  const raw = b64urlDecode(pub);
  const jwk = { kty: 'EC', crv: 'P-256', d: priv, x: b64urlEncode(raw.slice(1, 33)), y: b64urlEncode(raw.slice(33, 65)) };
  return {
    privateKey: await crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']),
    publicKey: await crypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y },
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      []
    ),
  };
}

describe('web push encryption', () => {
  it('matches the RFC 8291 test vector byte for byte', async () => {
    const body = await encryptPayload(
      new TextEncoder().encode(RFC.plaintext),
      { p256dh: RFC.uaPublic, auth: RFC.auth },
      { ephemeral: await ecdhPair(RFC.asPrivate, RFC.asPublic), salt: b64urlDecode(RFC.salt) }
    );
    expect(b64urlEncode(body)).toBe(RFC.body);
  });

  it('produces a message the subscriber can decrypt', async () => {
    const ua = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ])) as CryptoKeyPair;
    const uaPub = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const message = JSON.stringify({ title: 'Sale · PKR 1,850', body: 'Menu Seekh Kabab (Big Jar)' });

    const out = await encryptPayload(new TextEncoder().encode(message), {
      p256dh: b64urlEncode(uaPub),
      auth: b64urlEncode(auth),
    });

    // Independent decrypt following RFC 8291 section 3.4.
    const salt = out.slice(0, 16);
    expect(new DataView(out.buffer, out.byteOffset).getUint32(16, false)).toBe(4096);
    const idLen = out[20];
    const asPub = out.slice(21, 21 + idLen);
    const cipher = out.slice(21 + idLen);
    const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.privateKey, 256));
    const info = new Uint8Array([...new TextEncoder().encode('WebPush: info\0'), ...uaPub, ...asPub]);
    const hk = async (s: Uint8Array<ArrayBuffer>, k: Uint8Array<ArrayBuffer>, i: Uint8Array<ArrayBuffer>, n: number) =>
      new Uint8Array(
        await crypto.subtle.deriveBits(
          { name: 'HKDF', hash: 'SHA-256', salt: s, info: i },
          await crypto.subtle.importKey('raw', k, 'HKDF', false, ['deriveBits']),
          n * 8
        )
      );
    const ikm = await hk(auth, secret, info, 32);
    const cek = await hk(salt, ikm, new TextEncoder().encode('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await hk(salt, ikm, new TextEncoder().encode('Content-Encoding: nonce\0'), 12);
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: nonce },
        await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']),
        cipher
      )
    );
    expect(plain[plain.length - 1]).toBe(2);
    expect(new TextDecoder().decode(plain.slice(0, -1))).toBe(message);
  });
});

describe('VAPID', () => {
  it('signs a JWT that verifies with the published public key', async () => {
    const keys = await generateVapidKeys();
    expect(b64urlDecode(keys.publicKey)).toHaveLength(65);
    const jwt = await createVapidJwt('https://fcm.googleapis.com', 'mailto:owner@example.com', keys.privateJwk, 3600, 1_800_000_000);
    const [h, c, s] = jwt.split('.');
    expect(JSON.parse(new TextDecoder().decode(b64urlDecode(h)))).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(new TextDecoder().decode(b64urlDecode(c)))).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: 1_800_003_600,
      sub: 'mailto:owner@example.com',
    });
    const pub = await crypto.subtle.importKey('raw', b64urlDecode(keys.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, b64urlDecode(s), new TextEncoder().encode(`${h}.${c}`));
    expect(ok).toBe(true);
  });

  it('sends an authorised request and reports expired subscriptions as gone', async () => {
    const keys = await generateVapidKeys();
    const ua = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    const sub = {
      endpoint: 'https://push.example.net/send/abc',
      p256dh: b64urlEncode(new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey))),
      auth: b64urlEncode(crypto.getRandomValues(new Uint8Array(16))),
    };
    let seen: { url: string; headers: Record<string, string> } | null = null;
    const fake = (status: number) =>
      (async (url: string, init: RequestInit) => {
        seen = { url, headers: init.headers as Record<string, string> };
        return new Response(null, { status });
      }) as unknown as typeof fetch;

    const ok = await sendWebPush(sub, { title: 'x' }, { ...keys, subject: 'mailto:a@b.co' }, { topic: 'sale-1', urgency: 'high' }, fake(201));
    expect(ok).toMatchObject({ ok: true, status: 201, gone: false });
    expect(seen!.url).toBe(sub.endpoint);
    expect(seen!.headers.Authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/);
    expect(seen!.headers['Content-Encoding']).toBe('aes128gcm');
    expect(seen!.headers.Urgency).toBe('high');

    const gone = await sendWebPush(sub, { title: 'x' }, { ...keys, subject: 'mailto:a@b.co' }, {}, fake(410));
    expect(gone).toMatchObject({ ok: false, status: 410, gone: true });
  });
});
