import { supabase } from './supabase';

/**
 * fetch() against our own /api/* endpoints with the Supabase access token
 * attached. Every endpoint runs on the service-role key and therefore checks
 * this token server-side; without it the call is rejected with 401.
 */
export async function authFetch(url, { method = 'POST', body, headers } = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) throw new Error('Not signed in');

  return fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(headers || {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
