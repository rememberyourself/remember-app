// Shared push-send logic. Used by send-push (HTTP endpoint), process-reply and
// process-checkin-background — those call it directly instead of fetching their
// own deployment URL, so pushes no longer depend on VERCEL_URL being reachable.
import webpush from 'web-push';
import { getBadgeCount, buildPushPayload } from './badge.mjs';

let vapidConfigured = false;
function ensureVapid() {
  if (!vapidConfigured) {
    webpush.setVapidDetails(
      'mailto:jackbotty79@gmail.com',
      process.env.VAPID_PUBLIC_KEY,
      process.env.VAPID_PRIVATE_KEY
    );
    vapidConfigured = true;
  }
}

/**
 * Send a Web Push to all of a user's subscriptions, with the user's current
 * unread count as `badge` in the payload. Invalid subscriptions (410/404) are
 * pruned from users.push_subscriptions.
 */
export async function sendPushToUser(supabase, userId, { title, body, url }) {
  ensureVapid();

  const { data: user, error } = await supabase
    .from('users')
    .select('push_subscriptions')
    .eq('id', userId)
    .single();
  if (error || !user) {
    if (error) console.error('[push] user lookup failed:', error.message);
    return { sent: 0, reason: 'user not found' };
  }

  const subs = Array.isArray(user.push_subscriptions) ? user.push_subscriptions : [];
  if (!subs.length) {
    console.log(`[push] no subscriptions for user ${userId}`);
    return { sent: 0, reason: 'no subscriptions' };
  }

  const badge = await getBadgeCount(supabase, userId);
  const payload = JSON.stringify(buildPushPayload({ title, body, url, badge }));

  let sent = 0;
  const validSubs = [];
  for (const sub of subs) {
    try {
      await webpush.sendNotification(sub, payload);
      validSubs.push(sub);
      sent++;
      console.log(`[push] ✅ sent (badge: ${badge})`);
    } catch (e) {
      console.error('[push] ❌ failed:', e.statusCode || e.message);
      if (e.statusCode !== 410 && e.statusCode !== 404) validSubs.push(sub);
    }
  }

  if (validSubs.length !== subs.length) {
    await supabase.from('users').update({ push_subscriptions: validSubs }).eq('id', userId);
  }

  return { sent, badge };
}
