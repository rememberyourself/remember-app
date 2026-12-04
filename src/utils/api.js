import { supabase } from './supabase';
import { authFetch } from './authFetch';
import { onlyCheckins, computeStreak } from './checkinKinds';

// ===== AUTH =====

export async function login(code) {
  const email = `${code.trim().toLowerCase()}@remember.app`;
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password: code.trim(),
  });
  if (error) throw new Error('Invalid code');

  // Fetch app user profile
  const { data: user, error: userError } = await supabase
    .from('users')
    .select('id, name, role, avatar, custom_practices')
    .eq('auth_user_id', data.user.id)
    .single();
  if (userError) throw new Error('User not found');

  return {
    id: user.id,
    name: user.name,
    role: user.role,
    avatar: user.avatar || null,
    customPractices: user.custom_practices || [],
  };
}

// ===== CHECKINS =====

export async function getCheckins(userId) {
  const { data: checkins, error } = await supabase
    .from('checkins')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);

  // Fetch replies for all checkins
  const checkinIds = checkins.map(c => c.id);
  let repliesMap = {};
  if (checkinIds.length > 0) {
    const { data: allReplies } = await supabase
      .from('replies')
      .select('*')
      .in('checkin_id', checkinIds)
      .order('timestamp', { ascending: true });

    for (const r of (allReplies || [])) {
      if (!repliesMap[r.checkin_id]) repliesMap[r.checkin_id] = [];
      repliesMap[r.checkin_id].push(formatReply(r));
    }
  }

  return checkins.map(row => {
    const c = formatCheckin(row);
    if (repliesMap[c.id]) c.replies = repliesMap[c.id];
    return c;
  });
}

export async function createCheckin({ userId, date, ratings, practices, mediaType, textNote, mediaPath }) {
  const { data, error } = await supabase
    .from('checkins')
    .insert({
      user_id: userId,
      date,
      ratings: typeof ratings === 'string' ? JSON.parse(ratings) : (ratings || {}),
      practices: typeof practices === 'string' ? JSON.parse(practices) : (practices || {}),
      media_type: mediaType || 'none',
      text_note: textNote || '',
      media_path: mediaPath,
    })
    .select()
    .single();
  if (error) throw new Error(error.message);

  const checkin = formatCheckin(data);

  // No AI analysis (removed in v20) — this call only sends the
  // notifications (Telegram + coach push). `notifyOnly` is what keeps the
  // endpoint from touching any analysis API.
  authFetch('/api/process-checkin-background', {
    method: 'POST',
    body: { checkinId: checkin.id, notifyOnly: true },
  }).catch(() => {});

  return checkin;
}

// ===== MESSAGES (v22) =====
// A message is a thread without a check-in: a row in checkins with
// kind = 'message'. It reuses replies, read state, badges and media access, and
// is filtered out wherever check-ins are counted (utils/checkinKinds).
//
// from 'client': the client's text/media sits where a check-in keeps it
//   (media_type, text_note, media_path); unread for the coach until opened.
// from 'coach': the coach's text/media sits in coach_response — exactly like an
//   answer — so the client's badge, push and dashboard card work unchanged.
//   The coach wrote it, so it is created as seen.
export async function createMessage({ userId, from, type, text, mediaPath }) {
  const now = new Date().toISOString();
  const row = {
    user_id: userId,
    kind: 'message',
    started_by: from === 'coach' ? 'coach' : 'client',
    date: now.split('T')[0],
    ratings: {},
    practices: {},
  };
  if (from === 'coach') {
    row.media_type = 'none';
    row.text_note = '';
    row.coach_response = { type: type || 'text', mediaPath: mediaPath || null, text: text || '', timestamp: now };
    row.coach_seen_at = now;
  } else {
    row.media_type = type || 'text';
    row.text_note = text || '';
    row.media_path = mediaPath || null;
  }

  const { data, error } = await supabase.from('checkins').insert(row).select().single();
  if (error) throw new Error(error.message);
  const message = formatCheckin(data);

  if (from === 'coach') {
    authFetch('/api/send-push', {
      method: 'POST',
      body: {
        userId,
        title: 'New message from your coach',
        body: text?.substring(0, 100) || 'Your coach sent you a message',
        url: '/dashboard',
      },
    }).catch(() => {});
    refreshCoachBadge().catch(() => {});
  } else {
    // Same notification path as a check-in (Telegram + coach push); the
    // endpoint words it as a message because of kind.
    authFetch('/api/process-checkin-background', {
      method: 'POST',
      body: { checkinId: message.id, notifyOnly: true },
    }).catch(() => {});
  }

  return message;
}

