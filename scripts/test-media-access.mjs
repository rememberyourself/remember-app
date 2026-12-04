// Tests for private media access: key handling, per-user authorisation and the
// rule that nothing in the app builds a public media URL any more.
// Run with: node --test scripts/test-media-access.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.R2_ACCOUNT_ID ||= 'test-account';
process.env.R2_ACCESS_KEY_ID ||= 'test-key';
process.env.R2_SECRET_ACCESS_KEY ||= 'test-secret';
process.env.R2_BUCKET_NAME ||= 'test-bucket';

const { mediaKey, signedReadUrl, READ_URL_TTL_SECONDS } = await import('../api/_lib/r2.mjs');
const { allowedMediaKeys, partitionKeys } = await import('../api/_lib/mediaAccess.mjs');

const ROOT = path.join(import.meta.dirname, '..');

// --- key handling ------------------------------------------------------------

test('mediaKey accepts bare object keys', () => {
  assert.equal(mediaKey('f1e2d3.webm'), 'f1e2d3.webm');
  assert.equal(mediaKey('  f1e2d3.webm  '), 'f1e2d3.webm');
});

test('mediaKey reduces a legacy full URL to its key', () => {
  assert.equal(mediaKey('https://pub-abc.r2.dev/f1e2d3.webm'), 'f1e2d3.webm');
  assert.equal(mediaKey('https://x.supabase.co/storage/v1/object/public/uploads/a.jpg'),
    'storage/v1/object/public/uploads/a.jpg');
});

test('mediaKey rejects traversal, junk and oversized input', () => {
  for (const bad of ['../secret', 'a/../../b', '/../x', 'a b.webm', '', '   ', null, undefined, 42,
    'a'.repeat(300), 'he\u0000llo.webm', '-leading-dash']) {
    assert.equal(mediaKey(bad), null, `should reject: ${String(bad).slice(0, 20)}`);
  }
});

// --- signing -----------------------------------------------------------------

