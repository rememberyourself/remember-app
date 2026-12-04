/**
 * Check-ins and messages share the checkins table (v22, 04.12.2026).
 *
 * A message (kind = 'message') is a thread without ratings or practices — the
 * client writing to the coach, or the coach writing first. It reuses the whole
 * thread machinery (replies, read state, badges, media access), but it is NOT a
 * check-in: it must never count towards streaks, totals, "last check-in",
 * "checked in today", charts or practice statistics.
 *
 * Every place that counts or evaluates check-ins goes through these helpers.
 * Pure functions, no imports — the tests load this file directly in node.
 */

export function isMessage(c) {
  return (c?.kind || 'checkin') === 'message';
}

/** Only the real check-ins of a list (messages dropped, order kept). */
export function onlyCheckins(list) {
  return (list || []).filter(c => !isMessage(c));
}

/** True when the coach wrote first (the coach's text lives in coachResponse). */
export function startedByCoach(c) {
  return isMessage(c) && (c?.startedBy || c?.started_by) === 'coach';
}

/**
 * Consecutive days with a check-in, counting back from today. A missing today
 * does not break the streak (the day is not over yet). Messages never count.
 */
export function computeStreak(list, today = new Date()) {
  const dates = new Set(onlyCheckins(list).map(c => c.date));
  let streak = 0;
  for (let i = 0; i < 365; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const dateStr = d.toISOString().split('T')[0];
    if (dates.has(dateStr)) streak++;
    else if (i > 0) break;
  }
  return streak;
}

/**
 * The coach's newest word to the client, across all check-in threads (v25).
 * A thread holds the coach's first answer (coachResponse) and any later
 * replies from either side; the coach often answers in several parts (text,
 * then a video, then a voice note). Until v24 the start page only knew
 * coachResponse, so later video/voice parts never showed up there.
 *
 * Returns null without any coach part, else
 *   { checkin, latest: { type, text, mediaPath, timestamp }, others: { video, audio, text } }
 * where `latest` is the newest coach part of the thread with the newest coach
 * activity and `others` counts the remaining coach parts of that same thread.
 */
export function latestCoachThread(list) {
  let best = null;
  for (const c of onlyCheckins(list)) {
    const parts = [];
    if (c?.coachResponse) parts.push(c.coachResponse);
    for (const r of c?.replies || []) if (r?.from === 'coach') parts.push(r);
    if (!parts.length) continue;
    const time = (p) => new Date(p.timestamp || c.createdAt || 0).getTime() || 0;
    parts.sort((a, b) => time(a) - time(b));
    const latest = parts[parts.length - 1];
    if (!best || time(latest) > best.at) best = { at: time(latest), checkin: c, parts, latest };
  }
  if (!best) return null;
  const others = { video: 0, audio: 0, text: 0 };
  for (const p of best.parts) {
    if (p === best.latest) continue;
    const type = p.type === 'video' || p.type === 'audio' ? p.type : 'text';
    others[type]++;
  }
  const { type = 'text', text = '', mediaPath = null } = best.latest;
  return {
    checkin: best.checkin,
    latest: { type, text: text || '', mediaPath, timestamp: best.latest.timestamp || best.checkin.createdAt || null },
    others,
  };
}

/** «+ 1 video · 1 voice» for the parts not shown on the card; '' when none. */
export function moreCoachParts(others) {
  const o = others || {};
  const bits = [];
  if (o.video) bits.push(`${o.video} video${o.video === 1 ? '' : 's'}`);
  if (o.audio) bits.push(`${o.audio} voice`);
  if (o.text) bits.push(`${o.text} text${o.text === 1 ? '' : 's'}`);
  return bits.length ? `+ ${bits.join(' · ')}` : '';
}

/** «Checked in today ✓ · 3-day streak» — the one status line of the start page. */
export function streakLabel(streak) {
  return streak > 0 ? `${streak}-day streak` : '';
}
