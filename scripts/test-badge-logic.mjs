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
