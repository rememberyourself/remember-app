import { getAdmin } from './_lib/auth.mjs';
import { verifyCode, supabaseStore, clientIp } from './_lib/loginCodes.mjs';
import { sessionForAuthUser } from './_lib/session.mjs';

// Public: exchange email + code for a Supabase session. The client stores it
// with supabase.auth.setSession() and stays signed in from then on.
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const admin = getAdmin();
    const result = await verifyCode(supabaseStore(admin), {
      email: req.body?.email, code: req.body?.code, ip: clientIp(req),
    });
    if (result.status === 'rate_limited') {
      return res.status(429).json({ error: 'Too many attempts. Please wait and request a new code.' });
    }
    if (result.status !== 'ok' || !result.client.auth_user_id) {
      return res.status(401).json({ error: 'Invalid or expired code' });
    }
    const session = await sessionForAuthUser(admin, result.client.auth_user_id);
    return res.status(200).json({ session });
  } catch (err) {
    console.error('auth-verify-code error:', err.message);
    return res.status(500).json({ error: 'Server error' });
  }
}
