import crypto from 'node:crypto';
import type { Env } from './types.ts';

export interface B2Config {
  keyId: string;
  appKey: string;
  bucketId: string;
  bucketName: string;
  retentionDays: number;
  configured: boolean;
}

export interface B2AuthSession {
  apiUrl: string;
  downloadUrl: string;
  authorizationToken: string;
}

export function getB2Config(env: Env): B2Config {
  const keyId = env.B2_KEY_ID?.trim() || '';
  const appKey = env.B2_APPLICATION_KEY?.trim() || '';
  const bucketId = env.B2_BUCKET_ID?.trim() || '';
  const bucketName = env.B2_BUCKET_NAME?.trim() || '';
  const retentionDays = Math.max(1, Number(env.B2_RETENTION_DAYS || 30));
  return {
    keyId,
    appKey,
    bucketId,
    bucketName,
    retentionDays,
    configured: Boolean(keyId && appKey && bucketId && bucketName),
  };
}

export async function authorizeB2(keyId: string, appKey: string): Promise<B2AuthSession> {
  const authHeader = 'Basic ' + Buffer.from(`${keyId}:${appKey}`, 'utf8').toString('base64');
  const resp = await fetch('https://api.backblazeb2.com/b2api/v2/b2_authorize_account', {
    headers: { Authorization: authHeader },
  });
  if (!resp.ok) {
    throw new Error(`Backblaze B2 authorization failed (${resp.status})`);
  }
  return (await resp.json()) as B2AuthSession;
}

function encodeB2FileName(fileName: string): string {
  return fileName
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

export async function uploadToB2(
  auth: B2AuthSession,
  bucketId: string,
  fileName: string,
  bytes: Uint8Array,
  contentType = 'application/octet-stream'
): Promise<void> {
  const upUrlResp = await fetch(`${auth.apiUrl}/b2api/v2/b2_get_upload_url`, {
    method: 'POST',
    headers: {
      Authorization: auth.authorizationToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ bucketId }),
  });
  if (!upUrlResp.ok) {
    throw new Error(`b2_get_upload_url failed (${upUrlResp.status})`);
  }
  const upData = (await upUrlResp.json()) as { uploadUrl: string; authorizationToken: string };
  const fileSha1 = crypto.createHash('sha1').update(bytes).digest('hex');

  const uploadResp = await fetch(upData.uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: upData.authorizationToken,
      'X-Bz-File-Name': encodeB2FileName(fileName),
      'Content-Type': contentType,
      'Content-Length': String(bytes.byteLength),
      'X-Bz-Content-Sha1': fileSha1,
    },
    body: bytes,
  });
  if (!uploadResp.ok) {
    const errText = await uploadResp.text().catch(() => '');
    throw new Error(`b2_upload_file failed (${uploadResp.status}): ${errText.slice(0, 200)}`);
  }
}

export async function downloadFromB2(
  auth: B2AuthSession,
  bucketName: string,
  fileName: string
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const resp = await fetch(`${auth.downloadUrl}/file/${bucketName}/${encodeB2FileName(fileName)}`, {
    headers: { Authorization: auth.authorizationToken },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new Error(`B2 download failed (${resp.status})`);
  }
  const bytes = new Uint8Array(await resp.arrayBuffer());
  const contentType = resp.headers.get('Content-Type') || 'application/octet-stream';
  return { bytes, contentType };
}

export async function pruneOldB2Backups(
  auth: B2AuthSession,
  bucketId: string,
  retentionDays: number
): Promise<void> {
  try {
    const listResp = await fetch(`${auth.apiUrl}/b2api/v2/b2_list_file_names`, {
      method: 'POST',
      headers: {
        Authorization: auth.authorizationToken,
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
        await fetch(`${auth.apiUrl}/b2api/v2/b2_delete_file_version`, {
          method: 'POST',
          headers: { Authorization: auth.authorizationToken, 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileId: f.fileId, fileName: f.fileName }),
        });
      }
    }
  } catch {
    // Non-fatal retention cleanup error
  }
}
