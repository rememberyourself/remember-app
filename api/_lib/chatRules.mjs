// Rules for the chat (v23), shared by the API and the app (the frontend imports
// this file too). Pure, no imports — the tests load it directly in node.
//
// The chat carries text, voice messages and attachments (photo, PDF, Office
// files). No video, by decision of 04.12.2026. Attachments up to 20 MB.
// The database enforces the same limits (migration 006).

export const CHAT_MAX_BYTES = 20 * 1024 * 1024;
export const CHAT_MAX_AUDIO_MS = 10 * 60 * 1000;
export const CHAT_MAX_TEXT = 5000;

// Attachment extension -> the only content type it is stored and served with.
export const CHAT_FILE_TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv',
  txt: 'text/plain',
};

// Voice message extension -> content type. Deliberately no mp4/mov: those can
// carry video.
export const CHAT_AUDIO_TYPES = {
  webm: 'audio/webm',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  aac: 'audio/aac',
};

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic']);

/** What the file picker offers: images and documents, never video. */
export const CHAT_ACCEPT = ['image/*', ...Object.keys(CHAT_FILE_TYPES).filter(e => !IMAGE_EXTS.has(e)).map(e => `.${e}`)].join(',');

export function extOf(name) {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || '').trim());
  return m ? m[1].toLowerCase() : '';
}

export function isImageExt(ext) {
  return IMAGE_EXTS.has(String(ext || '').toLowerCase());
}

/**
 * Check a file the user picked for the chat. Returns { ok: true, ext, mime }
 * or { ok: false, error } with an English message for the app.
 */
export function checkChatFile({ name, type, size }) {
  const mime = String(type || '').toLowerCase();
  if (mime.startsWith('video/')) {
    return { ok: false, error: "Videos can't be sent in the chat." };
  }
  let ext = extOf(name);
  // Photos from the iOS picker sometimes come without a usable name.
  if (!ext && mime.startsWith('image/')) ext = mime === 'image/png' ? 'png' : 'jpg';
  if (!CHAT_FILE_TYPES[ext]) {
    return { ok: false, error: 'This file type is not supported.' };
  }
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, error: 'This file is empty.' };
  }
  if (size > CHAT_MAX_BYTES) {
    return { ok: false, error: 'This file is larger than 20 MB.' };
  }
  return { ok: true, ext, mime: CHAT_FILE_TYPES[ext] };
}

/**
 * Check an upload request for the chat on the server (presign-upload).
 * Returns null when fine, otherwise { status, error }.
 */
export function checkChatUpload({ extension, contentType, size }) {
  const ext = String(extension || '').toLowerCase().replace(/^\./, '');
  const ct = String(contentType || '').toLowerCase();
  if (ct.startsWith('video/')) return { status: 400, error: 'no video in the chat' };
  const expected = CHAT_FILE_TYPES[ext] || CHAT_AUDIO_TYPES[ext];
  if (!expected) return { status: 400, error: 'unsupported file type' };
  if (ct !== expected) return { status: 400, error: `contentType for .${ext} must be ${expected}` };
  if (!Number.isInteger(size) || size <= 0) return { status: 400, error: 'size required' };
  if (size > CHAT_MAX_BYTES) return { status: 413, error: 'file larger than 20 MB' };
  return null;
}

/** Content type a stored attachment is always served with (null = keep). */
export function servedContentType(key) {
  return CHAT_FILE_TYPES[extOf(key)] || null;
}

export function formatDuration(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function formatBytes(n) {
  const b = Number(n) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}

/** One-line preview of a chat message (push, Telegram, «new messages» row). */
export function messagePreview(m) {
  if (!m) return '';
  if (m.type === 'audio') {
    return m.duration_ms ? `🎙 Voice message ${formatDuration(m.duration_ms)}` : '🎙 Voice message';
  }
  if (m.type === 'file') {
    const ext = extOf(m.media_name || m.media_path);
    if (isImageExt(ext)) return m.body ? `📷 ${m.body.substring(0, 90)}` : '📷 Photo';
    return `📎 ${m.media_name || 'Attachment'}`;
  }
  return (m.body || '').substring(0, 100);
}