test('signedReadUrl signs against the S3 endpoint, not a public domain', async () => {
  const url = await signedReadUrl('f1e2d3.webm');
  assert.match(url, /^https:\/\/test-bucket\.test-account\.r2\.cloudflarestorage\.com\//);
  assert.match(url, /X-Amz-Signature=/);
  assert.match(url, new RegExp(`X-Amz-Expires=${READ_URL_TTL_SECONDS}`));
  assert.doesNotMatch(url, /\br2\.dev\b/);
});

// --- authorisation -----------------------------------------------------------

function fakeAdmin({ me = {}, coaches = [], checkins = [], replies = [], messages = [] } = {}) {
  return {
    from(table) {
      if (table === 'users') {
        return { select: () => ({ eq: (col) => (col === 'role'
          ? Promise.resolve({ data: coaches })
          : { single: async () => ({ data: me }) }) }) };
      }
      if (table === 'checkins') {
        return { select: () => ({ eq: async (_col, userId) => ({ data: checkins.filter(c => c.user_id === userId) }) }) };
      }
      if (table === 'messages') {
        return { select: () => ({ eq: (_col, clientId) => ({ not: async () => ({
          data: messages.filter(m => m.client_id === clientId && m.media_path),
        }) }) }) };
      }
      if (table === 'replies') {
        return { select: () => ({ in: async (_col, ids) => ({ data: replies.filter(r => ids.includes(r.checkin_id)) }) }) };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
}

const CLIENT = { id: 'u-client', role: 'client' };
const COACH = { id: 'u-coach', role: 'coach' };

const fixture = {
  me: { avatar: 'avatar-mine.jpg', resources: [{ filePath: 'handout.pdf' }, { filePath: null }] },
  coaches: [{ avatar: 'coach-face.jpg' }, { avatar: null }],
  checkins: [
    { id: 'c1', user_id: 'u-client', media_path: 'mine.webm', coach_response: { mediaPath: 'answer.webm' } },
    { id: 'c9', user_id: 'u-other', media_path: 'someone-else.webm', coach_response: null },
  ],
  replies: [
    { checkin_id: 'c1', media_path: 'my-reply.webm' },
    { checkin_id: 'c1', media_path: 'coach-reply.webm' },
    { checkin_id: 'c9', media_path: 'foreign-reply.webm' },
  ],
  messages: [
    { client_id: 'u-client', media_path: 'chat-voice.m4a' },
    { client_id: 'u-client', media_path: 'chat-file.pdf' },
    { client_id: 'u-client', media_path: null },
    { client_id: 'u-other', media_path: 'foreign-chat.pdf' },
  ],
};

test('a client may read exactly their own media', async () => {
  const allowed = await allowedMediaKeys(fakeAdmin(fixture), CLIENT.id);
  assert.deepEqual([...allowed].sort(), [
    'answer.webm', 'avatar-mine.jpg', 'chat-file.pdf', 'chat-voice.m4a', 'coach-face.jpg', 'coach-reply.webm',
    'handout.pdf', 'mine.webm', 'my-reply.webm',
  ]);
  assert.ok(!allowed.has('foreign-chat.pdf'), 'another client\'s chat attachment');
  assert.ok(!allowed.has('someone-else.webm'));
  assert.ok(!allowed.has('foreign-reply.webm'));
});

test('partitionKeys denies a client the media of another client', async () => {
  const { granted, denied } = await partitionKeys(fakeAdmin(fixture), CLIENT,
    ['mine.webm', 'someone-else.webm', 'foreign-reply.webm', 'random.webm']);
  assert.deepEqual(granted, ['mine.webm']);
  assert.deepEqual(denied.sort(), ['foreign-reply.webm', 'random.webm', 'someone-else.webm']);
});

test('partitionKeys grants the coach everything without a database lookup', async () => {
  const exploding = { from() { throw new Error('coach path must not query'); } };
  const { granted, denied } = await partitionKeys(exploding, COACH, ['a.webm', 'b.webm']);
  assert.deepEqual(granted, ['a.webm', 'b.webm']);
  assert.deepEqual(denied, []);
});

test('a coach response stored as a JSON string is understood too', async () => {
  const admin = fakeAdmin({
    ...fixture,
    checkins: [{ id: 'c1', user_id: 'u-client', media_path: null, coach_response: '{"mediaPath":"answer.webm"}' }],
  });
  const allowed = await allowedMediaKeys(admin, CLIENT.id);
  assert.ok(allowed.has('answer.webm'));
});

test('a client with nothing stored gets an empty allow list', async () => {
  const allowed = await allowedMediaKeys(fakeAdmin({ me: {}, checkins: [], replies: [], messages: [] }), CLIENT.id);
  assert.equal(allowed.size, 0);
});

// --- nothing builds a public URL any more ------------------------------------

function sourceFiles(dir, exts) {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (exts.some(x => e.name.endsWith(x))) out.push(full);
    }
  })(dir);
  return out;
}

test('no public R2 URL is built anywhere in the app', () => {
  const files = [...sourceFiles(path.join(ROOT, 'src'), ['.js', '.jsx']),
                 ...sourceFiles(path.join(ROOT, 'api'), ['.mjs'])];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(src, /R2_PUBLIC_URL/, `${f} must not use R2_PUBLIC_URL any more`);
    assert.doesNotMatch(src, /r2\.dev/, `${f} must not reference the public r2.dev domain`);
    assert.doesNotMatch(src, /getPublicUrl/, `${f} must not build public storage URLs`);
  }
});

test('the frontend reads media only through the signed-URL helper', () => {
  const files = sourceFiles(path.join(ROOT, 'src'), ['.js', '.jsx'])
    .filter(f => !f.endsWith(path.join('utils', 'mediaUrl.js')));
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    if (/mediaUrl\(/.test(src)) {
      assert.match(src, /useMediaUrls?\b/, `${f} resolves media without the hook`);
    }
  }
  const helper = fs.readFileSync(path.join(ROOT, 'src', 'utils', 'mediaUrl.js'), 'utf8');
  assert.match(helper, /authFetch\('\/api\/media-url'/);
});

test('the service worker never caches signed media', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8');
  assert.match(sw, /X-Amz-Signature/);
  assert.match(sw, /r2\.cloudflarestorage\.com/);
  assert.match(sw, /if \(isSignedMedia\(event\.request\.url\)\) return;/);
  const version = /const CACHE_NAME = 'remember-v(\d+)'/.exec(sw);
  assert.ok(version && Number(version[1]) >= 18, 'sw cache version must be bumped to v18+');
});

test('presign-upload hands out no public URL and only known file types', () => {
  const src = fs.readFileSync(path.join(ROOT, 'api', 'presign-upload.mjs'), 'utf8');
  assert.doesNotMatch(src, /publicUrl/);
  assert.match(src, /ALLOWED_EXTENSIONS/);
});
