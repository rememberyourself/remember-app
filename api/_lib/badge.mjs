// Shared badge-count logic for push payloads.
// Files under api/_lib are not exposed as Vercel functions (underscore prefix).

/**
 * Count coach responses newer than the client's last_seen timestamp.
 * Pure function so it can be unit-tested.
 */
export function countUnreadResponses(checkins, lastSeen) {
  const seen = lastSeen ? new Date(lastSeen) : new Date(0);
  return (checkins || []).filter(c => {
    const cr = c.coach_response;
    return cr && cr.timestamp && new Date(cr.timestamp) > seen;
  }).length;
}

/**
 * Build the Web Push payload. `badge` is only included when it is a usable
 * integer — the service worker falls back to the visible-notification count
 * when the field is missing. badge: 0 is sent deliberately (clears the badge).
 */
export function buildPushPayload({ title, body, url, badge }) {
  const payload = {
    title: title || 'Remember',
    body: body || 'You have a new notification',
    url: url || '/dashboard',
  };
  if (Number.isInteger(badge) && badge >= 0) payload.badge = badge;
  return payload;
}

/**
 * Server-side unread count for a user.
 * Client: coach responses newer than users.last_seen. Since v22 this includes
 *   messages the coach started (their text lives in coach_response too).
 * Coach: check-ins and client messages the coach has not opened yet
 *   (checkins.coach_seen_at IS NULL; coach-started messages are created seen).
 * Until 02.12.2026 the coach count was "check-ins without a coach_response",
 * so the badge only cleared when the coach ANSWERED — reading a check-in had
 * no effect and the 1 stayed on the icon for good.
 * Returns null when the count cannot be determined — callers must then omit
 * the badge field instead of sending 0 (which would wrongly clear the badge).
 */
export async function getBadgeCount(supabase, userId) {
  const { data: user, error } = await supabase
    .from('users')
    .select('role, last_seen')
    .eq('id', userId)
    .single();
  if (error || !user) {
    if (error) console.error('[badge] user lookup failed:', error.message);
    return null;
  }

  if (user.role === 'client') {
    const { data: checkins, error: cErr } = await supabase
      .from('checkins')
      .select('coach_response')
      .eq('user_id', userId)
      .not('coach_response', 'is', null);
    if (cErr || !checkins) {
      if (cErr) console.error('[badge] checkin query failed:', cErr.message);
      return null;
    }
    return countUnreadResponses(checkins, user.last_seen);
  }

  if (user.role === 'coach') {
    const { count, error: kErr } = await supabase
      .from('checkins')
      .select('id', { count: 'exact', head: true })
      .is('coach_seen_at', null);
    if (kErr || count === null || count === undefined) {
      if (kErr) console.error('[badge] coach count failed:', kErr.message);
      return null;
    }
    return count;
  }

  return null;
}
