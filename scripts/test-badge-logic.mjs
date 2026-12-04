// Unit tests for the badge path. Run with: node --test scripts/test-badge-logic.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { countUnreadResponses, buildPushPayload } from '../api/_lib/badge.mjs';

test('countUnreadResponses: counts only responses newer than last_seen', () => {
  const checkins = [
    { coach_response: { timestamp: '2026-11-30T10:00:00Z' } },
    { coach_response: { timestamp: '2026-12-01T10:00:00Z' } },
    { coach_response: { timestamp: '2026-12-01T12:00:00Z' } },
  ];
  assert.equal(countUnreadResponses(checkins, '2026-12-01T09:00:00Z'), 2);
  assert.equal(countUnreadResponses(checkins, '2026-12-01T13:00:00Z'), 0);
});

test('countUnreadResponses: null last_seen counts everything', () => {
  const checkins = [{ coach_response: { timestamp: '2026-01-01T00:00:00Z' } }];
  assert.equal(countUnreadResponses(checkins, null), 1);
  assert.equal(countUnreadResponses(checkins, undefined), 1);
});

test('countUnreadResponses: ignores malformed responses', () => {
  const checkins = [
    { coach_response: null },
    { coach_response: {} },
    { coach_response: { timestamp: 'not-a-date' } },
    {},
  ];
  assert.equal(countUnreadResponses(checkins, null), 0);
  assert.equal(countUnreadResponses([], null), 0);
  assert.equal(countUnreadResponses(null, null), 0);
});

test('buildPushPayload: includes badge only when it is a usable integer', () => {
  assert.equal(buildPushPayload({ badge: 3 }).badge, 3);
  assert.equal(buildPushPayload({ badge: 0 }).badge, 0); // explicit clear
  assert.ok(!('badge' in buildPushPayload({ badge: null })));
  assert.ok(!('badge' in buildPushPayload({ badge: undefined })));
  assert.ok(!('badge' in buildPushPayload({ badge: NaN })));
  assert.ok(!('badge' in buildPushPayload({ badge: -1 })));
  assert.ok(!('badge' in buildPushPayload({ badge: 2.5 })));
});

test('buildPushPayload: defaults', () => {
  const p = buildPushPayload({});
  assert.equal(p.title, 'Remember');
  assert.equal(p.url, '/dashboard');
  assert.ok(p.body.length > 0);
});

