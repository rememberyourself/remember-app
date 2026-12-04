// v25 (04.12.2026): start page, «From Oliver» card, words-only reply buttons,
// the coach's profile picture, Telegram only for check-ins.
// Run with: node --test scripts/test-home.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { latestCoachThread, moreCoachParts, streakLabel } from '../src/utils/checkinKinds.js';
import { COMPOSE_TYPES } from '../src/utils/composeTypes.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
// Pictographic emoji and arrow/dingbat glyphs (🎥 🎙 ✍️ ✉️ → …).
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2700}-\u{27BF}\u{2600}-\u{26FF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

// --- the coach's newest word --------------------------------------------------

const T = (h) => `2026-12-04T${h}:00.000Z`;
const jjThread = {
  id: 'c-today', date: '2026-12-04', createdAt: T('20:00'),
  coachResponse: { type: 'text', text: 'Danke! Meld mich später!', mediaPath: null, timestamp: T('21:00') },
  replies: [
    { from: 'client', type: 'text', text: 'Super', timestamp: T('21:05') },
    { from: 'coach', type: 'video', text: '', mediaPath: 'v.mp4', timestamp: T('21:10') },
    { from: 'coach', type: 'audio', text: '', mediaPath: 'a.webm', timestamp: T('21:12') },
  ],
};
const older = {
  id: 'c-old', date: '2026-12-01', createdAt: '2026-12-01T08:00:00.000Z',
  coachResponse: { type: 'text', text: 'Alt', timestamp: '2026-12-01T09:00:00.000Z' },
};

test('latestCoachThread: coach replies in the thread count, not only the first answer', () => {
  const t = latestCoachThread([older, jjThread]);
  assert.equal(t.checkin.id, 'c-today');
  assert.equal(t.latest.type, 'audio', 'the voice note came last');
  assert.equal(t.latest.mediaPath, 'a.webm');
  assert.deepEqual(t.others, { video: 1, audio: 0, text: 1 }, 'the text and the video are the other coach parts');
  assert.equal(moreCoachParts(t.others), '+ 1 video · 1 text');
});

test('latestCoachThread: a later reply in an older thread wins; client replies and messages never count', () => {
  const late = { ...older, replies: [{ from: 'coach', type: 'text', text: 'Nachtrag', timestamp: T('23:00') }] };
  assert.equal(latestCoachThread([jjThread, late]).checkin.id, 'c-old');
  const onlyClient = { id: 'x', replies: [{ from: 'client', type: 'text', text: 'hi', timestamp: T('23:30') }] };
  assert.equal(latestCoachThread([onlyClient]), null);
  const v22 = { id: 'm', kind: 'message', coachResponse: { type: 'text', text: 'msg', timestamp: T('23:59') } };
  assert.equal(latestCoachThread([jjThread, v22]).checkin.id, 'c-today');
  assert.equal(latestCoachThread([]), null);
  assert.equal(latestCoachThread(null), null);
});

test('moreCoachParts and streakLabel wording', () => {
  assert.equal(moreCoachParts({ video: 1, audio: 1, text: 0 }), '+ 1 video · 1 voice');
  assert.equal(moreCoachParts({ video: 2, audio: 0, text: 3 }), '+ 2 videos · 3 texts');
  assert.equal(moreCoachParts({ video: 0, audio: 0, text: 0 }), '');
  assert.equal(streakLabel(3), '3-day streak');
  assert.equal(streakLabel(0), '');
});

// --- start page layout -------------------------------------------------------

test('start page: one «From Oliver» card + one status line, no «Last check-in», no streak card', () => {
  const dash = read('../src/pages/ClientDashboard.jsx');
  const ui = code(dash);
  assert.doesNotMatch(ui, /Last Check-?in|Last check-?in|lastCheckin/i, '«Last check-in» lives in History');
  assert.doesNotMatch(ui, /Current Streak|streak-flame/, 'no separate streak card');
  assert.doesNotMatch(ui, /Latest coach response|New response from your coach|Coach Response/i);
  assert.doesNotMatch(ui, /Great work\. Keep showing up|Daily Check-in/, 'no big check-in box');
  assert.equal((ui.match(/data-coach-card/g) || []).length, 1, 'exactly one coach card');
  assert.equal((ui.match(/data-status-line/g) || []).length, 1, 'exactly one status line');
  assert.match(ui, />From Oliver</);
  assert.match(ui, /Checked in today/);
  assert.match(ui, /Not checked in yet today/);
  assert.match(ui, /navigate\('\/checkin'\)/, 'a button to check in when not done yet');
  assert.match(ui, /latestCoachThread\(checkins\)/);
  assert.match(ui, /moreCoachParts\(thread\.others\)/);
  assert.match(ui, /navigate\(`\/history\?thread=\$\{thread\.checkin\.id\}`\)/, 'tap opens the whole thread');
  assert.doesNotMatch(ui, /<ComposeButtons|<VideoPlayer|<AudioPlayer/, 'the card links, it does not play or reply itself');
  assert.doesNotMatch(ui, EMOJI, 'no emoji on the start page');
});

test('History jumps to the thread named by ?thread= and shows its end', () => {
  const hist = read('../src/pages/CheckInHistory.jsx');
  assert.match(hist, /searchParams\.get\('thread'\)/);
  assert.match(hist, /id=\{`thread-\$\{c\.id\}`\}/, 'anchor at the end of each thread');
  assert.match(hist, /getElementById\(`thread-\$\{focusId\}`\)[\s\S]{0,120}scrollIntoView/);
});

// --- reply buttons: words in a gold ring --------------------------------------

test('reply buttons: «Video · Voice · Text», no emoji anywhere they appear', () => {
  for (const t of COMPOSE_TYPES) assert.doesNotMatch(t.label, EMOJI, t.label);
  const btn = read('../src/components/ComposeButtons.jsx');
  assert.match(btn, /rounded-full border-\[1\.25px\]/, 'gold ring like the chat input');
  assert.match(btn, /text-gold-500/);
  assert.doesNotMatch(btn, /bg-gold-500\/15|bg-forest-700\/40/, 'no filled tiles any more');
  assert.match(btn, /\{opt\.label\}/);
  const composer = read('../src/components/MessageComposer.jsx');
  assert.doesNotMatch(composer, /label\.split\(' '\)\[0\]/, 'the mode switch shows the word, not the old emoji');
  for (const f of ['../src/pages/ClientDetail.jsx', '../src/pages/CheckInHistory.jsx', '../src/components/MessageComposer.jsx',
                   '../src/components/ComposeButtons.jsx']) {
    assert.doesNotMatch(code(read(f)), /🎥|🎙|✍/u, `${f}: no emoji reply buttons`);
  }
});

// --- coach avatar --------------------------------------------------------------

test('coach avatar: chat header, start card and thread use the coach profile picture', async () => {
  process.env.SUPABASE_URL ||= 'http://127.0.0.1:9';
  process.env.SUPABASE_SERVICE_KEY ||= 'test';
  const { pickCoach } = await import('../api/coach-profile.mjs');
  assert.deepEqual(pickCoach([{ name: 'Oliver', avatar: null }, { name: 'Oliver Rust', avatar: 'face.jpg' }]),
    { name: 'Oliver Rust', avatar: 'face.jpg' }, 'the coach with a picture');
  assert.deepEqual(pickCoach([{ name: 'Oliver', avatar: null }]), { name: 'Oliver', avatar: null });
  assert.deepEqual(pickCoach([]), { name: null, avatar: null });

  const ep = read('../api/coach-profile.mjs');
  assert.match(ep, /await requireAuth\(req, res\)/);
  assert.match(ep, /\.select\('name, avatar'\)/, 'hands out name and picture only');
  assert.doesNotMatch(ep, /select\('\*'\)/);

  assert.match(read('../src/pages/Messages.jsx'), /partnerAvatar=\{coach\.avatar\}/);
  assert.match(read('../src/pages/ClientDashboard.jsx'), /<Avatar name=\{coach\.name \|\| 'Oliver'\} avatar=\{coach\.avatar\}/);
  assert.match(read('../src/pages/CheckInHistory.jsx'), /<Avatar name=\{coach\?\.name \|\| 'Oliver'\} avatar=\{coach\?\.avatar\}/);
  // Fallback: Avatar shows the initial when there is no picture.
  assert.match(read('../src/components/Avatar.jsx'), /name\?\.charAt\(0\)\?\.toUpperCase\(\)/);
});

// --- Telegram: check-ins only ------------------------------------------------

test('Telegram: never for chat messages, still for check-ins', () => {
  const notify = read('../api/notify-message.mjs');
  assert.doesNotMatch(code(notify), /telegram|TELEGRAM/i, 'chat messages: no Telegram at all');
  assert.match(notify, /sendPushToUser/, 'push stays');

  const bg = read('../api/process-checkin-background.mjs');
  const msgPath = bg.slice(bg.indexOf('export function messageNotification'), bg.indexOf('async function sendNotifications'));
  assert.ok(msgPath.length > 100);
  assert.doesNotMatch(code(msgPath), /telegram|TELEGRAM/i, 'v22 message rows: push only');
  const checkinPath = bg.slice(bg.indexOf('async function sendNotifications'), bg.indexOf('export default async function handler'));
  assert.match(checkinPath, /TELEGRAM_BOT_TOKEN[\s\S]*New Check-in from/, 'check-ins still go to Telegram');

  const reply = read('../api/process-reply.mjs');
  assert.match(reply, /if \(token && checkin\?\.kind !== 'message'\)/, 'replies in old message threads: no Telegram');
  assert.match(reply, /Reply from \$\{clientName\}[\s\S]{0,80}Check-in:/, 'replies in check-in threads: Telegram as before');
});
