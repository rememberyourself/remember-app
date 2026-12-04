import { sendPushToUser } from './_lib/push.mjs';
import { getAdmin, requireAuth, ownsCheckin } from './_lib/auth.mjs';

const supabase = getAdmin();

// v20: the AI analysis is gone. This endpoint only sends notifications now
// (Telegram + coach push). No Whisper, no Anthropic, nothing that can fail
// with a provider error the coach then has to read on the check-in card.

/**
 * Wording for a client's message without a check-in (v22): no scales, just a
 * preview. Exported pure for the tests.
 */
export function messageNotification(checkin, clientName) {
  const type = checkin.media_type || 'text';
  const preview = type === 'video' ? '🎥 Video message'
    : type === 'audio' ? '🎙 Voice message'
    : (checkin.text_note || '').substring(0, 100) || '(empty)';
  return {
    telegram: `✉️ Message from ${clientName}\n${preview}`,
    push: { title: `✉️ Message from ${clientName}`, body: preview, url: '/coach' },
  };
}

async function sendMessageNotifications(checkin, clientName) {
  const n = messageNotification(checkin, clientName);
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (token) {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: '1379182535', text: n.telegram }),
    }).catch(() => {});
  }
  try {
    const { data: coaches } = await supabase.from('users').select('id').eq('role', 'coach');
    for (const coach of coaches || []) {
      await sendPushToUser(supabase, coach.id, n.push)
        .catch(e => console.error(`⚠️ Coach push failed:`, e.message));
    }
  } catch (e) {
    console.error(`⚠️ Coach push error:`, e.message);
  }
}

async function sendNotifications(checkin, clientName, mediaType) {
  const r = checkin.ratings || {};

  // Telegram
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (token) {
    const message = `🔔 New Check-in from ${clientName}\n📊 Heart: ${r.heart || '-'} | Mind: ${r.mind || '-'} | Presence: ${r.presence || '-'} | Energy: ${r.energy || '-'} | Connection: ${r.connection || '-'}\n🎥 Type: ${mediaType || 'none'}\n📅 ${checkin.date || new Date().toISOString().split('T')[0]}`;
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: '1379182535', text: message }),
    }).catch(() => {});
  }

  // Push to coaches
  try {
    const { data: coaches } = await supabase.from('users').select('id').eq('role', 'coach');
    if (coaches?.length) {
      const pushBody = `📊 Heart: ${r.heart || '-'} | Mind: ${r.mind || '-'} | Presence: ${r.presence || '-'}\n🎥 ${mediaType || 'text'}`;
      for (const coach of coaches) {
        await sendPushToUser(supabase, coach.id, {
          title: `🔔 New check-in from ${clientName}`,
          body: pushBody,
          url: '/coach',
        }).catch(e => console.error(`⚠️ Coach push failed:`, e.message));
      }
      console.log(`📱 Coach push sent to ${coaches.length} coach(es)`);
    }
  } catch (e) {
    console.error(`⚠️ Coach push error:`, e.message);
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const ctx = await requireAuth(req, res);
  if (!ctx) return;

  const { checkinId, notifyOnly } = req.body || {};
  if (!checkinId) {
    return res.status(400).json({ error: 'checkinId required' });
  }

  // A client may only announce their own check-in. The guard stays in place
  // so no client can reach anything beyond the notification path.
  if (ctx.user.role !== 'coach') {
    if (!notifyOnly) {
      return res.status(403).json({ error: 'Coach role required' });
    }
    if (!(await ownsCheckin(supabase, ctx.user.id, checkinId))) {
      return res.status(403).json({ error: 'Not your check-in' });
    }
  }

  try {
    console.log(`🔔 Notifying for check-in ${checkinId}${notifyOnly ? ' (notify only)' : ''}`);

    const { data: checkin } = await supabase.from('checkins').select('*').eq('id', checkinId).single();
    if (!checkin) return res.status(200).json({ status: 'no checkin' });

    const { data: clientUser } = await supabase.from('users').select('name').eq('id', checkin.user_id).single();
    const clientName = clientUser?.name || 'Unknown';
    const mediaType = checkin.media_type;

    // Notify only mode — send notifications and return
    if (notifyOnly) {
      if (checkin.kind === 'message') {
        // The coach wrote it himself — nothing to announce to the coach.
        if (checkin.started_by === 'coach') {
          return res.status(200).json({ status: 'skipped', checkinId });
        }
        await sendMessageNotifications(checkin, clientName);
        return res.status(200).json({ status: 'notified', kind: 'message', checkinId });
      }
      await sendNotifications(checkin, clientName, mediaType);
      return res.status(200).json({ status: 'notified', checkinId });
    }

    // Anything other than notifyOnly asked for the analysis that v20 removed.
    return res.status(410).json({ status: 'analysis removed', checkinId });
  } catch (err) {
    console.error(`❌ process-checkin error:`, err.message);
    // Deliberately nothing written to the check-in: an error here is a
    // notification problem, not something the coach should read on the card.
    return res.status(200).json({ status: 'error', error: err.message });
  }
}

export const config = {
  maxDuration: 30, // notifications only since v20
};
