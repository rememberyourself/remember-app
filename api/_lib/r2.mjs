import { S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { servedContentType } from './chatRules.mjs';

// One S3 client per lambda instance, talking to the R2 S3 endpoint. That
// endpoint only ever answers signed requests — unlike a bucket's public
// managed domain, which is why nothing in this app builds media URLs itself.
let client = null;
export function getS3() {
  if (!client) {
    client = new S3Client({
      region: 'auto',
      endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
      },
    });
  }
  return client;
}

export const BUCKET = process.env.R2_BUCKET_NAME || 'remember-uploads';

/** Default lifetime of a read URL: long enough to watch a video, short enough
 *  that a leaked link is worthless tomorrow. */
export const READ_URL_TTL_SECONDS = 1800;

/**
 * Object key for a stored media path. The database holds bare keys
 * ("<uuid>.webm"), but legacy rows may hold a full URL — take the path from
 * those instead of handing the URL back out.
 */
export function mediaKey(path) {
  if (typeof path !== 'string') return null;
  const trimmed = path.trim();
  if (!trimmed) return null;
  let key = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      key = decodeURIComponent(new URL(trimmed).pathname);
    } catch {
      return null;
    }
  }
  key = key.replace(/^\/+/, '');
  if (!key || key.length > 256) return null;
  // No traversal, no absolute paths, no control characters.
  if (key.includes('..') || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(key)) return null;
  return key;
}

/** Short-lived signed GET URL for one object. Images and documents are always
 *  served with the content type of their extension, whatever the uploader
 *  claimed — a «.pdf» can never come back as HTML. */
export function signedReadUrl(key, expiresIn = READ_URL_TTL_SECONDS) {
  const params = { Bucket: BUCKET, Key: key };
  const type = servedContentType(key);
  if (type) params.ResponseContentType = type;
  return getSignedUrl(getS3(), new GetObjectCommand(params), { expiresIn });
}

/** Short-lived signed PUT URL for one object. With `contentLength` the length
 *  is part of the signature: R2 rejects a body of any other size. */
export function signedWriteUrl(key, contentType, expiresIn = 600, contentLength) {
  const params = { Bucket: BUCKET, Key: key, ContentType: contentType };
  const signableHeaders = new Set();
  if (Number.isInteger(contentLength)) {
    params.ContentLength = contentLength;
    signableHeaders.add('content-length');
  }
  return getSignedUrl(getS3(), new PutObjectCommand(params), { expiresIn, signableHeaders });
}

export function deleteObject(key) {
  return getS3().send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
}

/** Server-side download of a stored object, via a signed URL (never public). */
export async function fetchMedia(path) {
  const key = mediaKey(path);
  if (!key) throw new Error('invalid media key');
  const url = await signedReadUrl(key, 300);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`R2 download error: ${res.status} ${res.statusText}`);
  return Buffer.from(await res.arrayBuffer());
}
