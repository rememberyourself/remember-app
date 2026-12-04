// v23 (04.12.2026): the chat — rules for content, uploads, the database guard
// and the UI wiring. Run with: node --test scripts/test-chat.mjs
// The live RLS checks against Supabase are documented in REVIEW-2026-12-04-v23-bau.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CHAT_MAX_BYTES, CHAT_ACCEPT, CHAT_FILE_TYPES, CHAT_AUDIO_TYPES,
  checkChatFile, checkChatUpload, messagePreview, servedContentType, formatDuration,
} from '../api/_lib/chatRules.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const MB = 1024 * 1024;

// --- no video in the chat ----------------------------------------------------

test('a video cannot be picked or sent in the chat', () => {
  assert.equal(checkChatFile({ name: 'clip.mp4', type: 'video/mp4', size: MB }).ok, false);
  assert.equal(checkChatFile({ name: 'clip.mov', type: 'video/quicktime', size: MB }).ok, false);
  assert.equal(checkChatFile({ name: 'clip.mov', type: '', size: MB }).ok, false, 'by extension too');
  assert.equal(checkChatFile({ name: 'clip.webm', type: '', size: MB }).ok, false);
  assert.doesNotMatch(CHAT_ACCEPT, /video|\.mp4|\.mov|\.webm/, 'the picker never offers video');
  for (const ext of ['mp4', 'mov', 'm4v', 'avi']) {
    assert.ok(!CHAT_FILE_TYPES[ext] && !CHAT_AUDIO_TYPES[ext], `${ext} is no chat type`);
  }
});

test('the server refuses video uploads for the chat', () => {
  assert.equal(checkChatUpload({ extension: 'mp4', contentType: 'video/mp4', size: MB }).status, 400);
  assert.equal(checkChatUpload({ extension: 'webm', contentType: 'video/webm', size: MB }).status, 400);
  assert.equal(checkChatUpload({ extension: 'mov', contentType: 'application/pdf', size: MB }).status, 400);
  // A voice message is fine — as audio.
  assert.equal(checkChatUpload({ extension: 'webm', contentType: 'audio/webm', size: MB }), null);
  assert.equal(checkChatUpload({ extension: 'm4a', contentType: 'audio/mp4', size: MB }), null);
});

test('the UI has no video path in the chat', () => {
  const chat = read('../src/components/ChatView.jsx');
  assert.doesNotMatch(chat, /type: 'video'|openCamera|<video/);
  assert.match(read('../src/utils/chat.js'), /if \(type === 'video'\) throw/);
});

// --- 20 MB -------------------------------------------------------------------

test('an attachment over 20 MB is refused in the app and on the server', () => {
  assert.equal(CHAT_MAX_BYTES, 20 * MB);
  assert.equal(checkChatFile({ name: 'plan.pdf', type: 'application/pdf', size: 20 * MB }).ok, true);
  const big = checkChatFile({ name: 'plan.pdf', type: 'application/pdf', size: 20 * MB + 1 });
  assert.equal(big.ok, false);
  assert.match(big.error, /20 MB/);
  assert.equal(checkChatUpload({ extension: 'pdf', contentType: 'application/pdf', size: 20 * MB + 1 }).status, 413);
  assert.equal(checkChatUpload({ extension: 'pdf', contentType: 'application/pdf', size: 20 * MB }), null);
  assert.equal(checkChatUpload({ extension: 'pdf', contentType: 'application/pdf' }).status, 400, 'size is required');
});

test('presign-upload checks chat uploads and signs the exact length', async () => {
  const src = read('../api/presign-upload.mjs');
  assert.match(src, /purpose === 'chat'/);
  assert.match(src, /checkChatUpload\(\{ extension: ext, contentType, size \}\)/);
  assert.match(src, /signedWriteUrl\(filename, String\(contentType\), 600, isChat \? size : undefined\)/);

  process.env.R2_ACCOUNT_ID ||= 'test-account';
  process.env.R2_ACCESS_KEY_ID ||= 'test-key';
  process.env.R2_SECRET_ACCESS_KEY ||= 'test-secret';
  const { signedWriteUrl, signedReadUrl } = await import('../api/_lib/r2.mjs');
  const put = await signedWriteUrl('abc.pdf', 'application/pdf', 600, 1234);
  assert.match(put, /X-Amz-SignedHeaders=content-length%3Bhost/, 'length is part of the signature');
  const plain = await signedWriteUrl('abc.webm', 'video/webm', 600);
  assert.doesNotMatch(plain, /content-length/, 'other uploads unchanged');

  // Documents and images are served with the type of their extension.
  assert.match(await signedReadUrl('abc.pdf'), /response-content-type=application%2Fpdf/);
  assert.match(await signedReadUrl('abc.docx'), /response-content-type=application%2Fvnd\.openxmlformats/);
  assert.doesNotMatch(await signedReadUrl('abc.webm'), /response-content-type/);
  assert.equal(servedContentType('x.txt'), 'text/plain');
  assert.equal(servedContentType('x.html'), null);
});

