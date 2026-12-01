import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).send('Method not allowed');
  }

  const { userId, subscription } = req.body || {};
  if (!userId || !subscription?.endpoint) {
    return res.status(400).json({ error: 'userId and subscription required' });
  }

  try {
    // Subscriptions live in their own column. The old code attached them to
    // users.resources, which the Toolbox uses as a JSON array — a property set
    // on an array is dropped on serialization, so nothing was ever saved.
    const { data: user, error } = await supabase
      .from('users')
      .select('push_subscriptions')
      .eq('id', userId)
      .single();

    if (error) {
      console.error('push-subscribe lookup error:', error.message);
      return res.status(404).json({ error: 'User not found' });
    }

    const subs = Array.isArray(user.push_subscriptions) ? user.push_subscriptions : [];
    if (!subs.some(s => s.endpoint === subscription.endpoint)) {
      subs.push(subscription);
    }

    const { error: updateError } = await supabase
      .from('users')
      .update({ push_subscriptions: subs })
      .eq('id', userId);

    if (updateError) {
      console.error('push-subscribe update error:', updateError.message);
      return res.status(500).json({ error: updateError.message });
    }

    console.log(`✅ Push subscription saved for user ${userId} (${subs.length} total)`);
    return res.status(200).json({ ok: true, count: subs.length });
  } catch (err) {
    console.error('push-subscribe error:', err.message);
    return res.status(500).json({ error: err.message });
  }
}
