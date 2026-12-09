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
  const mail = M.composeMail('welcome', { language: 'de', firstName: 'Anna', to: 'anna@example.com', program: 'THE RETURN' });
  assert.equal(mail.subject, 'Willkommen in der Remember App');
  assert.match(mail.text, /^Hallo Anna\n/);
  assert.match(mail.text, /\nRemember App öffnen: https:\/\/\S+\n/);
  assert.match(mail.text, /iPhone \(Safari\)/);
  assert.match(mail.text, /Android \(Chrome\)/);
  assert.match(mail.text, /etwa 3 bis 5 Minuten/);
  assert.match(mail.text, /3 bis 5 Minuten, Montag bis Freitag/);
  assert.match(mail.text, /gleich nach deiner Praxis/);
  assert.match(mail.text, /ein bis zwei Minuten reichen/);
  assert.match(mail.text, /REMEMBER YOURSELF\n\+41 79 209 81 68 · www\.rememberyourself\.ch/);
  assert.doesNotMatch(mail.text + mail.html, /\{Vorname\}|\{CODE\}|\{APP-LINK\}|\*\*|\[\[/);
  assert.match(mail.html, /<ol[^>]*>/);
  assert.match(mail.html, /<b>REMEMBER YOURSELF<\/b>/);
  const en = M.composeMail('welcome', { language: 'en', firstName: 'Anna', to: 'a@b.ch', program: 'THE RETURN' });
  assert.equal(en.subject, 'Welcome to the Remember app');
  assert.match(en.text, /^Hi Anna\n/);
  assert.match(en.text, /\nOpen the Remember app: https:\/\/\S+\n/);
  assert.match(en.text, /\n {3}- iPhone \(Safari\): tap «Share», then «Add to Home Screen»\.\n {3}- Android \(Chrome\): tap the menu «⋮», then «Add to Home screen» or «Install app»\.\n/);
  // the two phone lines sit as a list inside step 2
  assert.match(en.html, /<li[^>]*>Add the app to your home screen:\n<ul[^>]*>\n<li[^>]*>iPhone \(Safari\)[^<]*<\/li>\n<li[^>]*>Android \(Chrome\)[^<]*<\/li>\n<\/ul>\n<\/li>/);
});

const APP = M.appUrl();
const BUTTON_LABEL = { de: 'Remember App öffnen', en: 'Open the Remember app' };