test('office files, PDFs and photos are accepted', () => {
  for (const [name, type] of [['a.pdf', 'application/pdf'], ['b.docx', ''], ['c.xlsx', ''], ['d.pptx', ''],
    ['e.jpg', 'image/jpeg'], ['f.png', 'image/png'], ['g.csv', 'text/csv'], ['h.HEIC', 'image/heic']]) {
    const r = checkChatFile({ name, type, size: 1000 });
    assert.equal(r.ok, true, name);
    assert.equal(r.mime, CHAT_FILE_TYPES[r.ext]);
  }
  assert.equal(checkChatFile({ name: 'x.html', type: 'text/html', size: 10 }).ok, false);
  assert.equal(checkChatFile({ name: 'x.svg', type: 'image/svg+xml', size: 10 }).ok, false);
  assert.equal(checkChatFile({ name: 'x.pdf', type: 'application/pdf', size: 0 }).ok, false);
});

test('previews for push', () => {
  assert.equal(messagePreview({ type: 'text', body: 'Hallo' }), 'Hallo');
  assert.equal(messagePreview({ type: 'audio', duration_ms: 42000 }), '🎙 Voice message 0:42');
  assert.equal(messagePreview({ type: 'file', media_name: 'Plan.pdf', media_path: 'k.pdf' }), '📎 Plan.pdf');
  assert.equal(messagePreview({ type: 'file', media_name: 'IMG.jpg', media_path: 'k.jpg' }), '📷 Photo');
  assert.equal(formatDuration(600000), '10:00');
});

test('notification wording: client → coach opens the chat tab, coach → client opens /messages', async () => {
  process.env.SUPABASE_URL ||= 'http://127.0.0.1:9';
  process.env.SUPABASE_SERVICE_KEY ||= 'test';
  const { messageNotification } = await import('../api/notify-message.mjs');
  const toCoach = messageNotification({ sender: 'client', client_id: 'abc', type: 'text', body: 'Frage' }, { clientName: 'Test' });
  assert.equal(toCoach.telegram, undefined, 'v25: no Telegram line for chat messages');
  assert.equal(toCoach.push.title, '✉️ Test');
  assert.equal(toCoach.push.body, 'Frage');
  assert.equal(toCoach.push.url, '/coach/client/abc?tab=messages');
  const toClient = messageNotification({ sender: 'coach', client_id: 'abc', type: 'audio', duration_ms: 3000 }, { clientName: 'Test', coachName: 'Oliver' });
  assert.equal(toClient.push.title, 'Oliver');
  assert.equal(toClient.push.url, '/messages');
  assert.equal(toClient.telegram, undefined, 'no Telegram line for the coach\'s own message');
});

// --- the database guard (migration 006) --------------------------------------

