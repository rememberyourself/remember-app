import { createClient } from '@supabase/supabase-js';

// One service-role client per lambda instance. The service key bypasses RLS,
// which is exactly why every endpoint using it has to authenticate the caller
// itself — that is what this module is for.
let adminClient = null;
export function getAdmin() {
  if (!adminClient) {
    adminClient = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return adminClient;
}

export function bearerToken(req) {
  const header = req.headers?.authorization || req.headers?.Authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(String(header).trim());
  return match ? match[1].trim() : null;
}

/**
 * Verify the Supabase access token and resolve the app profile behind it.
 * Returns { admin, authUser, user } or { error: { status, message } }.
 */
export async function authenticate(req, adminOverride) {
  const token = bearerToken(req);
  if (!token) return { error: { status: 401, message: 'Authentication required' } };

  const admin = adminOverride || getAdmin();
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return { error: { status: 401, message: 'Invalid or expired token' } };

  const { data: row, error: rowError } = await admin
    .from('users')
    .select('id, name, role')
    .eq('auth_user_id', data.user.id)
    .single();
  if (rowError || !row) return { error: { status: 403, message: 'No app profile for this account' } };

  return { admin, authUser: data.user, user: { id: row.id, name: row.name, role: row.role } };
}

/** Any signed-in app user. Sends the error response itself and returns null. */
export async function requireAuth(req, res, adminOverride) {
  const ctx = await authenticate(req, adminOverride);
  if (ctx.error) {
    res.status(ctx.error.status).json({ error: ctx.error.message });
    return null;
  }
  return ctx;
}

/** Coach only. Sends the error response itself and returns null. */
export async function requireCoach(req, res, adminOverride) {
  const ctx = await authenticate(req, adminOverride);
  if (ctx.error) {
    res.status(ctx.error.status).json({ error: ctx.error.message });
    return null;
  }
  if (ctx.user.role !== 'coach') {
    res.status(403).json({ error: 'Coach role required' });
    return null;
  }
  return ctx;
}

/** True when the check-in belongs to the given app user id. */
export async function ownsCheckin(admin, appUserId, checkinId) {
  const { data } = await admin.from('checkins').select('user_id').eq('id', checkinId).single();
  return Boolean(data && data.user_id === appUserId);
}
