import { supabase } from './supabase';
import { authFetch } from './authFetch';
import { CHAT_AUDIO_TYPES, checkChatFile } from '../../api/_lib/chatRules.mjs';

/**
 * Chat between a client and the coach (v23, 04.12.2026). One row in
 * public.messages = one bubble; client_id is the conversation.
 *
 * Who sent a message, when, and whether it is read is decided by the database
 * (trigger guard_messages_insert, RPC mark_messages_read) — the app only says
 * what it wants to send. Text, voice and attachments; no video.
 */

export const PAGE_SIZE = 50;

export function formatMessage(r) {
  return {
    id: r.id,
    clientId: r.client_id,
    sender: r.sender,
    type: r.type,
    body: r.body || '',
    mediaPath: r.media_path || null,
    mediaMime: r.media_mime || null,
    mediaName: r.media_name || null,
    mediaSize: r.media_size ?? null,
    durationMs: r.duration_ms ?? null,
    createdAt: r.created_at,
    readAt: r.read_at || null,
  };
}

/** Newest `limit` messages of a chat (older than `before`, if given), oldest first. */
export async function getMessages(clientId, { before, limit = PAGE_SIZE } = {}) {
  let q = supabase
    .from('messages')
    .select('*')
    .eq('client_id', clientId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (before) q = q.lt('created_at', before);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data || []).map(formatMessage).reverse();
}

/**
 * Send one message. `sender` must be the caller's own role — the database
 * rejects anything else. Returns the stored message.
 */
export async function sendMessage({ clientId, sender, type, body = '', mediaPath = null, mediaMime = null, mediaName = null, mediaSize = null, durationMs = null }) {
  if (type === 'video') throw new Error("Videos can't be sent in the chat.");
  const { data, error } = await supabase
    .from('messages')
    .insert({
      client_id: clientId,
      sender,
      type,
      body,
      media_path: mediaPath,
      media_mime: mediaMime,
      media_name: mediaName,
      media_size: mediaSize,
      duration_ms: durationMs,
    })
    .select()
    .single();
  if (error) throw new Error(error.message);
  const message = formatMessage(data);

  // Push (+ Telegram line for the coach). The server reads the message itself.
  authFetch('/api/notify-message', { body: { messageId: message.id } }).catch(() => {});
  return message;
}

/** Mark the other side's messages in this chat as read. Returns how many. */
export async function markMessagesRead(clientId) {
  const { data, error } = await supabase.rpc('mark_messages_read', { p_client_id: clientId });
  if (error) {
    console.error('[chat] mark read failed:', error.message);
    return 0;
  }
  if (data > 0) window.dispatchEvent(new CustomEvent('remember-badge-refresh'));
  return data || 0;
}

/**
 * Unread messages from `sender`. Client: their own chat (RLS). Coach: pass
 * clientId for one chat, or nothing for all clients.
 */
export async function getUnreadMessageCount({ sender, clientId } = {}) {
  let q = supabase
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('sender', sender)
    .is('read_at', null);
  if (clientId) q = q.eq('client_id', clientId);
  const { count, error } = await q;
  if (error || count === null || count === undefined) return 0;
  return count;
}

/** Coach: unread client messages per client id, in one query. */
export async function getUnreadMessagesByClient() {
  const { data, error } = await supabase
    .from('messages')
    .select('client_id')
    .eq('sender', 'client')
    .is('read_at', null);
  if (error || !data) return {};
  const out = {};
  for (const r of data) out[r.client_id] = (out[r.client_id] || 0) + 1;
  return out;
}

/**
 * Upload a chat file to the private bucket. The server checks type and size
 * again and signs the exact length into the URL. Returns the object key.
 */
export async function uploadChatFile(blob, { ext, mime }, onProgress) {
  onProgress?.(5);
  const presign = await authFetch('/api/presign-upload', {
    body: { extension: ext, contentType: mime, purpose: 'chat', size: blob.size },
  });
  if (!presign.ok) {
    const err = await presign.json().catch(() => ({}));
    throw new Error(err.error || 'Upload refused');
  }
  const { presignedUrl, filename } = await presign.json();
  onProgress?.(15);

  // XHR for real progress where the browser reports it.
  await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', presignedUrl);
    xhr.setRequestHeader('Content-Type', mime);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(15 + Math.round((e.loaded / e.total) * 80));
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new Error('Upload failed'));
    xhr.send(blob);
  });
  onProgress?.(100);
  return filename;
}

/** Extension + content type for a recorded voice blob. */
export function audioUploadType(blob) {
  const t = String(blob?.type || '');
  const ext = t.includes('mp4') || t.includes('m4a') || t.includes('aac') ? 'm4a'
    : t.includes('ogg') ? 'ogg'
    : 'webm';
  return { ext, mime: CHAT_AUDIO_TYPES[ext] };
}

export { checkChatFile };

/**
 * Live updates while a chat is open (Supabase Realtime, RLS applies). Calls
 * onChange() on any insert/update/delete in this chat. Returns unsubscribe.
 * The caller still polls — an iOS PWA loses the socket in the background.
 */
export function subscribeToChat(clientId, onChange) {
  let channel = null;
  let closed = false;
  (async () => {
    try {
      // Without the user's token Realtime applies the anon role and RLS lets
      // nothing through (measured 04.12.: no event without setAuth).
      const { data: { session } } = await supabase.auth.getSession();
      if (closed || !session) return;
      supabase.realtime.setAuth(session.access_token);
      channel = supabase
        .channel(`chat-${clientId}-${Math.random().toString(36).slice(2, 8)}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'messages', filter: `client_id=eq.${clientId}` }, () => onChange())
        .subscribe();
    } catch (e) {
      console.log('[chat] realtime unavailable:', e.message);
    }
  })();
  return () => {
    closed = true;
    if (channel) supabase.removeChannel(channel).catch(() => {});
  };
}
