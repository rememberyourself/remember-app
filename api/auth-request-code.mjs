import { getAdmin } from './_lib/auth.mjs';
import { requestCode, supabaseStore, clientIp } from './_lib/loginCodes.mjs';
import { composeMail, sendMail, firstName } from './_lib/mailer.mjs';

// Public: a client asks for a login code. The answer is always the same,
// whether or not the address belongs to an invited client.
const MIN_DURATION_MS = 4000;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const started = Date.now();
  let result = { status: 'ok' };
  try {
    const store = supabaseStore(getAdmin());
    result = await requestCode(store, { email: req.body?.email, ip: clientIp(req) }, (client, code) =>
      sendMail(composeMail('code', { language: client.language, firstName: firstName(client.name), code, to: client.email })));
  } catch (err) {
    console.error('auth-request-code error:', err.message);
  }
  // Pad the response time so a sent mail is not visible in the timing.
  const wait = MIN_DURATION_MS - (Date.now() - started);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));

  if (result.status === 'rate_limited') {
    return res.status(429).json({ error: 'Too many requests. Please wait a few minutes.' });
  }
  return res.status(200).json({ ok: true });
}
