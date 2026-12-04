import crypto from 'crypto';
import { requireAuth } from './_lib/auth.mjs';
import { signedWriteUrl } from './_lib/r2.mjs';
import { checkChatUpload } from './_lib/chatRules.mjs';

// Only media the app itself produces. Anything else has no business in the
// bucket, and a stray extension would end up in someone's <img src>.
const ALLOWED_EXTENSIONS = new Set([
  'webm', 'mp4', 'mov', 'm4a', 'mp3', 'ogg', 'wav', 'aac',
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'pdf',
  // v23 chat attachments (served with a fixed content type, see r2.mjs)
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'txt',
]);

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Hands out write access to the media bucket — signed-in users only.
  const ctx = await requireAuth(req, res);
  if (!ctx) return;

  try {
    const { extension, contentType, purpose, size } = req.body || {};

    if (!extension || !contentType) {
      return res.status(400).json({ error: 'extension and contentType required' });
    }

    const ext = String(extension).toLowerCase().replace(/^\./, '');
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return res.status(400).json({ error: 'unsupported file type' });
    }
    if (!/^[\w.+-]+\/[\w.+-]+$/.test(String(contentType))) {
      return res.status(400).json({ error: 'invalid contentType' });
    }

    // Chat uploads (v23): voice messages and attachments only, no video, the
    // content type fixed by the extension, at most 20 MB. The size is signed
    // into the URL, so R2 refuses a body of any other length.
    const isChat = purpose === 'chat';
    if (isChat) {
      const problem = checkChatUpload({ extension: ext, contentType, size });
      if (problem) return res.status(problem.status).json({ error: problem.error });
    }

    const filename = `${crypto.randomUUID()}.${ext}`;

    // Presigned PUT, valid for 10 minutes. Reading the object later needs a
    // separate signed URL from /api/media-url — the bucket is not public.
    const presignedUrl = await signedWriteUrl(filename, String(contentType), 600, isChat ? size : undefined);

    return res.status(200).json({ presignedUrl, filename });
  } catch (error) {
    console.error('Presign error:', error);
    return res.status(500).json({ error: 'Failed to generate presigned URL' });
  }
}
