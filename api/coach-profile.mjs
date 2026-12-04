import { requireAuth } from './_lib/auth.mjs';

/**
 * The coach as the client sees him (v25): name and profile picture for the
 * chat header and the «From Oliver» card. Clients may not read the coach's
 * users row (RLS), so this endpoint hands out exactly these two fields —
 * nothing else of the row. The picture itself is still signed through
 * /api/media-url (allowedMediaKeys lets every client read the coach avatar).
 */

/** The coach whose picture the app shows: the first coach with a picture. Pure, for the tests. */
export function pickCoach(rows) {
  const list = rows || [];
  const coach = list.find(r => r?.avatar) || list[0] || null;
  return coach ? { name: coach.name || null, avatar: coach.avatar || null } : { name: null, avatar: null };
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const ctx = await requireAuth(req, res);
  if (!ctx) return;

  try {
    const { data } = await ctx.admin
      .from('users')
      .select('name, avatar')
      .eq('role', 'coach')
      .order('created_at', { ascending: true });
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.status(200).json(pickCoach(data));
  } catch (err) {
    console.error('coach-profile error:', err.message);
    return res.status(500).json({ error: 'Failed to load coach profile' });
  }
}
