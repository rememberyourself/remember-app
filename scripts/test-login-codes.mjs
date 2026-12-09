// v27: rules for the mailed login codes. Run with: node --test scripts/test-login-codes.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_KEY ||= 'test-service-key';

const L = await import('../api/_lib/loginCodes.mjs');
const M = await import('../api/_lib/mailer.mjs');
const T = await import('../api/_lib/mailTemplates.mjs');

function memoryStore(clients = []) {
  const codes = [];
  const events = [];
  let id = 0;
  return {
    codes, events,
    async countEvents(kind, { emailHash, ipHash }, since) {
      return events.filter(e => e.kind === kind && e.at >= since
        && (emailHash ? e.emailHash === emailHash : e.ipHash === ipHash)).length;
    },
    async addEvent(kind, { emailHash, ipHash }) { events.push({ kind, emailHash, ipHash, at: Date.now() }); },
    async findClientByEmail(email) { return clients.find(c => c.email === email) || null; },
    async expireOpenCodes(email, now) {
      for (const c of codes) if (c.email === email && !c.used_at && Date.parse(c.expires_at) > now) c.expires_at = new Date(now).toISOString();
    },
    async insertCode(row) { codes.push({ id: String(++id), attempts: 0, used_at: null, ...row }); },
    async latestOpenCode(email) { return [...codes].reverse().find(c => c.email === email && !c.used_at) || null; },
    async addAttempt(row) { const c = codes.find(x => x.id === row.id); if (c && c.attempts === row.attempts) c.attempts++; },
    async markUsed(cid, now) { const c = codes.find(x => x.id === cid); if (!c || c.used_at) return false; c.used_at = new Date(now).toISOString(); return true; },
  };
}

const ANNA = { id: 'u1', name: 'Anna Test', email: 'anna@example.com', language: 'de', auth_user_id: 'a1' };

async function requestFor(store, email, ip = '1.1.1.1') {
  const sent = [];
  const r = await L.requestCode(store, { email, ip }, async (client, code) => { sent.push({ client, code }); });
  return { r, sent };
}

test('code request: invited address gets a 6-digit code, stored only as hash', async () => {
  const store = memoryStore([ANNA]);
  const { r, sent } = await requestFor(store, ' Anna@Example.com ');
  assert.equal(r.status, 'ok');
  assert.equal(sent.length, 1);
  assert.match(sent[0].code, /^\d{6}$/);
  assert.equal(store.codes.length, 1);
  assert.notEqual(store.codes[0].code_hash, sent[0].code);
  assert.ok(!JSON.stringify(store.codes).includes(sent[0].code), 'plain code never stored');
  const ttl = Date.parse(store.codes[0].expires_at) - Date.now();
  assert.ok(ttl > 9.9 * 60000 && ttl <= 10 * 60000, '10 minutes');
});

test('code request: unknown or invalid address gets the same answer and no mail', async () => {
  const store = memoryStore([ANNA]);
  for (const email of ['nobody@example.com', 'not-an-email', '']) {
    const { r, sent } = await requestFor(store, email);
    assert.equal(r.status, 'ok');
    assert.equal(sent.length, 0);
  }
  assert.equal(store.codes.length, 0);
});

test('verify: wrong code fails, right code logs in once', async () => {
  const store = memoryStore([ANNA]);
  const { sent } = await requestFor(store, ANNA.email);
  const code = sent[0].code;
  const wrong = code === '000000' ? '111111' : '000000';
  assert.equal((await L.verifyCode(store, { email: ANNA.email, code: wrong, ip: '1.1.1.1' })).status, 'invalid');
  const ok = await L.verifyCode(store, { email: ANNA.email, code, ip: '1.1.1.1' });
  assert.equal(ok.status, 'ok');
  assert.equal(ok.client.id, 'u1');
  assert.equal((await L.verifyCode(store, { email: ANNA.email, code, ip: '1.1.1.1' })).status, 'invalid', 'single use');
});

test('verify: expired code fails', async () => {
  const store = memoryStore([ANNA]);
  const { sent } = await requestFor(store, ANNA.email);
  const later = Date.now() + 10 * 60000 + 1000;
  assert.equal((await L.verifyCode(store, { email: ANNA.email, code: sent[0].code, ip: '1.1.1.1' }, later)).status, 'invalid');
});

test('verify: after 5 wrong guesses even the right code is dead', async () => {
  const store = memoryStore([ANNA]);
  const { sent } = await requestFor(store, ANNA.email);
  const code = sent[0].code;
  const wrong = code === '999999' ? '888888' : '999999';
  for (let i = 0; i < 5; i++) await L.verifyCode(store, { email: ANNA.email, code: wrong, ip: `2.2.2.${i}` });
  assert.equal(store.codes[0].attempts, 5);
  assert.equal((await L.verifyCode(store, { email: ANNA.email, code, ip: '3.3.3.3' })).status, 'invalid');
});

