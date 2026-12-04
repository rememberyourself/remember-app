import { sendPushToUser } from './_lib/push.mjs';
import { getAdmin, requireAuth, ownsCheckin } from './_lib/auth.mjs';

const supabase = getAdmin();

// v20: the conversation analysis is gone. This endpoint only delivers the
// notifications for a new reply — no Whisper, no Anthropic, no error text
// that ends up on the coach's check-in card.

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const ctx = await requireAuth(req, res);
  if (!ctx) return;

  const { checkinId, replyFrom, replyType, replyText } = req.body || {};
  if (!checkinId) {
    return res.status(400).json({ error: 'checkinId required' });
  }

  // Clients: only their own thread, and only as themselves.
  if (ctx.user.role !== 'coach') {
    if (replyFrom === 'coach') {
      return res.status(403).json({ error: 'Coach role required' });
    }
    if (!(await ownsCheckin(supabase, ctx.user.id, checkinId))) {
      return res.status(403).json({ error: 'Not your check-in' });
    }
  }

  try {
    // 1. Telegram (check-in threads only) + push when the client replies
    if (replyFrom === 'client') {
      const { data: checkin } = await supabase.from('checkins').select('user_id, kind').eq('id', checkinId).single();
      const { data: user } = await supabase.from('users').select('name').eq('id', checkin?.user_id).single();
      const clientName = user?.name || 'Unknown';
      const preview = replyType === 'text' ? (replyText?.substring(0, 100) || '(empty)') : `🎥 ${replyType} message`;

      // Telegram only for replies in a check-in thread (v25). Replies in an
      // old v22 message thread are messages: push only.
      const token = process.env.TELEGRAM_BOT_TOKEN;
      if (token && checkin?.kind !== 'message') {
        const message = `💬 Reply from ${clientName}\n${preview}\n📎 Check-in: ${checkinId.substring(0, 8)}...`;
        await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: '1379182535', text: message }),
        }).catch(() => {});
      }

      try {
        console.log(`🔔 Sending coach notification for reply from ${clientName}`);
        const { data: coaches, error: coachError } = await supabase.from('users').select('id').eq('role', 'coach');

        if (coachError) {
          console.error(`⚠️ Coach lookup error:`, coachError.message);
        } else if (!coaches?.length) {
          console.log(`⚠️ No coaches found in database`);
        } else {
          console.log(`📬 Found ${coaches.length} coach(es), sending notifications`);
          for (const coach of coaches) {
            try {
              const result = await sendPushToUser(supabase, coach.id, {
                title: `💬 Reply from ${clientName}`,
                body: preview,
                url: '/coach',
              });
              console.log(`✅ Push to coach ${coach.id}: sent=${result.sent}`);
            } catch (e) {
              console.error(`⚠️ Coach push failed for ${coach.id}:`, e.message);
            }
          }
        }
      } catch (e) {
        console.error(`⚠️ Coach push error:`, e.message);
      }
    }

    // 2. Push to the client when the coach replies
    else if (replyFrom === 'coach') {
      try {
        const { data: checkinRow } = await supabase.from('checkins').select('user_id').eq('id', checkinId).single();
        if (checkinRow?.user_id) {
          const result = await sendPushToUser(supabase, checkinRow.user_id, {
            title: 'New message from your coach',
            body: replyText?.substring(0, 100) || 'Your coach sent you a response',
            url: '/dashboard',
          });
          console.log(`✅ Push to client ${checkinRow.user_id}: sent=${result.sent}`);
        }
      } catch (e) {
        console.error(`⚠️ Client push failed:`, e.message);
      }
    }

    return res.status(200).json({ status: 'notified', checkinId });
  } catch (err) {
    console.error(`❌ process-reply error:`, err.message);
    return res.status(200).json({ status: 'error', error: err.message });
  }
}

export const config = {
  maxDuration: 30, // notifications only since v20
};
