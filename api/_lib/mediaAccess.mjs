import { mediaKey } from './r2.mjs';

function coachResponseKey(coachResponse) {
  if (!coachResponse) return null;
  let cr = coachResponse;
  if (typeof cr === 'string') {
    try { cr = JSON.parse(cr); } catch { return null; }
  }
  return cr?.mediaPath || null;
}

/**
 * Every object key a client is allowed to read, resolved from the database —
 * never guessed from the key itself. That is: the client's own avatar and
 * toolbox resources, the media of their own check-ins, the coach's answer to
 * those check-ins, every reply in their own threads (from either side), and
 * every voice message and attachment in their own chat (v23), and the coach's
 * profile picture (v25: shown in the chat header and on the start page).
 */
export async function allowedMediaKeys(admin, appUserId) {
  const allowed = new Set();
  const add = (path) => {
    const key = mediaKey(path);
    if (key) allowed.add(key);
  };

  const { data: me } = await admin
    .from('users')
    .select('avatar, resources')
    .eq('id', appUserId)
    .single();
  add(me?.avatar);
  if (Array.isArray(me?.resources)) {
    for (const r of me.resources) add(r?.filePath);
  }

  const { data: coaches } = await admin
    .from('users')
    .select('avatar')
    .eq('role', 'coach');
  for (const c of Array.isArray(coaches) ? coaches : []) add(c?.avatar);

  const { data: checkins } = await admin
    .from('checkins')
    .select('id, media_path, coach_response')
    .eq('user_id', appUserId);
  const checkinIds = [];
  for (const c of checkins || []) {
    checkinIds.push(c.id);
    add(c.media_path);
    add(coachResponseKey(c.coach_response));
  }

  if (checkinIds.length) {
    const { data: replies } = await admin
      .from('replies')
      .select('media_path')
      .in('checkin_id', checkinIds);
    for (const r of replies || []) add(r.media_path);
  }

  const { data: messages } = await admin
    .from('messages')
    .select('media_path')
    .eq('client_id', appUserId)
    .not('media_path', 'is', null);
  for (const m of messages || []) add(m.media_path);

  return allowed;
}

/**
 * Split requested keys into the ones this user may read and the ones they may
 * not. The coach sees all media; a client only what the database ties to them.
 */
export async function partitionKeys(admin, user, keys) {
  if (user.role === 'coach') return { granted: keys, denied: [] };
  const allowed = await allowedMediaKeys(admin, user.id);
  const granted = [];
  const denied = [];
  for (const key of keys) (allowed.has(key) ? granted : denied).push(key);
  return { granted, denied };
}
