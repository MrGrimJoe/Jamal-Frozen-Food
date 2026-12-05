import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const ALLOWED_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

export function getR2Config() {
  const accountId = process.env.R2_ACCOUNT_ID?.trim() || '';
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() || '';
  const bucketName = process.env.R2_BUCKET_NAME?.trim() || '';
  const publicUrl = process.env.R2_PUBLIC_URL?.trim() || '';
  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    publicUrl,
    configured: Boolean(accountId && accessKeyId && secretAccessKey && bucketName),
  };
}

export async function saveProductImage(
  base64DataUrl: string,
  productId: string
): Promise<{ url: string; storage: 'r2' | 'local' }> {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(base64DataUrl);
  if (!match) {
    throw new Error('Image must be a valid JPEG, PNG, or WebP base64 payload.');
  }

  const mimeType = match[1];
  const ext = ALLOWED_MIME[mimeType];
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 2 * 1024 * 1024) {
    throw new Error('Product image exceeds the 2 MB limit.');
  }

  const safeId = productId.replace(/[^a-zA-Z0-9_-]/g, '');
  const objectKey = `products/${safeId}-${Date.now()}${ext}`;
  const r2 = getR2Config();

  if (r2.configured) {
    // AWS SigV4 PutObject to Cloudflare R2
    const host = `${r2.accountId}.r2.cloudflarestorage.com`;
    const endpoint = `https://${host}/${r2.bucketName}/${objectKey}`;
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = crypto.createHash('sha256').update(buffer).digest('hex');

    const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
    const canonicalRequest = [
      'PUT',
      `/${r2.bucketName}/${objectKey}`,
      '',
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
    ].join('\n');

    const hmac = (k: Buffer | string, d: string) => crypto.createHmac('sha256', k).update(d).digest();
    const kDate = hmac(`AWS4${r2.secretAccessKey}`, dateStamp);
    const kRegion = hmac(kDate, 'auto');
    const kService = hmac(kRegion, 's3');
    const kSigning = hmac(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

    const authorization = `AWS4-HMAC-SHA256 Credential=${r2.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const resp = await fetch(endpoint, {
      method: 'PUT',
      headers: {
        'Content-Type': mimeType,
        'x-amz-date': amzDate,
        'x-amz-content-sha256': payloadHash,
        Authorization: authorization,
      },
      body: new Uint8Array(buffer),
    });

    if (!resp.ok) {
      throw new Error(`Cloudflare R2 upload failed (${resp.status})`);
    }

    const publicUrl = r2.publicUrl
      ? `${r2.publicUrl.replace(/\/$/, '')}/${objectKey}`
      : endpoint;
    return { url: publicUrl, storage: 'r2' };
  }

  const uploadsDir = path.resolve('./data/uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const fileName = path.basename(objectKey);
  const resolved = path.resolve(uploadsDir, fileName);
  if (!resolved.startsWith(uploadsDir + path.sep)) {
    throw new Error('Invalid upload path.');
  }
  fs.writeFileSync(resolved, buffer);
  return { url: `/uploads/${fileName}`, storage: 'local' };
}
