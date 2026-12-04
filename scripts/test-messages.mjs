// v22 (04.12.2026): messages without a check-in + three direct write buttons.
// v23 (04.12.2026): messages moved into the chat; the v22 message UI is gone,
// the v22 rows stay in checkins but are never loaded as check-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isMessage, onlyCheckins, startedByCoach, computeStreak } from '../src/utils/checkinKinds.js';
import { COMPOSE_TYPES } from '../src/utils/composeTypes.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

// --- A message is never a check-in ------------------------------------------

const TODAY = new Date('2026-12-04T09:00:00Z');
const checkin = (date) => ({ kind: 'checkin', date });
const message = (date, startedBy = 'client') => ({ kind: 'message', startedBy, date });

test('streak counts check-ins only: a message never starts or extends it', () => {
  assert.equal(computeStreak([message('2026-12-04'), message('2026-12-03')], TODAY), 0);
  // 2 days of check-ins, a message bridging the gap on the 2nd does not extend it.
  const list = [checkin('2026-12-04'), checkin('2026-12-03'), message('2026-12-02'), checkin('2026-12-01')];
  assert.equal(computeStreak(list, TODAY), 2);
  // Rows straight from the DB (no kind yet, or kind column) still count as check-ins.
  assert.equal(computeStreak([{ date: '2026-12-04' }, { date: '2026-12-03' }], TODAY), 2);
});

test('onlyCheckins drops messages and keeps order; kind defaults to checkin', () => {
  const list = [message('2026-12-04'), checkin('2026-12-03'), { date: '2026-12-02' }, message('2026-12-01', 'coach')];
  assert.deepEqual(onlyCheckins(list).map(c => c.date), ['2026-12-03', '2026-12-02']);
  assert.equal(onlyCheckins(null).length, 0);
  assert.ok(isMessage({ kind: 'message' }));
  assert.ok(!isMessage({}));
  assert.ok(startedByCoach({ kind: 'message', startedBy: 'coach' }));
  assert.ok(startedByCoach({ kind: 'message', started_by: 'coach' }), 'raw DB rows too');
  assert.ok(!startedByCoach({ kind: 'checkin', startedBy: 'coach' }));
});