// ===== CLIENTS (Coach) =====

export async function getClients() {
  const { data: users, error } = await supabase
    .from('users')
    .select('*')
    .eq('role', 'client');
  if (error) throw new Error(error.message);

  const clients = [];
  for (const u of users) {
    const { data: userCheckins } = await supabase
      .from('checkins')
      .select('date, kind, coach_response, coach_seen_at')
      .eq('user_id', u.id)
      .order('created_at', { ascending: false });

    // Two different numbers, deliberately:
    // unseenCount     — not opened by the coach yet. Drives the red dot/badge.
    // unrespondedCount — opened maybe, but still waiting for an answer. To-do marker.
    // Both include messages (v22): a message from the client wants to be read
    // and answered just like a check-in. Coach-started messages carry the
    // coach's text in coach_response and are created as seen.
    const unseenCount = (userCheckins || []).filter(c => !c.coach_seen_at).length;
    const unrespondedCount = (userCheckins || []).filter(c => !c.coach_response).length;

    // Streak, last check-in and total count real check-ins only — never messages.
    const realCheckins = onlyCheckins(userCheckins);
    const streak = computeStreak(realCheckins);

    clients.push({
      id: u.id, name: u.name, avatar: u.avatar || null,
      lastCheckin: realCheckins[0]?.date || null,
      totalCheckins: realCheckins.length, streak,
      code: u.code, createdAt: u.created_at || null,
      hasNewCheckins: unseenCount > 0,
      unseenCount,
      unrespondedCount,
    });
  }

  return clients;
}

export async function getClientDetail(userId) {
  const { data: user, error } = await supabase
    .from('users')
    .select('*')
    .eq('id', userId)
    .single();
  if (error) throw new Error('Not found');

  const { data: checkinRows } = await supabase
    .from('checkins')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  // Fetch replies
  const checkinIds = (checkinRows || []).map(r => r.id);
  let repliesMap = {};
  if (checkinIds.length > 0) {
    const { data: allReplies } = await supabase
      .from('replies')
      .select('*')
      .in('checkin_id', checkinIds)
      .order('timestamp', { ascending: true });

    for (const r of (allReplies || [])) {
      if (!repliesMap[r.checkin_id]) repliesMap[r.checkin_id] = [];
      repliesMap[r.checkin_id].push(formatReply(r));
    }
  }

  // Streak counts real check-ins only — never messages.
  const streak = computeStreak(checkinRows);

  const checkins = (checkinRows || []).map(row => {
    const c = formatCheckin(row);
    if (repliesMap[c.id]) c.replies = repliesMap[c.id];
    return c;
  });

  return {
    id: user.id, name: user.name, avatar: user.avatar || null,
    customPractices: user.custom_practices || [], streak, checkins,
  };
}

export async function createInvite(name) {
  // This needs server-side (service role key) to create auth user
  const res = await authFetch('/api/invite', {
    method: 'POST',
    body: { name },
  });
  if (!res.ok) throw new Error('Failed to create invite');
  return res.json();
}

export async function updateClient(clientId, data) {
  // Use serverless function to update both users table AND auth credentials
  const res = await authFetch('/api/update-client', {
    method: 'POST',
    body: {
      clientId,
      name: data.name,
      code: data.code,
    },
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || 'Failed to update client');
  return result;
}

export async function deleteClient(clientId) {
  const { error } = await supabase
    .from('users')
    .delete()
    .eq('id', clientId)
    .eq('role', 'client');
  if (error) throw new Error(error.message);
  return { success: true };
}

// ===== PROFILE =====

export async function getProfile(userId) {
  const { data, error } = await supabase
    .from('users')
    .select('id, name, role, avatar, custom_practices')
    .eq('id', userId)
    .single();
  if (error) throw new Error(error.message);
  return {
    id: data.id, name: data.name, role: data.role,
    avatar: data.avatar || null, customPractices: data.custom_practices || [],
  };
}

// ===== AVATAR =====

export async function uploadAvatar(userId, file) {
  // Upload to R2 via presigned URL
  const ext = file.name?.split('.').pop() || 'jpg';
  const contentType = file.type || 'image/jpeg';

  const presignRes = await authFetch('/api/presign-upload', {
    method: 'POST',
    body: { extension: ext, contentType },
  });
  if (!presignRes.ok) throw new Error('Failed to get upload URL');
  const { presignedUrl, filename } = await presignRes.json();

  const uploadRes = await fetch(presignedUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: file,
  });
  if (!uploadRes.ok) throw new Error('Avatar upload failed');

  // Update user record in DB
  const { error } = await supabase
    .from('users')
    .update({ avatar: filename })
    .eq('id', userId);
  if (error) throw new Error(error.message);
  return { avatar: filename };
}

