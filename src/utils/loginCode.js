import { supabase } from './supabase';

// The only two /api calls made without a session: they are what creates one.
// Both endpoints answer without revealing whether an address is invited.

async function post(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

export async function requestLoginCode(email) {
  const { status, data } = await post('/api/auth-request-code', { email });
  if (status === 429) throw new Error(data.error || 'Too many requests. Please wait a few minutes.');
  if (status !== 200) throw new Error('Could not send a code. Please try again.');
}

export async function verifyLoginCode(email, code) {
  const { status, data } = await post('/api/auth-verify-code', { email, code });
  if (status === 429) throw new Error(data.error || 'Too many attempts. Please wait and request a new code.');
  if (status !== 200 || !data.session) throw new Error('This code is not valid or has expired.');
  const { error } = await supabase.auth.setSession({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
  });
  if (error) throw new Error('Could not sign in. Please try again.');
}
