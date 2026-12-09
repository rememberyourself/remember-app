// Tests for the API authentication layer. Run with: node --test scripts/test-api-auth.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_KEY ||= 'test-service-key';

const { bearerToken, authenticate, requireAuth, requireCoach } = await import('../api/_lib/auth.mjs');

// --- fake service client -----------------------------------------------------

function fakeAdmin({ tokenUser = null, profile = null } = {}) {
  return {
    auth: {
      getUser: async (token) => (tokenUser && token === tokenUser.token)
        ? { data: { user: { id: tokenUser.authId } }, error: null }
        : { data: { user: null }, error: { message: 'bad jwt' } },
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => profile
            ? { data: profile, error: null }
            : { data: null, error: { message: 'no rows' } },
        }),
      }),
    }),
  };
}

function fakeRes() {
  const res = { statusCode: null, payload: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (p) => { res.payload = p; return res; };
  return res;
}

const req = (header) => ({ headers: header ? { authorization: header } : {} });

// --- token parsing -----------------------------------------------------------

test('bearerToken reads the Authorization header', () => {
  assert.equal(bearerToken(req('Bearer abc.def')), 'abc.def');
  assert.equal(bearerToken(req('bearer abc.def')), 'abc.def');
  assert.equal(bearerToken({ headers: { Authorization: 'Bearer xyz' } }), 'xyz');
  assert.equal(bearerToken(req('Basic abc')), null);
  assert.equal(bearerToken(req()), null);
  assert.equal(bearerToken({}), null);
});

// --- authenticate ------------------------------------------------------------

test('authenticate: no token is 401', async () => {
  const ctx = await authenticate(req(), fakeAdmin());
  assert.equal(ctx.error.status, 401);
});

test('authenticate: invalid token is 401', async () => {
  const admin = fakeAdmin({ tokenUser: { token: 'good', authId: 'a1' }, profile: { id: 'u1', role: 'coach' } });
  const ctx = await authenticate(req('Bearer wrong'), admin);
  assert.equal(ctx.error.status, 401);
});

test('authenticate: valid token without app profile is 403', async () => {
  const admin = fakeAdmin({ tokenUser: { token: 'good', authId: 'a1' }, profile: null });
  const ctx = await authenticate(req('Bearer good'), admin);
  assert.equal(ctx.error.status, 403);
});

test('authenticate: valid token resolves the app profile', async () => {
  const admin = fakeAdmin({ tokenUser: { token: 'good', authId: 'a1' }, profile: { id: 'u1', name: 'Oliver', role: 'coach' } });
  const ctx = await authenticate(req('Bearer good'), admin);
  assert.equal(ctx.error, undefined);
  assert.deepEqual(ctx.user, { id: 'u1', name: 'Oliver', role: 'coach' });
});

// --- guards ------------------------------------------------------------------

test('requireAuth: answers 401 itself and returns null', async () => {
  const res = fakeRes();
  const ctx = await requireAuth(req(), res, fakeAdmin());
  assert.equal(ctx, null);
  assert.equal(res.statusCode, 401);
  assert.ok(res.payload.error);
});

test('requireAuth: lets a client through', async () => {
  const admin = fakeAdmin({ tokenUser: { token: 'good', authId: 'a2' }, profile: { id: 'u2', name: 'Klient', role: 'client' } });
  const res = fakeRes();
  const ctx = await requireAuth(req('Bearer good'), res, admin);
  assert.equal(res.statusCode, null);
  assert.equal(ctx.user.role, 'client');
});

test('requireCoach: a client gets 403', async () => {
  const admin = fakeAdmin({ tokenUser: { token: 'good', authId: 'a2' }, profile: { id: 'u2', name: 'Klient', role: 'client' } });
  const res = fakeRes();
  const ctx = await requireCoach(req('Bearer good'), res, admin);
  assert.equal(ctx, null);
  assert.equal(res.statusCode, 403);
});

test('requireCoach: a coach gets through', async () => {
  const admin = fakeAdmin({ tokenUser: { token: 'good', authId: 'a1' }, profile: { id: 'u1', name: 'Oliver', role: 'coach' } });
  const res = fakeRes();
  const ctx = await requireCoach(req('Bearer good'), res, admin);
  assert.equal(res.statusCode, null);
  assert.equal(ctx.user.role, 'coach');
});

// --- every endpoint is guarded ----------------------------------------------

const API_DIR = path.join(import.meta.dirname, '..', 'api');
const EXPECTED = {
  'invite.mjs': 'requireCoach',
  'update-client.mjs': 'requireCoach',
  'delete-media.mjs': 'requireCoach',
  'send-push.mjs': 'requireCoach',
  'presign-upload.mjs': 'requireAuth',
  'media-url.mjs': 'requireAuth',
  'push-subscribe.mjs': 'requireAuth',
  'process-checkin-background.mjs': 'requireAuth',
  'process-reply.mjs': 'requireAuth',
  'notify-message.mjs': 'requireAuth',
  'coach-profile.mjs': 'requireAuth',
};
// v27: the two login endpoints are public on purpose (they create the session).
const PUBLIC = ['auth-request-code.mjs', 'auth-verify-code.mjs'];

test('every serverless endpoint calls a guard before doing work', () => {
  const handlers = fs.readdirSync(API_DIR).filter(f => f.endsWith('.mjs'));
  assert.deepEqual(handlers.filter(f => !PUBLIC.includes(f)).sort(), Object.keys(EXPECTED).sort(),
    'new endpoint without an entry in EXPECTED — add the guard, then the entry');

  for (const [file, guard] of Object.entries(EXPECTED)) {
    const src = fs.readFileSync(path.join(API_DIR, file), 'utf8');
    assert.match(src, new RegExp(`await ${guard}\\(req, res\\)`), `${file} must await ${guard}`);
    assert.match(src, /if \(!ctx\) return;/, `${file} must bail out when the guard fails`);
  }
});

test('no endpoint builds its own service-role client any more', () => {
  for (const file of fs.readdirSync(API_DIR).filter(f => f.endsWith('.mjs'))) {
    const src = fs.readFileSync(path.join(API_DIR, file), 'utf8');
    assert.doesNotMatch(src, /createClient\(/, `${file} must take the client from _lib/auth.mjs`);
  }
});

test('push-subscribe writes to the caller, not to a userId from the body', () => {
  const src = fs.readFileSync(path.join(API_DIR, 'push-subscribe.mjs'), 'utf8');
  assert.match(src, /const userId = ctx\.user\.id/);
  assert.doesNotMatch(src, /const \{ userId, subscription \}/);
});

test('clients may not reach anything but their own notification path', () => {
  const checkin = fs.readFileSync(path.join(API_DIR, 'process-checkin-background.mjs'), 'utf8');
  assert.match(checkin, /ctx\.user\.role !== 'coach'/);
  assert.match(checkin, /ownsCheckin\(supabase, ctx\.user\.id, checkinId\)/);
  assert.match(checkin, /if \(!notifyOnly\)/);

  const reply = fs.readFileSync(path.join(API_DIR, 'process-reply.mjs'), 'utf8');
  assert.match(reply, /ctx\.user\.role !== 'coach'/);
  assert.match(reply, /replyFrom === 'coach'/);
  assert.match(reply, /ownsCheckin\(supabase, ctx\.user\.id, checkinId\)/);
});

test('notify-message: only the sender announces, content comes from the database', () => {
  const src = fs.readFileSync(path.join(API_DIR, 'notify-message.mjs'), 'utf8');
  assert.match(src, /from\('messages'\)\.select\('\*'\)\.eq\('id', messageId\)/, 'reads the message itself');
  assert.match(src, /message\.sender === 'client' && message\.client_id === ctx\.user\.id/, 'a client only for own messages');
  assert.match(src, /status\(403\)/);
  assert.doesNotMatch(src, /req\.body[\s\S]{0,40}(title|body|text|userId)/, 'no free text or recipient from the request');
});

// --- v20: no AI analysis anywhere -------------------------------------------

test('no endpoint talks to an AI provider any more', () => {
  for (const file of fs.readdirSync(API_DIR).filter(f => f.endsWith('.mjs'))) {
    const src = fs.readFileSync(path.join(API_DIR, file), 'utf8');
    assert.doesNotMatch(src, /api\.anthropic\.com|api\.openai\.com/, `${file} must not call an AI provider`);
    assert.doesNotMatch(src, /ANTHROPIC_API_KEY|OPENAI_API_KEY/, `${file} must not read an AI key`);
    assert.doesNotMatch(src, /ai_analysis|conversation_analysis/, `${file} must not write analysis fields`);
  }
  // The notification path itself has to survive all of that.
  const checkin = fs.readFileSync(path.join(API_DIR, 'process-checkin-background.mjs'), 'utf8');
  assert.match(checkin, /sendNotifications\(checkin, clientName, mediaType\)/);
  const reply = fs.readFileSync(path.join(API_DIR, 'process-reply.mjs'), 'utf8');
  assert.match(reply, /sendPushToUser\(/);
});

// --- frontend sends the token ------------------------------------------------

test('frontend calls /api/* only through authFetch', () => {
  const root = path.join(import.meta.dirname, '..', 'src');
  const files = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|jsx)$/.test(e.name)) files.push(p);
    }
  })(root);

  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    if (f.endsWith(path.join('utils', 'loginCode.js'))) {
      // The login helper may only reach the two public login endpoints.
      const urls = [...src.matchAll(/'(\/api\/[^']+)'/g)].map(m => m[1]).sort();
      assert.deepEqual(urls, ['/api/auth-request-code', '/api/auth-verify-code']);
      continue;
    }
    assert.doesNotMatch(src, /[^h]fetch\('\/api\//, `${f} calls /api without authFetch`);
  }

  const helper = fs.readFileSync(path.join(root, 'utils', 'authFetch.js'), 'utf8');
  assert.match(helper, /Authorization: `Bearer \$\{token\}`/);
  assert.match(helper, /getSession\(\)/);
});
