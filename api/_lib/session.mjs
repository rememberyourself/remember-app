import { createClient } from '@supabase/supabase-js';

/**
 * Open a Supabase session for an existing auth user without a password:
 * the admin API mints a magic-link token (no mail is sent), which a throwaway
 * client exchanges for a session right away. Throwaway on purpose — verifyOtp
 * stores the session in the client, and the shared service client must never
 * start acting as a user.
 * Returns { access_token, refresh_token, expires_at }.
 */
export async function sessionForAuthUser(admin, authUserId) {
  const { data: got, error: getErr } = await admin.auth.admin.getUserById(authUserId);
  if (getErr || !got?.user?.email) throw new Error('auth user not found');

  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: 'magiclink', email: got.user.email });
  const tokenHash = link?.properties?.hashed_token;
  if (linkErr || !tokenHash) throw new Error(`generateLink failed: ${linkErr?.message || 'no token'}`);

  const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_KEY;
  const temp = createClient(process.env.SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await temp.auth.verifyOtp({ token_hash: tokenHash, type: 'magiclink' });
  if (error || !data?.session) throw new Error(`verifyOtp failed: ${error?.message || 'no session'}`);
  const { access_token, refresh_token, expires_at } = data.session;
  return { access_token, refresh_token, expires_at };
}
