import { requireAuth } from './_lib/auth.mjs';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).send('Method not allowed');
  }

  const ctx = await requireAuth(req, res);
  if (!ctx) return;
  const supabase = ctx.admin;

  // The subscription always lands on the caller's own row. A userId from the
  // body is ignored on purpose — otherwise anyone could push to anyone.
  const userId = ctx.user.id;
  const { subscription } = req.body || {};
  if (!subscription?.endpoint) {
    return res.status(400).json({ error: 'subscription required' });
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