// ===== SEEN =====

export async function markSeen(clientId) {
  const { error } = await supabase
    .from('users')
    .update({ last_seen: new Date().toISOString() })
    .eq('id', clientId);
  if (error) throw new Error(error.message);
  return { success: true };
}

// ===== PRACTICES =====

export async function addCustomPractice(userId, practice) {
  const trimmed = practice.trim();
  const { data: user } = await supabase
    .from('users')
    .select('custom_practices')
    .eq('id', userId)
    .single();

  const practices = user?.custom_practices || [];
  if (!practices.includes(trimmed)) {
    practices.push(trimmed);
    await supabase.from('users')
      .update({ custom_practices: practices })
      .eq('id', userId);
  }
  return { customPractices: practices };
}

export async function removeCustomPractice(userId, practice) {
  const { data: user } = await supabase
    .from('users')
    .select('custom_practices')
    .eq('id', userId)
    .single();

  const practices = (user?.custom_practices || []).filter(p => p !== practice);
  await supabase.from('users')
    .update({ custom_practices: practices })
    .eq('id', userId);
  return { customPractices: practices };
}

// ===== COACH RESPONSE =====

export async function submitCoachResponse(checkinId, { type, text, mediaPath }) {
  const coachResponse = {
    type: type || 'text',
    mediaPath: mediaPath || null,
    text: text || '',
    timestamp: new Date().toISOString(),
  };

  // Answering implies having read it — set both in one write.
  const { data, error } = await supabase
    .from('checkins')
    .update({ coach_response: coachResponse, coach_seen_at: new Date().toISOString() })
    .eq('id', checkinId)
    .select()
    .single();
  if (error) throw new Error(error.message);

  const checkin = formatCheckin(data);
  // Fetch replies
  const { data: replies } = await supabase
    .from('replies')
    .select('*')
    .eq('checkin_id', checkinId)
    .order('timestamp', { ascending: true });
  checkin.replies = (replies || []).map(formatReply);

  // Notify the client. This was missing entirely — the first (and most common)
  // coach response never triggered a push, only thread replies did.
  authFetch('/api/send-push', {
    method: 'POST',
    body: {
      userId: checkin.userId,
      title: 'New message from your coach',
      body: text?.substring(0, 100) || 'Your coach sent you a response',
      url: '/dashboard',
    },
  }).catch(() => {});

  // Update badge after coach responds
  try {
    await refreshCoachBadge();
  } catch (e) {
    console.error('Badge update after coach response failed:', e);
  }

  return checkin;
}

// ===== REPLIES =====

export async function submitReply(checkinId, { from, type, text, mediaPath }) {
  const { error: insertError } = await supabase
    .from('replies')
    .insert({
      checkin_id: checkinId,
      from,
      type: type || 'text',
      media_path: mediaPath || null,
      text: text || '',
    });
  if (insertError) throw new Error(insertError.message);

  // Fire-and-forget: trigger async processing
  authFetch('/api/process-reply', {
    method: 'POST',
    body: { checkinId, replyFrom: from, replyType: type, replyText: text },
  }).catch(() => {});

  // Return updated checkin with all replies
  const { data: checkin } = await supabase
    .from('checkins')
    .select('*')
    .eq('id', checkinId)
    .single();

  const { data: replies } = await supabase
    .from('replies')
    .select('*')
    .eq('checkin_id', checkinId)
    .order('timestamp', { ascending: true });

  const result = formatCheckin(checkin);
  result.replies = (replies || []).map(formatReply);
  return result;
}

