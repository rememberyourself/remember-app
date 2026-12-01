import { requireAuth } from './_lib/auth.mjs';
import { partitionKeys } from './_lib/mediaAccess.mjs';
import { mediaKey, signedReadUrl, READ_URL_TTL_SECONDS } from './_lib/r2.mjs';

const MAX_KEYS = 60;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Media is private: only signed-in users get read URLs, and only for their
  // own material (see partitionKeys).
  const ctx = await requireAuth(req, res);
  if (!ctx) return;

  const raw = req.body?.keys;
  if (!Array.isArray(raw) || raw.length === 0) {
    return res.status(400).json({ error: 'keys (non-empty array) required' });
  }
  if (raw.length > MAX_KEYS) {
    return res.status(400).json({ error: `at most ${MAX_KEYS} keys per request` });
  }

  const keys = [...new Set(raw.map(mediaKey).filter(Boolean))];
  if (keys.length === 0) {
    return res.status(400).json({ error: 'no valid keys' });
  }

  try {
    const { granted, denied } = await partitionKeys(ctx.admin, ctx.user, keys);

    const urls = {};
    await Promise.all(granted.map(async (key) => {
      urls[key] = await signedReadUrl(key);
    }));

    return res.status(200).json({ urls, denied, expiresIn: READ_URL_TTL_SECONDS });
  } catch (error) {
    console.error('media-url error:', error.message);
    return res.status(500).json({ error: 'Failed to sign media URLs' });
  }
}