test('verify: a new code replaces the old one', async () => {
  const store = memoryStore([ANNA]);
  const first = (await requestFor(store, ANNA.email)).sent[0].code;
  const second = (await requestFor(store, ANNA.email)).sent[0].code;
  if (first !== second) {
    assert.equal((await L.verifyCode(store, { email: ANNA.email, code: first, ip: '1.1.1.1' })).status, 'invalid');
  }
  assert.equal((await L.verifyCode(store, { email: ANNA.email, code: second, ip: '1.1.1.1' })).status, 'ok');
});

test('rate limit: 3 requests per address in 15 minutes, 10 per IP and hour', async () => {
  const store = memoryStore([ANNA]);
  for (let i = 0; i < 3; i++) assert.equal((await requestFor(store, ANNA.email, `9.9.9.${i}`)).r.status, 'ok');
  const fourth = await requestFor(store, ANNA.email, '9.9.9.99');
  assert.equal(fourth.r.status, 'rate_limited');
  assert.equal(fourth.sent.length, 0);

  const store2 = memoryStore([ANNA]);
  for (let i = 0; i < 10; i++) await requestFor(store2, `x${i}@example.com`, '5.5.5.5');
  assert.equal((await requestFor(store2, ANNA.email, '5.5.5.5')).r.status, 'rate_limited');
  // Same answer for unknown addresses: rate limiting reveals nothing either.
  assert.equal((await requestFor(store2, 'nobody@example.com', '5.5.5.5')).r.status, 'rate_limited');
});

test('rate limit: failed verifications per IP and per address', async () => {
  const store = memoryStore([ANNA]);
  for (let i = 0; i < 20; i++) await L.verifyCode(store, { email: `y${i}@example.com`, code: '123456', ip: '7.7.7.7' });
  assert.equal((await L.verifyCode(store, { email: ANNA.email, code: '123456', ip: '7.7.7.7' })).status, 'rate_limited');

  const store2 = memoryStore([ANNA]);
  for (let i = 0; i < 10; i++) await L.verifyCode(store2, { email: ANNA.email, code: '123456', ip: `8.8.8.${i}` });
  assert.equal((await L.verifyCode(store2, { email: ANNA.email, code: '123456', ip: '8.8.9.9' })).status, 'rate_limited');
});

test('malformed codes are rejected without touching a stored code', async () => {
  const store = memoryStore([ANNA]);
  await requestFor(store, ANNA.email);
  for (const code of ['12345', '1234567', 'abcdef', '']) {
    assert.equal((await L.verifyCode(store, { email: ANNA.email, code, ip: '1.1.1.1' })).status, 'invalid');
  }
  assert.equal(store.codes[0].attempts, 0);
});

test('mail: welcome text is the template, placeholders filled, coaching signature', () => {
  const mail = M.composeMail('welcome', { language: 'de', firstName: 'Anna', code: '424242', to: 'anna@example.com' });
  assert.equal(mail.subject, 'Willkommen in der Remember App');
  assert.match(mail.text, /^Hallo Anna\n/);
  assert.match(mail.text, /424242\n\(gilt 10 Minuten\)/);
  assert.match(mail.text, /Öffne https:\/\/\S+ auf deinem iPhone/);
  assert.match(mail.text, /REMEMBER YOURSELF\n\+41 79 209 81 68 · www\.rememberyourself\.ch/);
  assert.doesNotMatch(mail.text + mail.html, /\{Vorname\}|\{CODE\}|\{APP-LINK\}|\*\*/);
  assert.match(mail.html, /<ol[^>]*>/);
  assert.match(mail.html, /<b>REMEMBER YOURSELF<\/b>/);
  const en = M.composeMail('welcome', { language: 'en', firstName: 'Anna', code: '424242', to: 'a@b.ch' });
  assert.equal(en.subject, 'Welcome to the Remember App');
});

test('mail texts: no dashes, no "quiet", no "help"', () => {
  for (const kind of Object.values(T.TEMPLATES)) {
    for (const tpl of Object.values(kind)) {
      const all = tpl.subject + tpl.body;
      assert.doesNotMatch(all, /[–—]/, 'no dashes');
      assert.doesNotMatch(all, /\bquiet|\bhelp/i);
    }
  }
});

test('mime: headers and base64 bodies', () => {
  const mime = M.buildMime({ to: 'a@b.ch', subject: 'Grüezi', text: 'ä', html: '<p>ä</p>' });
  assert.match(mime, /^From: Oliver Rust <yes@oliverrust\.ch>\r\nTo: a@b\.ch\r\nSubject: =\?UTF-8\?B\?/);
  assert.match(mime, /multipart\/alternative/);
});

test('no plain or legacy password in the invite any more', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'api', 'invite.mjs'), 'utf8');
  assert.doesNotMatch(src, /password\s*:/);
  assert.match(src, /email_confirm: true/);
});

test('the mailer refuses a token that can do more than send', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'api', '_lib', 'mailer.mjs'), 'utf8');
  assert.match(src, /scopes\.length !== 1 \|\| scopes\[0\] !== SEND_SCOPE/);
});