test('every place that counts check-ins filters messages out', () => {
  const api = read('../src/utils/api.js');
  const clients = api.slice(api.indexOf('export async function getClients'), api.indexOf('export async function getClientDetail'));
  assert.match(clients, /select\('date, kind,/, 'kind must be loaded to filter');
  assert.match(clients, /const realCheckins = onlyCheckins\(userCheckins\)/);
  assert.match(clients, /lastCheckin: realCheckins\[0\]/);
  assert.match(clients, /totalCheckins: realCheckins\.length/);
  assert.match(clients, /computeStreak\(realCheckins\)/);
  const detail = api.slice(api.indexOf('export async function getClientDetail'), api.indexOf('export async function createInvite'));
  assert.match(detail, /computeStreak\(checkinRows\)/);

  // No hand-rolled streak loop left anywhere — it would count messages.
  for (const f of ['../src/utils/api.js', '../src/pages/ClientDashboard.jsx', '../src/pages/ClientDetail.jsx', '../src/pages/CheckInHistory.jsx']) {
    assert.doesNotMatch(read(f), /i < 365/, `${f}: streak must come from computeStreak`);
  }

  const dash = read('../src/pages/ClientDashboard.jsx');
  assert.match(dash, /const real = onlyCheckins\(data\);\s*setCheckins\(real\);\s*setStreak\(computeStreak\(real\)\)/,
    'dashboard: streak, "checked in today" and "last check-in" from real check-ins');

  const coach = read('../src/pages/ClientDetail.jsx');
  assert.match(coach, /const realCheckins = onlyCheckins\(client\.checkins\)/);
  assert.match(coach, /const chartData = \[\.\.\.realCheckins\]/);
  assert.match(coach, /const practiceData = \[\.\.\.realCheckins\]/);
  assert.match(coach, /\{realCheckins\.length\} check-ins/);
  assert.match(coach, /Latest Check-in · \{formatDate\(realCheckins\[0\]/);
  assert.doesNotMatch(coach, /client\.checkins\?\.(length|filter|\[0\])/, 'no unfiltered count/statistic on the coach page');

  const hist = read('../src/pages/CheckInHistory.jsx');
  assert.match(hist, /const chartData = \[\.\.\.onlyCheckins\(checkins\)\]/);
});

test('v23: old v22 message rows are never loaded as check-ins or counted twice', () => {
  const api = read('../src/utils/api.js');
  const fnBody = (name, next) => api.slice(api.indexOf(`export async function ${name}`), api.indexOf(next));
  for (const [name, next] of [
    ['getCheckins', 'export async function createCheckin'],
    ['getClients', 'export async function getClientDetail'],
    ['getClientDetail', 'export async function createInvite'],
    ['getUnreadResponseCount', 'export async function markResponsesSeen'],
    ['getUnreviewedCheckinCount', '// Apply a count'],
  ]) {
    assert.match(fnBody(name, next), /\.neq\('kind', 'message'\)/, `${name} must leave v22 message rows out`);
  }
  const badge = read('../api/_lib/badge.mjs');
  assert.equal((badge.match(/\.neq\('kind', 'message'\)/g) || []).length, 2, 'server badge: client and coach count');
});

test('v23: createMessage and every v22 message entry point are gone', () => {
  const api = read('../src/utils/api.js');
  assert.doesNotMatch(api, /export async function createMessage/);
  assert.doesNotMatch(api, /kind: 'message'/, 'the app never writes a v22 message row');
  const coach = read('../src/pages/ClientDetail.jsx');
  assert.doesNotMatch(coach, /Neue Nachricht|data-kind="message"|isMessage\(/);
  for (const f of ['../src/pages/ClientDashboard.jsx', '../src/pages/CheckInHistory.jsx']) {
    const src = read(f);
    assert.doesNotMatch(src, /MessageToCoach|Message to Oliver|data-kind="message"|New message from your coach/, f);
  }
  assert.throws(() => read('../src/components/MessageToCoach.jsx'), /ENOENT/);
});

test('notification for a client message: no scales, a preview instead', async () => {
  process.env.SUPABASE_URL ||= 'http://127.0.0.1:9';
  process.env.SUPABASE_SERVICE_KEY ||= 'test';
  const { messageNotification } = await import('../api/process-checkin-background.mjs');
  const t = messageNotification({ kind: 'message', media_type: 'text', text_note: 'Kurze Frage zu morgen' }, 'Test');
  assert.equal(t.push.title, '✉️ Message from Test');
  assert.equal(t.push.body, 'Kurze Frage zu morgen');
  assert.equal(t.push.url, '/coach');
  assert.equal(t.telegram, undefined, 'v25: messages announce by push only, no Telegram');
  assert.doesNotMatch(t.push.body, /Heart|Mind|Presence/);
  assert.equal(messageNotification({ media_type: 'video' }, 'X').push.body, '🎥 Video message');
  assert.equal(messageNotification({ media_type: 'audio' }, 'X').push.body, '🎙 Voice message');
  const src = read('../api/process-checkin-background.mjs');
  assert.match(src, /checkin\.started_by === 'coach'[\s\S]{0,120}status: 'skipped'/, 'no self-notification for coach messages');
});

// --- Three direct buttons ----------------------------------------------------

test('three direct buttons: Video · Voice · Text (v25: words, no emoji)', () => {
  assert.deepEqual(COMPOSE_TYPES.map(t => t.label), ['Video', 'Voice', 'Text']);
  assert.deepEqual(COMPOSE_TYPES.map(t => t.type), ['video', 'audio', 'text']);
  const btn = read('../src/components/ComposeButtons.jsx');
  assert.match(btn, /COMPOSE_TYPES\.map/);
  assert.match(btn, /onPick\(opt\.type\)/, 'one tap = the chosen mode');
});

test('the single «Nachricht schreiben» button is gone; every check-in thread shows the three buttons', () => {
  const coach = read('../src/pages/ClientDetail.jsx');
  assert.doesNotMatch(coach, /Nachricht schreiben/);
  assert.doesNotMatch(coach, />\s*Antworten\s*</, 'the extra «Antworten» step is gone too');
  // CoachThread renders the buttons whenever no composer is open — with or
  // without a first answer, i.e. also after coach and client both wrote.
  const thread = coach.slice(coach.indexOf('function CoachThread'), coach.indexOf('// ===== Resources Tab'));
  assert.match(thread, /openType \? \([\s\S]*<MessageComposer[\s\S]*\) : \([\s\S]*<ComposeButtons/);
  assert.doesNotMatch(thread, /canCoachReply|lastFrom|replies\[replies\.length - 1\]/, 'no gate on who wrote last');
  assert.match(thread, /initialType=\{openType\}/);
  // Since v23 only check-ins have a thread (messages are in the chat).
  assert.equal((coach.match(/<CoachThread /g) || []).length, 1);

  // v25: the start page card opens the thread in History instead of carrying
  // its own buttons (scripts/test-home.mjs).
  for (const f of ['../src/pages/CheckInHistory.jsx']) {
    const src = read(f);
    assert.match(src, /<ComposeButtons /, `${f}: client thread uses the three buttons`);
    assert.match(src, /initialType=\{/, `${f}: a tap opens the composer in that mode`);
    assert.doesNotMatch(src, />\s*Reply( to your coach)?\s*<\/button>/, `${f}: no single reply button any more`);
  }
});

test('composer opens recording-ready and switches the camera off when closed', () => {
  const src = read('../src/components/MessageComposer.jsx');
  assert.match(src, /useState\(initialType/);
  assert.match(src, /startMediaRecording\(/);
  assert.match(src, /openCamera\(\)/);
  assert.match(src, /streamRef\.current === stream[\s\S]{0,80}getTracks\(\)\.forEach\(t => t\.stop\(\)\)/, 'preview stream stopped on cleanup');
  assert.match(src, /r\.state === 'recording'\) r\.stop\(\)/, 'closing mid-recording stops the recorder');
});

// --- Migration 005 -----------------------------------------------------------

test('migration 005 is additive and guards client inserts', () => {
  const sql = read('../supabase/migrations/005_messages.sql');
  assert.match(sql, /ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'checkin'/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS started_by text NOT NULL DEFAULT 'client'/);
  assert.doesNotMatch(sql, /DROP (TABLE|COLUMN|POLICY)/i, 'migrations must stay additive');
  assert.doesNotMatch(sql, /^\s*(UPDATE|DELETE|TRUNCATE)\b/im, 'no existing row is rewritten');
  assert.match(sql, /NEW\.started_by IS DISTINCT FROM 'client'/);
  assert.match(sql, /NEW\.coach_response IS NOT NULL/);
  assert.match(sql, /BEFORE INSERT ON public\.checkins/);
  const schema = read('../supabase/migrations/000_remember_schema.sql');
  assert.match(schema, /kind\s+text NOT NULL DEFAULT 'checkin'/);
  assert.match(schema, /started_by\s+text NOT NULL DEFAULT 'client'/);
  assert.match(schema, /CREATE TRIGGER guard_checkins_insert/);
});