// The SW runs in its own global scope and can't be imported directly —
// assert the shipped source still contains the badge-critical pieces.
test('sw.js: push handler shows a notification and sets the badge', () => {
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.match(sw, /addEventListener\('push'/);
  assert.match(sw, /showNotification/, 'iOS revokes silent push subscriptions — must always show a notification');
  assert.match(sw, /setAppBadge\(count\)/, 'badge from payload must be applied');
  assert.match(sw, /getNotifications\(\)/, 'fallback to notification count must exist');
  assert.match(sw, /clearAppBadge/, 'badge must be clearable');
});

test('sw.js cache version and footer version stay in lockstep', () => {
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  const footer = readFileSync(new URL('../src/components/Footer.jsx', import.meta.url), 'utf8');
  const swVersion = sw.match(/remember-(v\d+)/)?.[1];
  const footerVersion = footer.match(/>(v\d+)</)?.[1];
  assert.ok(swVersion, 'sw.js must carry a remember-vN cache name');
  assert.equal(footerVersion, swVersion, 'footer version must match the sw cache version');
});

// ===== Coach read state (02.12.2026) =====
// The coach badge used to count check-ins without a coach_response, so it only
// cleared when the coach ANSWERED. These tests pin the new rule: it counts
// check-ins the coach has not opened (checkins.coach_seen_at IS NULL).

test('badge.mjs: coach count is based on coach_seen_at, not coach_response', () => {
  const src = readFileSync(new URL('../api/_lib/badge.mjs', import.meta.url), 'utf8');
  const coachBlock = src.slice(src.indexOf("user.role === 'coach'"));
  assert.match(coachBlock, /\.is\('coach_seen_at', null\)/, 'coach badge must count unseen check-ins');
  assert.doesNotMatch(coachBlock, /\.is\('coach_response', null\)/, 'answering must not be the read signal');
});

test('api.js: coach badge counts unseen, and opening a client marks them read', () => {
  const src = readFileSync(new URL('../src/utils/api.js', import.meta.url), 'utf8');
  const counter = src.slice(src.indexOf('export async function getUnreviewedCheckinCount'));
  assert.match(counter.slice(0, 600), /\.is\('coach_seen_at', null\)/);
  assert.match(src, /export async function markClientCheckinsSeen/);
  const marker = src.slice(src.indexOf('export async function markClientCheckinsSeen'));
  assert.match(marker.slice(0, 700), /\.update\(\{ coach_seen_at/);
  assert.match(marker.slice(0, 700), /\.eq\('user_id', clientId\)/, 'must only touch that client');
  assert.match(src, /export async function refreshCoachBadge/);
  // Answering also counts as having read it.
  const respond = src.slice(src.indexOf('export async function submitCoachResponse'));
  assert.match(respond.slice(0, 900), /coach_response: coachResponse, coach_seen_at:/);
});

test('CoachDashboard: red dot comes from unseenCount', () => {
  const src = readFileSync(new URL('../src/pages/CoachDashboard.jsx', import.meta.url), 'utf8');
  assert.match(src, /client\.unseenCount > 0/);
  assert.doesNotMatch(src, /client\.hasNewCheckins &&/, 'hasNewCheckins was the unresponded flag');
});

test('ClientDetail: the reply area is visible without any toggle', () => {
  const src = readFileSync(new URL('../src/pages/ClientDetail.jsx', import.meta.url), 'utf8');
  assert.ok(src.indexOf('Coach Response Thread — always visible') > 0, 'the reply block must exist');
  // v20 removed the Details toggle together with the analysis panels that were
  // the only thing behind it — nothing on a check-in card may hide again.
  assert.doesNotMatch(src, /isExpanded/, 'no collapsible section on the check-in card');
  assert.doesNotMatch(src, /expandedCheckin/, 'no expand state either');
  // Opening a client marks their check-ins read.
  assert.match(src, /markClientCheckinsSeen\(id\)/);
});

// --- v20: AI analysis gone from the frontend --------------------------------

test('no AI analysis panel, trigger or error text in the app', () => {
  for (const f of ['../src/pages/ClientDetail.jsx', '../src/pages/ClientDashboard.jsx',
                   '../src/pages/CheckInHistory.jsx', '../src/utils/api.js']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /AIAnalysisDisplay|ConversationAnalysisDisplay/, `${f}: panel gone`);
    assert.doesNotMatch(src, /triggerAIAnalysis|triggerConversationAnalysis/, `${f}: trigger gone`);
    assert.doesNotMatch(src, /AI Analysis|Retry analysis|Analysis failed/, `${f}: no analysis text`);
    assert.doesNotMatch(src, /reAnalyze/, `${f}: no re-analysis request`);
  }
  // The one remaining call to the endpoint must stay a pure notification.
  const api = readFileSync(new URL('../src/utils/api.js', import.meta.url), 'utf8');
  const call = api.slice(api.indexOf("authFetch('/api/process-checkin-background'"));
  assert.match(call.slice(0, 200), /notifyOnly: true/, 'check-in only ever notifies');
});

// --- v20: video aspect ratio -------------------------------------------------

test('recording never pins width AND height (that is what stretched the video)', () => {
  for (const f of ['../src/pages/CheckIn.jsx', '../src/pages/ClientDetail.jsx',
                   '../src/pages/ClientDashboard.jsx', '../src/pages/CheckInHistory.jsx',
                   '../src/components/MessageComposer.jsx', '../src/utils/recordMedia.js']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /width: \{[^}]*\}, height: \{/, `${f}: a fixed width+height pair makes WebKit stretch the frame into it`);
    assert.doesNotMatch(src, /object-cover/, `${f}: a camera preview must not crop or stretch`);
  }
});

test('VideoPlayer scales to fit, never to fill', () => {
  const src = readFileSync(new URL('../src/components/VideoPlayer.jsx', import.meta.url), 'utf8');
  const players = src.split('<video\n').slice(1);  // the JSX elements, not the doc comment
  assert.equal(players.length, 2, 'thumbnail + playback element');
  for (const p of players) {
    const tag = p.slice(0, p.indexOf('/>'));
    assert.match(tag, /objectFit: 'contain'/, 'must letterbox, not stretch');
    assert.doesNotMatch(tag, /aspect-video|aspect-\[/, 'must not force an aspect ratio on the video');
  }
});

test('every recorder goes through utils/recordMedia (check-in and coach reply alike)', () => {
  // Since v22 the reply/message recorders live in one component (MessageComposer);
  // the pages use it instead of wiring their own.
  // v23: the chat records voice through the same module.
  const files = ['pages/CheckIn', 'pages/ClientDetail', 'pages/ClientDashboard', 'pages/CheckInHistory',
                 'components/MessageComposer', 'components/ChatView'];
  for (const name of files) {
    const src = readFileSync(new URL(`../src/${name}.jsx`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /new MediaRecorder\(/, `${name}: records on its own instead of the shared path`);
    assert.doesNotMatch(src, /getUserMedia\(/, `${name}: opens the camera on its own instead of openCamera()`);
  }
  for (const name of ['pages/CheckIn', 'components/MessageComposer']) {
    const src = readFileSync(new URL(`../src/${name}.jsx`, import.meta.url), 'utf8');
    assert.match(src, /startMediaRecording\(/, `${name}: must use the shared recorder`);
  }
  assert.match(readFileSync(new URL('../src/components/ChatView.jsx', import.meta.url), 'utf8'),
    /startRecording\(\{\s*type: 'audio'/, 'chat voice messages use the shared recorder, audio only');
  for (const name of ['ClientDetail', 'CheckInHistory']) {
    const src = readFileSync(new URL(`../src/pages/${name}.jsx`, import.meta.url), 'utf8');
    assert.match(src, /<MessageComposer/, `${name}: replies go through the shared composer`);
  }
  // v25: the start page only links into the thread, it records nothing itself.
  assert.doesNotMatch(readFileSync(new URL('../src/pages/ClientDashboard.jsx', import.meta.url), 'utf8'), /<MessageComposer/);
  const lib = readFileSync(new URL('../src/utils/recordMedia.js', import.meta.url), 'utf8');
  assert.match(lib, /captureStream\(/, 'video is recorded from the upright canvas, not the raw camera track');
});

test('recordMedia: frames are fitted into the locked size, never stretched or turned', async () => {
  const { placeFrame, otherOrientation } = await import('../src/utils/recordMedia.js');
  // Portrait preview, portrait frames: fills the canvas exactly.
  assert.deepEqual(placeFrame(480, 640, 480, 640, 0), { x: 0, y: 0, w: 480, h: 640, letterbox: false });
  // The iPhone glitch: one sideways sensor frame (640x480) at start -> skipped.
  assert.ok(otherOrientation(480, 640, 640, 480));
  assert.equal(placeFrame(480, 640, 640, 480, 1), null);
  // Phone really turned (frames stay landscape) -> drawn letterboxed, aspect kept.
  const p = placeFrame(480, 640, 640, 480, 30);
  assert.equal(p.letterbox, true);
  assert.equal(p.w / p.h, 640 / 480);
  // Higher-resolution portrait frames scale down with the same aspect.
  const q = placeFrame(480, 640, 1080, 1440, 0);
  assert.equal(q.w, 480); assert.equal(q.h, 640);
  // Landscape recording stays landscape.
  assert.deepEqual(placeFrame(640, 480, 1280, 960, 0), { x: 0, y: 0, w: 640, h: 480, letterbox: false });
});

test('migration 004 adds the read-state column, additively', () => {
  const sql = readFileSync(new URL('../supabase/migrations/004_coach_read_state.sql', import.meta.url), 'utf8');
  assert.match(sql, /ADD COLUMN IF NOT EXISTS coach_seen_at timestamptz/);
  assert.doesNotMatch(sql, /DROP (TABLE|COLUMN)/i, 'migrations must stay additive');
  const schema = readFileSync(new URL('../supabase/migrations/000_remember_schema.sql', import.meta.url), 'utf8');
  assert.match(schema, /coach_seen_at\s+timestamptz/, 'full schema must carry the column too');
});

test('ClientDetail: the coach can always add to a thread', () => {
  const src = readFileSync(new URL('../src/pages/ClientDetail.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /canCoachReply/, 'the "last message must be from the client" gate is gone');
  assert.match(src, /Reply in the thread — always available to the coach/);
});