test('migration 006: additive, RLS on, client only in their own chat', () => {
  const sql = read('../supabase/migrations/006_messages_table.sql');
  assert.doesNotMatch(sql, /DROP (TABLE|COLUMN)/i);
  assert.doesNotMatch(sql, /ALTER TABLE public\.(users|checkins|replies)/i, 'existing tables untouched');
  assert.doesNotMatch(sql, /^\s*(UPDATE|DELETE FROM|TRUNCATE)\s+public\.(users|checkins|replies)/im, 'no existing row rewritten');
  assert.match(sql, /ALTER TABLE public\.messages ENABLE ROW LEVEL SECURITY/);
  // Read and write: the coach everything, a client only rows of their own chat.
  for (const policy of ['messages_select', 'messages_insert']) {
    const block = sql.slice(sql.indexOf(`CREATE POLICY ${policy}`), sql.indexOf(');', sql.indexOf(`CREATE POLICY ${policy}`)));
    assert.match(block, /public\.get_user_role\(\) = 'coach'/);
    assert.match(block, /client_id IN \(SELECT id FROM public\.users WHERE auth_user_id = auth\.uid\(\)\)/);
  }
  assert.match(sql, /CREATE POLICY messages_delete[\s\S]{0,80}get_user_role\(\) = 'coach'/);
  assert.match(sql, /REVOKE ALL ON public\.messages FROM anon/);
  assert.match(sql, /GRANT SELECT, INSERT, DELETE ON public\.messages TO authenticated/, 'no UPDATE for app users');
});