// ===== LATEST COACH RESPONSE (for client dashboard) =====

export async function getLatestCoachResponse(clientId) {
  const { data: checkins } = await supabase
    .from('checkins')
    .select('*')
    .eq('user_id', clientId)
    .not('coach_response', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1);

  if (!checkins || checkins.length === 0) return null;

  const checkin = formatCheckin(checkins[0]);

  // Fetch replies
  const { data: replies } = await supabase
    .from('replies')
    .select('*')
    .eq('checkin_id', checkin.id)
    .order('timestamp', { ascending: true });
  checkin.replies = (replies || []).map(formatReply);

  // Check if there's a new response
  const { data: userData } = await supabase
    .from('users')
    .select('last_seen')
    .eq('id', clientId)
    .single();
  const lastSeen = userData?.last_seen;
  const responseTimestamp = checkin.coachResponse?.timestamp;
  checkin.hasNewResponse = !!(responseTimestamp && (!lastSeen || new Date(responseTimestamp) > new Date(lastSeen)));

  return checkin;
}

// ===== BADGE / UNREAD COUNT =====

export async function getUnreadResponseCount(clientId) {
  // Get last_seen from server (survives cache clears, unlike localStorage)
  const { data: userData } = await supabase
    .from('users')
    .select('last_seen')
    .eq('id', clientId)
    .single();
  const lastSeen = userData?.last_seen || '1970-01-01T00:00:00Z';

  // Count check-ins with coach responses newer than lastSeen
  const { data: checkins, error } = await supabase
    .from('checkins')
    .select('id, coach_response')
    .eq('user_id', clientId)
    .not('coach_response', 'is', null);

  if (error || !checkins) return 0;

  return checkins.filter(c => {
    const cr = c.coach_response;
    if (!cr || !cr.timestamp) return false;
    return new Date(cr.timestamp) > new Date(lastSeen);
  }).length;
}

export async function markResponsesSeen(clientId) {
  // Update server-side last_seen (survives cache clears)
  const now = new Date().toISOString();
  const { error } = await supabase.from('users').update({ last_seen: now }).eq('id', clientId);
  if (error) {
    console.error('[markResponsesSeen] CRITICAL: DB write failed:', error.message, error);
    // Clear badge anyway even if DB write failed
    if ('clearAppBadge' in navigator) navigator.clearAppBadge().catch(() => {});
    return false;
  }
  // Clear badge
  if ('clearAppBadge' in navigator) {
    navigator.clearAppBadge().catch(() => {});
  }
  return true;
}

// Count of check-ins the coach has not opened yet (coach badge).
// Until 02.12.2026 this counted check-ins without a coach_response, so the
// badge only cleared once the coach ANSWERED — viewing had no effect.
export async function getUnreviewedCheckinCount() {
  const { count, error } = await supabase
    .from('checkins')
    .select('id', { count: 'exact', head: true })
    .is('coach_seen_at', null);

  if (error || count === null || count === undefined) return 0;
  return count;
}

// Apply a count to the app icon badge and mirror it to the service worker.
function applyBadge(count) {
  if ('setAppBadge' in navigator) {
    if (count > 0) navigator.setAppBadge(count).catch(() => {});
    else navigator.clearAppBadge().catch(() => {});
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready
      .then(reg => reg.active?.postMessage({ type: 'SET_BADGE', count }))
      .catch(() => {});
  }
}

// Recompute and apply the coach badge right away (no waiting for the 20s poll).
export async function refreshCoachBadge() {
  const count = await getUnreviewedCheckinCount();
  applyBadge(count);
  return count;
}

// The coach opened a client — every check-in of that client counts as read.
// Only the coach may write this: policy checkins_update is coach-only.
export async function markClientCheckinsSeen(clientId) {
  const { error } = await supabase
    .from('checkins')
    .update({ coach_seen_at: new Date().toISOString() })
    .eq('user_id', clientId)
    .is('coach_seen_at', null);
  if (error) {
    console.error('[markClientCheckinsSeen] DB write failed:', error.message);
    return false;
  }
  await refreshCoachBadge();
  return true;
}