for (const language of ['de', 'en']) {
  for (const program of T.PROGRAMS) {
    test(`mail: welcome ${language} / ${program} has a button to the app and no code`, () => {
      // even if a caller still passes a code, the welcome mail must not carry it
      const mail = M.composeMail('welcome', { language, firstName: 'Anna', code: '424242', to: 'a@b.ch', program });
      const all = mail.subject + mail.text + mail.html;
      assert.doesNotMatch(all, /424242|(?<![#\w])\d{6}\b/, 'no code');
      assert.doesNotMatch(all, /\{[^}\s]*\}|\[\[|\]\]|\*\*/, 'no placeholder or markup left');
      assert.doesNotMatch(mail.html, /letter-spacing: 6px/, 'no big code box');
      assert.doesNotMatch(mail.text, /(code|Code)[^.\n]*(first login|ersten Login)|gilt 10 Minuten|Valid for 10 minutes/);
      // HTML button with the app link, plain text keeps the link as text
      const label = BUTTON_LABEL[language];
      assert.ok(mail.html.includes(`<a href="${APP}" style="display: inline-block;`), 'button links to the app');
      assert.ok(mail.html.includes(`>${label}</a>`), 'button label');
      assert.ok(mail.text.includes(`${label}: ${APP}\n`), 'text link fallback');
      assert.match(mail.text, /iPhone \(Safari\)/);
      assert.match(mail.text, /Android \(Chrome\)/);
    });
  }
}

for (const language of ['de', 'en']) {
  test(`mail: code mail ${language} is short, code big, 10 minutes, ignore hint`, () => {
    const mail = M.composeMail('code', { language, firstName: 'Anna', code: '424242', to: 'a@b.ch' });
    const expect = language === 'en'
      ? { subject: 'Your Remember login code', valid: 'Valid for 10 minutes.', ignore: "If you didn't ask for this code, you can ignore this email." }
      : { subject: 'Dein Login-Code für Remember', valid: 'Gültig für 10 Minuten.', ignore: 'Hast du diesen Code nicht angefordert, kannst du diese Mail einfach ignorieren.' };
    assert.equal(mail.subject, expect.subject);
    assert.ok(mail.text.includes(`\n424242\n${expect.valid}\n`));
    assert.ok(mail.text.includes(expect.ignore));
    assert.match(mail.html, /<span style="font-size: 26px; letter-spacing: 6px; font-weight: bold;">424242<\/span>/);
    assert.ok(mail.text.split('\n').length <= 14, 'short');
    assert.doesNotMatch(mail.text + mail.html, /\{[^}\s]*\}|\*\*/);
    assert.throws(() => M.composeMail('code', { language, firstName: 'Anna', to: 'a@b.ch' }), /without a code/);
  });
}

const EXPECTED_LINES = {
  de: {
    'THE RETURN': 'Ich lese jeden Check-in und antworte dir mehrmals pro Woche, per Video, Sprachnachricht oder Text.',
    'THE RETURN INTENSIVE': 'Ich lese jeden Check-in, und du bekommst an jedem Werktag innert 24 Stunden eine Sprachnachricht von mir.',
    'THE ANCHOR': 'Ich lese jeden Check-in und antworte, wenn es etwas zu spiegeln gibt. Zwischen unseren monatlichen Sessions erreichst du mich hier.',
  },
  en: {
    'THE RETURN': 'I read every check-in and reply several times a week, by video, voice note or text.',
    'THE RETURN INTENSIVE': "I read every check-in, and you'll get a voice reply from me within 24 hours, every weekday.",
    'THE ANCHOR': "I read every check-in and reply when there's something to mirror back. Between our monthly sessions, this is where you reach me.",
  },
};
const MESSAGES_LINE = { de: 'Unter «Messages» kannst du mir auch zwischendurch schreiben.', en: 'You can also write to me anytime under «Messages».' };

for (const language of ['de', 'en']) {
  for (const program of T.PROGRAMS) {
    test(`mail: welcome ${language} / ${program} has the right reply line and no placeholders`, () => {
      const mail = M.composeMail('welcome', { language, firstName: 'Anna', code: '424242', to: 'a@b.ch', program });
      const line = EXPECTED_LINES[language][program];
      assert.ok(mail.text.includes(`${line}\n${MESSAGES_LINE[language]}`), 'reply line before the Messages line');
      assert.ok(mail.html.includes(line.replace(/'/g, '&#39;')) || mail.html.includes(line), 'reply line in html');
      // exactly one programme line, none of the other two
      for (const other of T.PROGRAMS.filter((p) => p !== program)) {
        assert.ok(!mail.text.includes(EXPECTED_LINES[language][other]), `no ${other} line`);
      }
      assert.doesNotMatch(mail.subject + mail.text + mail.html, /\{[^}\s]*\}|\*\*|PROGRAM|first name/);
      assert.doesNotMatch(mail.text, /[–—]|\bquiet|\bhelp/i);
    });
  }
}

test('mail: welcome without a valid programme is refused, code mail needs none', () => {
  for (const program of [undefined, '', 'the return', 'THE RETURN ', 'OTHER']) {
    assert.throws(() => M.composeMail('welcome', { language: 'en', firstName: 'A', code: '1', to: 'a@b.ch', program }));
  }
  const code = M.composeMail('code', { language: 'en', firstName: 'A', code: '424242', to: 'a@b.ch' });
  assert.doesNotMatch(code.text, /\{/);
});

test('invite: no login code is made, the welcome mail goes out without one', async () => {
  // Stub every network call: Supabase (auth + REST) and Gmail. Any call to
  // login_codes / auth_events would be a code being made at invite time.
  process.env.GMAIL_SENDONLY_CLIENT_ID = 'test-id';
  process.env.GMAIL_SENDONLY_CLIENT_SECRET = 'test-secret';
  process.env.GMAIL_SENDONLY_REFRESH_TOKEN = 'test-refresh';
  const calls = [];
  const sent = [];
  const realFetch = globalThis.fetch;
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input?.url || input);
    const method = (init.method || 'GET').toUpperCase();
    const accept = String(new Headers(init.headers || {}).get('accept') || '');
    calls.push(`${method} ${url}`);
    if (url.endsWith('/auth/v1/user')) return json({ id: 'coach-auth', aud: 'authenticated', email: 'coach@example.com' });
    if (url.includes('/auth/v1/admin/users') && method === 'POST') {
      const body = JSON.parse(init.body);
      return json({ id: `auth-${body.email}`, aud: 'authenticated', email: body.email });
    }
    if (url.includes('/rest/v1/users') && method === 'GET') {
      if (url.includes('auth_user_id=eq.coach-auth')) return json({ id: 'coach-row', name: 'Coach', role: 'coach' });
      return json(accept.includes('vnd.pgrst.object') ? null : []);
    }
    if (url.includes('/rest/v1/users') && method === 'POST') return json({ id: 'new-client' }, 201);
    if (url.startsWith('https://oauth2.googleapis.com/token')) return json({ access_token: 'at', scope: 'https://www.googleapis.com/auth/gmail.send' });
    if (url.startsWith('https://gmail.googleapis.com/')) { sent.push(JSON.parse(init.body).raw); return json({ id: 'm1' }); }
    throw new Error(`unexpected fetch ${method} ${url}`);
  };
  try {
    const { default: invite } = await import('../api/invite.mjs');
    for (const language of ['en', 'de']) {
      const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
      await invite({ method: 'POST', headers: { authorization: 'Bearer coach-token' },
        body: { name: 'Anna Test', email: `anna-${language}@example.com`, language, program: 'THE RETURN' } }, res);
      assert.equal(res.code, 200, JSON.stringify(res.body));
      assert.equal(res.body.mailSent, true);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.ok(calls.some((c) => c.includes('/rest/v1/users')), 'stub was used');
  assert.ok(!calls.some((c) => /login_codes|auth_events/.test(c)), `no code stored: ${calls.join(', ')}`);
  assert.equal(sent.length, 2);
  for (const raw of sent) {
    const mime = Buffer.from(raw, 'base64url').toString('utf8');
    const parts = [...mime.matchAll(/base64\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n--/g)].map((m) => Buffer.from(m[1].replace(/\r\n/g, ''), 'base64').toString('utf8'));
    assert.equal(parts.length, 2, 'text + html');
    for (const part of parts) {
      assert.ok(part.includes(APP), 'app link');
      assert.doesNotMatch(part, /(?<![#\w])\d{6}\b|\{CODE\}/, 'no code');
    }
  }
});

test('invite: programme is checked against the three values before anything is created', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'api', 'invite.mjs'), 'utf8');
  const check = src.indexOf('if (!isProgram(program))');
  assert.ok(check > 0, 'server checks the programme');
  assert.ok(check < src.indexOf('createUser('), 'before the auth user is created');
  assert.match(src, /composeMail\('welcome', \{[^}]*program \}\)/);
  assert.doesNotMatch(src, /issueCode|supabaseStore/, 'no code made at invite time');
  assert.match(src, /rawLanguage === 'de' \? 'de' : 'en'/, 'English is the default');
  assert.doesNotMatch(src, /insert\(\{[^}]*program/, 'programme is not stored');
  assert.deepEqual(T.PROGRAMS, ['THE RETURN', 'THE RETURN INTENSIVE', 'THE ANCHOR']);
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
