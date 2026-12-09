// v26 (05.12.2026): coach chat without the second head, client header + tabs
// sticky while the messages scroll, and no emoji left in the app's UI.
// Run with: node --test scripts/test-chat-layout.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
// Pictographic emoji, minus the text marks © ® ™ (footer). ✓ → ↓ are not pictographic.
const EMOJI = /(?![©®™])[\p{Extended_Pictographic}\u{FE0F}]/u;

function files(dir) {
  const out = [];
  for (const f of readdirSync(join(root, dir))) {
    const p = join(dir, f);
    if (statSync(join(root, p)).isDirectory()) out.push(...files(p));
    else if (/\.(jsx?|mjs)$/.test(f)) out.push(p);
  }
  return out;
}

test('coach chat: no second head with the client name (ChatView showHeader=false)', () => {
  const detail = code(read('src/pages/ClientDetail.jsx'));
  const chat = detail.match(/<ChatView[^>]*\/>/)?.[0];
  assert.ok(chat, 'ClientDetail renders the chat');
  assert.match(chat, /showHeader=\{false\}/);
  assert.doesNotMatch(chat, /partnerSubtitle="Chat"/);
  assert.doesNotMatch(detail, /"Chat"/);
  const view = code(read('src/components/ChatView.jsx'));
  assert.match(view, /showHeader = true/, 'client side keeps its head by default');
  assert.match(view, /\{showHeader && \(\s*<div className="sticky[^"]*"[^>]*data-chat-header/);
  // The client page still shows who it is talking to.
  assert.doesNotMatch(code(read('src/pages/Messages.jsx')), /showHeader/);
});

test('coach chat: client header + tabs are one sticky block below the top bar', () => {
  const detail = code(read('src/pages/ClientDetail.jsx'));
  const i = detail.indexOf('data-client-head');
  assert.ok(i > 0, 'header block marked');
  const block = detail.slice(i, i + 600);
  assert.match(block, /tab === 'messages'\s*\?\s*'sticky z-\[80\][^']*bg-forest-900/);
  assert.match(block, /top: topBarHeight/);
  // The tabs live inside the sticky block, the chat below it.
  const tabs = detail.indexOf('data-tabs');
  const chat = detail.indexOf('<ChatView');
  const back = detail.indexOf("navigate('/coach')");
  assert.ok(i < back && back < tabs && tabs < chat, 'order: block → back arrow → tabs → chat');
  const closeTabs = detail.search(/<\/div>\s*<\/div>\s*(\{\}\s*)?\{tab === 'overview'/);
  assert.ok(closeTabs > tabs && closeTabs < chat, 'the block closes after the tabs');
  assert.match(detail, /useTopBarHeight\(!!client\)/, 'measured once the NavBar is there');
  assert.match(read('src/hooks/useTopBarHeight.js'), /\[data-top-bar\]/);
});

test('chat: the input stays fixed at the bottom, opens at the end, list scrolls in between', () => {
  const view = code(read('src/components/ChatView.jsx'));
  assert.match(view, /data-chat-composer\s+className="fixed left-0 right-0/);
  assert.match(view, /if \(initial\) \{\s*scrollIntentRef\.current = 'bottom';/);
  assert.match(view, /height: composerHeight \+ bottom \+ 8/);
});

test('no emoji in any UI string (push and Telegram texts excepted)', () => {
  const hits = [];
  for (const f of files('src')) {
    code(read(f)).split('\n').forEach((l, n) => { if (EMOJI.test(l)) hits.push(`${f}:${n + 1}: ${l.trim().slice(0, 80)}`); });
  }
  assert.deepEqual(hits, []);
  // The three Oliver named on 05.12. are line icons now.
  assert.match(read('src/App.jsx'), /<BellIcon size=\{40\}/);
  assert.match(read('src/pages/CheckInHistory.jsx'), /<SproutIcon size=\{40\}/);
  assert.match(read('src/pages/CoachDashboard.jsx'), /data-client-messages[\s\S]{0,200}<MailIcon/);
});

test('version v29 everywhere it is shown', () => {
  assert.match(read('public/sw.js'), /remember-v29/);
  assert.match(read('src/components/Footer.jsx'), />v29</);
  assert.match(read('src/App.jsx'), /\[Remember\] v29 loaded/);
});

// v29 (09.12.2026): on the iPhone the whole app looked zoomed out and every field
// zoomed in when tapped. iOS widens the layout as soon as anything is wider than the screen.
test('no zoom-out on iOS: shrink-to-fit off, no sideways overflow, tabs may shrink', () => {
  const viewport = read('index.html').match(/<meta name="viewport" content="([^"]+)"/)?.[1];
  assert.ok(viewport, 'viewport meta present');
  assert.match(viewport, /width=device-width/);
  assert.match(viewport, /shrink-to-fit=no/);
  // Zooming in stays possible (accessibility).
  assert.doesNotMatch(viewport, /user-scalable=no|maximum-scale/);
  const css = code(read('src/index.css'));
  assert.match(css, /html\s*\{\s*overflow-x:\s*hidden;/);
  // Never on body: the sticky client head + tabs would stop sticking.
  assert.doesNotMatch(css, /body[^{]*\{[^}]*overflow-x/);
  const detail = code(read('src/pages/ClientDetail.jsx'));
  assert.match(detail, /data-tab=\{t\}\s*className=\{`flex-1 min-w-0 /);
});