export async function markCoachCheckinsSeen() {
  // Bookkeeping only: the coach's own last_seen. No counter reads it — the
  // read state lives per check-in in checkins.coach_seen_at.
  const now = new Date().toISOString();
  await supabase.from('users').update({ last_seen: now }).eq('role', 'coach');
}

// ===== PUSH NOTIFICATIONS =====

export async function subscribeToPush(userId, subscription) {
  await authFetch('/api/push-subscribe', {
    method: 'POST',
    body: { userId, subscription },
  });
}

// ===== AI ANALYSIS — removed in v20 =====
// The app does not call any analysis API any more (no Anthropic, no Whisper).
// Check-ins are reviewed with a local script outside the app, so there is
// nothing here to trigger and no error text to show.
// `api/process-checkin-background` still exists, but the app only ever calls it
// with `notifyOnly: true` (notifications), never for analysis.

// ===== RESOURCES =====

export async function getResources(clientId) {
  const { data, error } = await supabase
    .from('users')
    .select('resources')
    .eq('id', clientId)
    .single();
  if (error) throw new Error(error.message);
  return (data?.resources || []).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export async function uploadResource(clientId, { title, description, file }) {
  // Upload file to R2 via presigned URL
  const ext = file.name?.split('.').pop()?.toLowerCase() || 'bin';
  const contentType = file.type || 'application/octet-stream';

  const presignRes = await authFetch('/api/presign-upload', {
    method: 'POST',
    body: { extension: ext, contentType },
  });
  if (!presignRes.ok) throw new Error('Failed to get upload URL');
  const { presignedUrl, filename } = await presignRes.json();

  const uploadRes = await fetch(presignedUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: file,
  });
  if (!uploadRes.ok) throw new Error('Resource upload failed');

  const imageExts = ['jpg', 'jpeg', 'png', 'gif', 'webp'];
  const audioExts = ['mp3', 'm4a', 'wav', 'ogg', 'aac', 'webm'];
  const fileType = ext === 'pdf' ? 'pdf' : imageExts.includes(ext) ? 'image' : audioExts.includes(ext) ? 'audio' : 'video';

  const resource = {
    id: crypto.randomUUID(),
    title: title.trim(),
    description: (description || '').trim(),
    type: fileType,
    filePath: filename,
    originalName: file.name,
    timestamp: new Date().toISOString(),
  };

  // Get current resources and append
  const { data: user } = await supabase
    .from('users')
    .select('resources')
    .eq('id', clientId)
    .single();

  const resources = user?.resources || [];
  resources.push(resource);

  await supabase.from('users')
    .update({ resources })
    .eq('id', clientId);

  return resource;
}

export async function deleteResource(clientId, resourceId) {
  const { data: user } = await supabase
    .from('users')
    .select('resources')
    .eq('id', clientId)
    .single();

  const resources = (user?.resources || []).filter(r => r.id !== resourceId);
  await supabase.from('users')
    .update({ resources })
    .eq('id', clientId);
  return { success: true };
}

// ===== MEDIA URL =====
// Deliberately absent: media URLs come from utils/mediaUrl.js (signed,
// short-lived, authorised server-side). Never build one from a key here.

// ===== HELPERS =====

function formatCheckin(row) {
  return {
    id: row.id,
    userId: row.user_id,
    date: row.date,
    ratings: row.ratings || {},
    practices: row.practices || {},
    mediaType: row.media_type || 'none',
    textNote: row.text_note || '',
    mediaPath: row.media_path,
    coachResponse: row.coach_response || null,
    coachSeenAt: row.coach_seen_at || null,
    kind: row.kind || 'checkin',
    startedBy: row.started_by || 'client',
    replies: row.replies || undefined,
    createdAt: row.created_at,
  };
}

function formatReply(r) {
  return {
    id: r.id,
    from: r.from,
    type: r.type,
    mediaPath: r.media_path,
    text: r.text,
    timestamp: r.timestamp,
  };
}

// Upload with progress tracking via XMLHttpRequest (for non-Supabase endpoints)
export function uploadWithProgress(url, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    });
    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try { resolve(JSON.parse(xhr.responseText)); } catch { resolve({}); }
      } else {
        reject(new Error(`Upload failed: ${xhr.status}`));
      }
    });
    xhr.addEventListener('error', () => reject(new Error('Upload failed')));
    xhr.send(formData);
  });
}
