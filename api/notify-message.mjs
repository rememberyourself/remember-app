import { sendPushToUser } from './_lib/push.mjs';
import { getAdmin, requireAuth } from './_lib/auth.mjs';
import { messagePreview } from './_lib/chatRules.mjs';

const supabase = getAdmin();

// v23 chat: notifications for one new chat message. The caller only names the
// message; who wrote it, to whom and what it says is read from the database,
// never taken from the request. Only the sender may announce a message, and
// only while it is fresh — no replaying old messages into someone's phone.
// v25: no Telegram line for chat messages any more (Oliver 04.12.: the in-app
// badges and pushes work now; Telegram only announces check-ins).
const FRESH_MS = 10 * 60 * 1000;

/** Wording of the push. Pure, exported for the tests. */
export function messageNotification(message, { clientName, coachName }) {
  const preview = messagePreview(message) || '(empty)';
  if (message.sender === 'client') {
    return {
      push: { title: `✉️ ${clientName}`, body: preview, url: `/coach/client/${message.client_id}?tab=messages` },
    };
  }
  return {
    push: { title: coachName || 'Oliver', body: preview, url: '/messages' },
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const ctx = await requireAuth(req, res);
  if (!ctx) return;

  const { messageId } = req.body || {};
  if (!messageId || typeof messageId !== 'string') {
    return res.status(400).json({ error: 'messageId required' });
  }

  const { data: message } = await supabase.from('messages').select('*').eq('id', messageId).single();
  if (!message) return res.status(404).json({ error: 'message not found' });

  const isCoach = ctx.user.role === 'coach';
  const isSender = isCoach
    ? message.sender === 'coach'
    : message.sender === 'client' && message.client_id === ctx.user.id;
  if (!isSender) {
    return res.status(403).json({ error: 'Only the sender may announce a message' });
  }
  if (Date.now() - new Date(message.created_at).getTime() > FRESH_MS) {
    return res.status(200).json({ status: 'stale' });
  }

  try {
    const { data: client } = await supabase.from('users').select('name').eq('id', message.client_id).single();
    const n = messageNotification(message, {
      clientName: client?.name || 'Unknown',
      coachName: isCoach ? ctx.user.name : 'Oliver',
    });

    if (message.sender === 'client') {
      const { data: coaches } = await supabase.from('users').select('id').eq('role', 'coach');
      let sent = 0;
      for (const coach of coaches || []) {
        const r = await sendPushToUser(supabase, coach.id, n.push)
          .catch(e => { console.error('⚠️ Coach push failed:', e.message); return { sent: 0 }; });
        sent += r.sent || 0;
      }
      return res.status(200).json({ status: 'notified', to: 'coach', sent });
    }

    const r = await sendPushToUser(supabase, message.client_id, n.push);
    return res.status(200).json({ status: 'notified', to: 'client', sent: r.sent || 0 });
  } catch (err) {
    console.error('notify-message error:', err.message);
    return res.status(200).json({ status: 'error', error: err.message });
  }
}

export const config = {
  maxDuration: 30,
};
