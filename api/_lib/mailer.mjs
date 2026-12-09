// Sends mail from Oliver's address through the Gmail API.
//
// The refresh token in GMAIL_SENDONLY_REFRESH_TOKEN must carry the gmail.send
// scope and nothing else — the app must never be able to read the mailbox.
// sendMail() checks the scope Google reports and refuses anything broader.

import { pickTemplate, fillTemplate, programLine } from './mailTemplates.mjs';

const SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const FROM = 'Oliver Rust <yes@oliverrust.ch>';
export const DEFAULT_APP_URL = 'https://remember-app-jade.vercel.app';

const SIGNATURE_TEXT = 'REMEMBER YOURSELF\n+41 79 209 81 68 · www.rememberyourself.ch';
const SIGNATURE_HTML = `<div style="font-family: Helvetica, Arial, sans-serif; font-size: 13px; color: #000000; margin-top: 24px;">
<b>REMEMBER YOURSELF</b><br>
<br>
+41 (0)79 209 81 68<br>
<a href="https://www.rememberyourself.ch" style="color:#1a73e8;">www.rememberyourself.ch</a>
</div>`;

export const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';

export function appUrl() {
  return (process.env.APP_URL || DEFAULT_APP_URL).replace(/\/+$/, '');
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(line, isCode) {
  let html = esc(line).replace(/\*\*(.+?)\*\*/g, (_, t) => isCode(t)
    ? `<span style="font-size: 26px; letter-spacing: 6px; font-weight: bold;">${t}</span>`
    : `<b>${t}</b>`);
  html = html.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#1a73e8;">$1</a>');
  return html;
}

const BUTTON = /^\[\[button:([^|\]]+)\|([^\]]+)\]\]$/;

function buttonHtml(label, url) {
  const href = esc(url.trim());
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin: 4px 0 20px 0;"><tr>
<td style="border-radius: 8px; background-color: #445648;"><a href="${href}" style="display: inline-block; padding: 13px 26px; font-family: Helvetica, Arial, sans-serif; font-size: 16px; font-weight: bold; color: #ffffff; text-decoration: none; border-radius: 8px;">${esc(label.trim())}</a></td>
</tr></table>`;
}

/** Light markup (see mailTemplates.mjs) → { text, html }. */
export function renderBody(body, code) {
  const isCode = (t) => Boolean(code) && t === code;
  const text = body
    .split('\n')
    .map((line) => {
      const b = BUTTON.exec(line.trim());
      return b ? `${b[1].trim()}: ${b[2].trim()}` : line;
    })
    .join('\n')
    .replace(/\*\*(.+?)\*\*/g, '$1');

  const out = [];
  for (const block of body.split(/\n\s*\n/)) {
    const button = BUTTON.exec(block.trim());
    if (button) {
      out.push(buttonHtml(button[1], button[2]));
      continue;
    }
    let para = [];
    let list = null; // 'ol' | 'ul' at the top level
    let itemOpen = false; // an <li> of the top-level list is still open
    let nested = false; // a <ul> inside that <li> is open
    const flushPara = () => {
      if (para.length) out.push(`<p style="margin: 0 0 14px 0;">${para.join('<br>')}</p>`);
      para = [];
    };
    const closeNested = () => { if (nested) { out.push('</ul>'); nested = false; } };
    const closeItem = () => { closeNested(); if (itemOpen) { out.push('</li>'); itemOpen = false; } };
    const closeList = () => { closeItem(); if (list) { out.push(`</${list}>`); list = null; } };
    for (const line of block.split('\n')) {
      const sub = /^\s+-\s+(.*)$/.exec(line);
      if (sub && itemOpen) {
        if (!nested) { out.push('<ul style="margin: 4px 0 2px 0; padding-left: 18px;">'); nested = true; }
        out.push(`<li style="margin: 3px 0;">${inline(sub[1], isCode)}</li>`);
        continue;
      }
      const ol = /^\d+\.\s+(.*)$/.exec(line);
      const ul = /^-\s+(.*)$/.exec(line);
      const want = ol ? 'ol' : ul ? 'ul' : null;
      if (want) {
        flushPara();
        closeItem();
        if (list !== want) { closeList(); out.push(`<${want} style="margin: 0 0 14px 0; padding-left: 22px;">`); list = want; }
        out.push(`<li style="margin: 3px 0;">${inline((ol || ul)[1], isCode)}`);
        itemOpen = true;
      } else {
        closeList();
        para.push(inline(line.trim(), isCode));
      }
    }
    flushPara();
    closeList();
  }
  const html = `<div style="font-family: Helvetica, Arial, sans-serif; font-size: 15px; line-height: 1.5; color: #222222; max-width: 560px;">${out.join('\n')}${SIGNATURE_HTML}</div>`;
  return { text: `${text}\n\n${SIGNATURE_TEXT}\n`, html };
}

/** Build the finished mail for a template kind ('welcome' | 'code').
 *  The welcome mail needs the booked programme and throws without one; it
 *  never carries a code. The code mail throws without a code. */
export function composeMail(kind, { language, firstName, code, to, program }) {
  const tpl = pickTemplate(kind, language);
  const vars = { firstName, appLink: appUrl() };
  if (kind === 'welcome') {
    vars.programLine = programLine(program, language);
    code = undefined;
  } else {
    if (!code) throw new Error('code mail without a code');
    vars.code = code;
  }
  const subject = fillTemplate(tpl.subject, vars);
  const { text, html } = renderBody(fillTemplate(tpl.body, vars), code);
  return { to, subject, text, html };
}

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const wrap76 = (s) => s.replace(/.{1,76}/g, '$&\r\n');

export function buildMime({ to, subject, text, html }) {
  const boundary = `rmb_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  return [
    `From: ${FROM}`,
    `To: ${to}`,
    `Subject: =?UTF-8?B?${b64(subject)}?=`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(b64(text)),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(b64(html)),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

async function accessToken() {
  const { GMAIL_SENDONLY_CLIENT_ID: id, GMAIL_SENDONLY_CLIENT_SECRET: secret, GMAIL_SENDONLY_REFRESH_TOKEN: refresh } = process.env;
  if (!id || !secret || !refresh) throw new Error('mail not configured');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: 'refresh_token' }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token) throw new Error(`token refresh failed (${r.status})`);
  const scopes = String(data.scope || '').split(/\s+/).filter(Boolean);
  if (scopes.length !== 1 || scopes[0] !== SEND_SCOPE) {
    throw new Error('mail token is not send-only, refusing to use it');
  }
  return data.access_token;
}

/** Send a composed mail. Throws on any failure. */
export async function sendMail(mail) {
  const token = await accessToken();
  const raw = Buffer.from(buildMime(mail), 'utf8').toString('base64url');
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw }),
  });
  if (!r.ok) throw new Error(`gmail send failed (${r.status})`);
  return true;
}
