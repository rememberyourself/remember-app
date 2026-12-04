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