test('migration 006: a client cannot send as the coach, backdate or pre-read', () => {
  const sql = read('../supabase/migrations/006_messages_table.sql');
  const guard = sql.slice(sql.indexOf('FUNCTION public.guard_messages_insert'), sql.indexOf('CREATE TRIGGER guard_messages_insert'));
  assert.match(guard, /NEW\.sender IS DISTINCT FROM caller_role/);
  assert.match(guard, /RAISE EXCEPTION 'sender must be the caller/);
  assert.match(guard, /NEW\.created_at := now\(\)/);
  assert.match(guard, /NEW\.read_at := NULL/);
  assert.match(sql, /BEFORE INSERT ON public\.messages/);
  // Read state: only the other side's messages, a client only in their own chat.
  const rpc = sql.slice(sql.indexOf('FUNCTION public.mark_messages_read'), sql.indexOf('REVOKE ALL ON FUNCTION public.mark_messages_read'));
  assert.match(rpc, /caller_role = 'coach'[\s\S]*sender = 'client'/);
  assert.match(rpc, /caller_role = 'client' AND caller_id = p_client_id[\s\S]*sender = 'coach'/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.mark_messages_read\(uuid\) FROM anon/);
});

test('migration 006: no video and max 20 MB in the database as well', () => {
  const sql = read('../supabase/migrations/006_messages_table.sql');
  assert.match(sql, /type\s+text NOT NULL CHECK \(type IN \('text', 'audio', 'file'\)\)/);
  assert.match(sql, /media_mime NOT ILIKE 'video\/%'/);
  assert.match(sql, /media_size <= 20971520/);
  assert.equal(20971520, CHAT_MAX_BYTES);
  const fileExt = /messages_file_ext CHECK \([\s\S]*?\$'/.exec(sql)[0];
  assert.doesNotMatch(fileExt, /mp4|mov|webm/);
  const schema = read('../supabase/migrations/000_remember_schema.sql');
  assert.match(schema, /CREATE TABLE IF NOT EXISTS public\.messages/);
  assert.match(schema, /CREATE TRIGGER guard_messages_insert/);
});

test('migration 006 copies the v22 messages instead of moving them', () => {
  const sql = read('../supabase/migrations/006_messages_table.sql');
  assert.equal((sql.match(/ON CONFLICT \(id\) DO NOTHING/g) || []).length, 2, 'idempotent');
  assert.match(sql, /FROM public\.checkins c[\s\S]*WHERE c\.kind = 'message'/);
  assert.match(sql, /FROM public\.replies r[\s\S]*WHERE c\.kind = 'message'/);
});

// --- wiring --------------------------------------------------------------------

test('client: «Messages» in the bottom navigation with icon C, third of five', () => {
  const nav = read('../src/components/NavBar.jsx');
  const paths = [...nav.slice(nav.indexOf('const clientLinks'), nav.indexOf('const coachLinks')).matchAll(/path: '([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(paths, ['/dashboard', '/checkin', '/messages', '/history', '/toolbox']);
  assert.match(nav, /iconSrc: '\/icons\/messages\.png'/);
  readFileSync(new URL('../public/icons/messages.png', import.meta.url));
  assert.match(read('../src/App.jsx'), /path="\/messages"[\s\S]{0,80}role="client"/);
});

test('coach: «Messages» is the third tab, after the check-ins (v24: English)', () => {
  const coach = read('../src/pages/ClientDetail.jsx');
  assert.match(coach, /\['overview', 'checkins', 'messages', 'resources'\]/);
  assert.match(coach, /t === 'messages' \? 'Messages'/);
  assert.doesNotMatch(coach, /'Nachrichten'/);
  assert.match(coach, /<ChatView key=\{id\} clientId=\{id\} me="coach" partnerName=\{client\.name\}/);
  assert.match(coach, /searchParams\.get\('tab'\)/, 'push opens the chat tab');
});

test('chat header names the person on the other side, big', () => {
  const chat = read('../src/components/ChatView.jsx');
  assert.match(chat, /<h2 className="text-2xl[^"]*"[^>]*>\{partnerName\}<\/h2>/);
  assert.match(read('../src/pages/Messages.jsx'), /partnerName=\{COACH_NAME\}/);
});

test('chat layout: own bubbles right, newest at the bottom, input fixed, opens at the end', () => {
  const chat = read('../src/components/ChatView.jsx');
  assert.match(chat, /mine \? 'justify-end' : 'justify-start'/);
  assert.match(read('../src/utils/chat.js'), /ascending: false \}\)\s*\.limit\(limit\);[\s\S]*\.reverse\(\)/, 'newest 50, shown oldest first');
  assert.match(chat, /className="fixed left-0 right-0[^"]*"\s*style=\{\{ bottom \}\}/);
  assert.match(chat, /if \(initial\) \{\s*scrollIntentRef\.current = 'bottom'/);
  assert.match(chat, /visualViewport/, 'input stays above the iOS keyboard');
});

test('badges: unread chat messages count on the icon, both sides', () => {
  const badge = read('../api/_lib/badge.mjs');
  assert.match(badge, /countUnreadMessages\(supabase, \{ clientId: userId, sender: 'coach' \}\)/);
  assert.match(badge, /countUnreadMessages\(supabase, \{ sender: 'client' \}\)/);
  const api = read('../src/utils/api.js');
  assert.match(api, /getUnreadMessageCount\(\{ sender: 'coach', clientId \}\)/);
  assert.match(api, /getUnreadMessageCount\(\{ sender: 'client' \}\)/);
  assert.match(read('../src/utils/chat.js'), /rpc\('mark_messages_read'/);
});

test('server badge adds unread chat messages (fake database)', async () => {
  const { getBadgeCount } = await import('../api/_lib/badge.mjs');
  const calls = [];
  const q = (result) => {
    const chain = {
      select: () => chain, eq: (...a) => { calls.push(['eq', ...a]); return chain; },
      neq: (...a) => { calls.push(['neq', ...a]); return chain; },
      not: () => chain, is: () => chain,
      single: async () => result, then: (res) => res(result),
    };
    return chain;
  };
  const db = (role) => ({
    from: (t) => t === 'users' ? q({ data: { role, last_seen: '2026-12-01T00:00:00Z' } })
      : t === 'checkins' ? q(role === 'client'
        ? { data: [{ coach_response: { timestamp: '2026-12-02T00:00:00Z' } }] }
        : { count: 2 })
      : q({ count: 3 }),
  });
  assert.equal(await getBadgeCount(db('client'), 'u1'), 1 + 3);
  assert.equal(await getBadgeCount(db('coach'), 'c1'), 2 + 3);
  assert.ok(calls.some(c => c[0] === 'neq' && c[1] === 'kind' && c[2] === 'message'));
});

// --- v24: line icons in the input, English on both sides ---------------------

const composerSource = () => {
  const chat = read('../src/components/ChatView.jsx');
  return chat.slice(chat.indexOf('function Composer('), chat.indexOf('// ---------------------------------------------------------------- the chat'));
};
// Pictographic emoji and the old text glyphs (➤ ✈ ✉ 📎 🎙 …); the read tick ✓ is allowed.
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2700}-\u{2712}\u{2714}-\u{27BF}\u{2600}-\u{26FF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

test('v24 composer: no emoji or text glyph buttons — line icons (variant B)', () => {
  const composer = composerSource();
  assert.ok(composer.length > 1000, 'Composer found');
  assert.doesNotMatch(composer, EMOJI, 'no emoji in the input bar');
  assert.match(composer, /data-chat-attach className=\{RING_BTN\}>\s*<PlusIcon \/>/, 'plus in a gold ring');
  assert.match(composer, /data-chat-mic className=\{RING_BTN\}>\s*<MicIcon \/>/, 'mic in a gold ring');
  assert.match(composer, /data-chat-send className=\{SEND_BTN\}>\s*<PlaneIcon /, 'paper plane on gold');
  assert.match(composer, /data-rec-send className=\{SEND_BTN\}>\s*<PlaneIcon /);
  assert.match(composer, /data-rec-cancel className=\{RING_BTN\}>\s*<CloseIcon \/>/);
  const chat = read('../src/components/ChatView.jsx');
  assert.match(chat, /const RING_BTN = '[^']*border-gold-500\/55[^']*text-gold-500/);
  assert.match(chat, /const SEND_BTN = '[^']*bg-gold-500 text-forest-900/);
  assert.match(chat, /stroke="currentColor"[\s\S]{0,120}strokeLinecap="round"/);
});

test('v24 composer: icons only, no visible label, English aria-labels', () => {
  const composer = composerSource();
  // Every button's content is a single icon element, never text.
  assert.equal((composer.match(/<button\b/g) || []).length, 5, 'attach, send, mic, cancel recording, send recording');
  const buttons = [...composer.matchAll(/className=\{(?:RING_BTN|SEND_BTN)\}>([\s\S]*?)<\/button>/g)].map(m => m[1].trim());
  assert.equal(buttons.length, 5, 'all five use the round icon button styles');
  for (const b of buttons) assert.match(b, /^<\w+Icon[^>]*\/>$/, `icon only: ${b}`);
  assert.equal((composer.match(/aria-label=\{t\.\w+\}/g) || []).length, 5);
  const chat = read('../src/components/ChatView.jsx');
  assert.match(chat, /attach: 'Attach file'/);
  assert.match(chat, /voice: 'Record voice message'/);
  assert.match(chat, /send: 'Send'/);
});

test('v24 bubbles: placeholders and voice length use line icons, not emoji', () => {
  const chat = read('../src/components/ChatView.jsx');
  const bubble = chat.slice(chat.indexOf('function Bubble('), chat.indexOf('function Composer('));
  assert.doesNotMatch(bubble, EMOJI);
  assert.match(bubble, /<MicIcon size=\{14\}/);
  assert.match(bubble, /<ClipIcon size=\{14\}/);
});

test('v24: no German in the chat (coach and client)', () => {
  const chat = read('../src/components/ChatView.jsx');
  assert.doesNotMatch(chat, /\bcoach:\s*\{/, 'one text set for both sides');
  assert.doesNotMatch(chat, /de-CH|de-DE/);
  assert.match(chat, /locale: 'en-GB'/);
  const GERMAN = /[äöüÄÖÜß]|\b(Nachrichte?n?|Heute|Gestern|Ältere|Schreib|Neue|Nicht gesendet|tippen|Abbrechen|Senden|Aufnahme|anhängen|Sprachnachricht|aufnehmen|Wird gesendet|konnten|geladen|Öffnen|Anhang|Datei|Foto)\b/;
  const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  const clientDetail = read('../src/pages/ClientDetail.jsx');
  const chatTab = clientDetail.slice(clientDetail.indexOf("['overview', 'checkins', 'messages', 'resources']"), clientDetail.indexOf('{/* Resources tab */}'));
  for (const [name, src] of [
    ['ChatView.jsx', chat], ['Messages.jsx', read('../src/pages/Messages.jsx')],
    ['ClientDetail tabs + chat', chatTab], ['utils/chat.js', read('../src/utils/chat.js')],
    ['AudioPlayer.jsx', read('../src/components/AudioPlayer.jsx')],
  ]) {
    const hit = code(src).match(GERMAN);
    assert.equal(hit, null, `${name}: German text «${hit?.[0]}»`);
  }
  // User-facing chat rules (file check messages, previews) are English too.
  for (const f of [{ name: 'a.mp4', type: 'video/mp4', size: 1 }, { name: 'a.exe', type: '', size: 1 },
    { name: 'a.pdf', type: 'application/pdf', size: 0 }, { name: 'a.pdf', type: 'application/pdf', size: 21 * MB }]) {
    assert.doesNotMatch(checkChatFile(f).error, GERMAN);
  }
});
