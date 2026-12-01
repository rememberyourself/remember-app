import { createClient } from '@supabase/supabase-js';
import { sendPushToUser } from './_lib/push.mjs';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).send('Method not allowed');
  }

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
