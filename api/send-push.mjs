import { sendPushToUser } from './_lib/push.mjs';
import { requireCoach } from './_lib/auth.mjs';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).send('Method not allowed');
  }

  // Free-text notifications to any user — coach only.
  const ctx = await requireCoach(req, res);
  if (!ctx) return;
  const supabase = ctx.admin;

  const { userId, title, body, url } = req.body || {};
  if (!userId) {
    return res.status(400).json({ error: 'userId required' });
  }

  try {
    const result = await sendPushToUser(supabase, userId, { title, body, url });
    return res.status(200).json(result);
  } catch (err) {
    console.error('send-push error:', err.message);
    return res.status(500).json({ error: err.message });
  }
}
