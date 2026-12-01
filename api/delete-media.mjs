import { requireCoach } from './_lib/auth.mjs';
import { deleteObject, mediaKey } from './_lib/r2.mjs';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Deleting arbitrary objects from the bucket — coach only.
  const ctx = await requireCoach(req, res);
  if (!ctx) return;

  try {
    const key = mediaKey(req.body?.filename);
    if (!key) {
      return res.status(400).json({ error: 'filename required' });
    }

    await deleteObject(key);

    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Delete error:', error);
    return res.status(500).json({ error: 'Failed to delete file' });
  }
}
