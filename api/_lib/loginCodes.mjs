// One-time login codes for clients (v27).
//
// Rules: 6 digits, stored only as HMAC, valid 10 minutes, single use, at most
// 5 wrong guesses per code, rate limits per address and per IP. The request
// endpoint answers the same for every address, known or not.
//
// All database access goes through a small "store" so the rules can be tested
// without Supabase (scripts/test-login-codes.mjs). supabaseStore() is the real one.

import crypto from 'node:crypto';

export const CODE_TTL_MS = 10 * 60 * 1000;
export const MAX_ATTEMPTS = 5;
export const LIMITS = {
  requestPerEmail15m: 3,
  requestPerEmailDay: 10,
  requestPerIpHour: 10,
  failPerEmailHour: 10,
  failPerIpHour: 20,
};
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

function secret() {
  const s = process.env.LOGIN_CODE_SECRET || process.env.SUPABASE_SERVICE_KEY;
  if (!s) throw new Error('no secret for login codes');
  return s;
}
const hmac = (value) => crypto.createHmac('sha256', secret()).update(value).digest('hex');

export function normalizeEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254 ? email : null;
}
export const normalizeCode = (raw) => {
  const code = String(raw || '').replace(/\s+/g, '');
  return /^\d{6}$/.test(code) ? code : null;
};
export const hashCode = (email, code) => hmac(`code:${email}:${code}`);
export const hashEmail = (email) => hmac(`email:${email}`);
export const hashIp = (ip) => hmac(`ip:${ip || 'unknown'}`);
export const newCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

export function clientIp(req) {
  const fwd = req.headers?.['x-forwarded-for'] || req.headers?.['x-real-ip'] || '';
  return String(fwd).split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
}

function equalHex(a, b) {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Create a fresh code for an address; older open codes stop working. Returns the code. */
export async function issueCode(store, email, now = Date.now()) {
  const code = newCode();
  await store.expireOpenCodes(email, now);
  await store.insertCode({ email, code_hash: hashCode(email, code), expires_at: new Date(now + CODE_TTL_MS).toISOString() });
  return code;
}

/**
 * Handle "send me a code". Never tells whether the address exists.
 * Returns { status: 'ok' | 'rate_limited' }. sendCode(client, code) mails it.
 */
export async function requestCode(store, { email: rawEmail, ip }, sendCode, now = Date.now()) {
  const email = normalizeEmail(rawEmail);
  const emailHash = email ? hashEmail(email) : null;
  const ipHash = hashIp(ip);

  const [byIp, byEmail15, byEmailDay] = await Promise.all([
    store.countEvents('request', { ipHash }, now - HOUR),
    emailHash ? store.countEvents('request', { emailHash }, now - 15 * MIN) : 0,
    emailHash ? store.countEvents('request', { emailHash }, now - 24 * HOUR) : 0,
  ]);
  await store.addEvent('request', { emailHash, ipHash });
  if (byIp >= LIMITS.requestPerIpHour || byEmail15 >= LIMITS.requestPerEmail15m || byEmailDay >= LIMITS.requestPerEmailDay) {
    return { status: 'rate_limited' };
  }
  if (!email) return { status: 'ok' };

  const client = await store.findClientByEmail(email);
  if (!client) return { status: 'ok' };

  const code = await issueCode(store, email, now);
  try {
    await sendCode(client, code);
  } catch (err) {
    console.error('login code mail failed:', err.message);
  }
  return { status: 'ok' };
}

/**
 * Check a code. Returns { status: 'ok', client } | { status: 'invalid' } | { status: 'rate_limited' }.
 * On 'ok' the code is spent.
 */
export async function verifyCode(store, { email: rawEmail, code: rawCode, ip }, now = Date.now()) {
  const email = normalizeEmail(rawEmail);
  const code = normalizeCode(rawCode);
  const emailHash = email ? hashEmail(email) : null;
  const ipHash = hashIp(ip);

  const [failsIp, failsEmail] = await Promise.all([
    store.countEvents('verify_fail', { ipHash }, now - HOUR),
    emailHash ? store.countEvents('verify_fail', { emailHash }, now - HOUR) : 0,
  ]);
  if (failsIp >= LIMITS.failPerIpHour || failsEmail >= LIMITS.failPerEmailHour) {
    return { status: 'rate_limited' };
  }

  const fail = async () => {
    await store.addEvent('verify_fail', { emailHash, ipHash });
    return { status: 'invalid' };
  };
  if (!email || !code) return fail();

  const row = await store.latestOpenCode(email);
  if (!row || row.used_at || new Date(row.expires_at).getTime() <= now || row.attempts >= MAX_ATTEMPTS) {
    return fail();
  }
  if (!equalHex(row.code_hash, hashCode(email, code))) {
    await store.addAttempt(row);
    return fail();
  }
  const spent = await store.markUsed(row.id, now);
  if (!spent) return fail();

  const client = await store.findClientByEmail(email);
  if (!client) return fail();
  return { status: 'ok', client };
}

/** The real store on the Supabase service client. */
export function supabaseStore(admin) {
  return {
    async countEvents(kind, { emailHash, ipHash }, sinceMs) {
      let q = admin.from('auth_events').select('id', { count: 'exact', head: true })
        .eq('kind', kind).gte('created_at', new Date(sinceMs).toISOString());
      q = emailHash ? q.eq('email_hash', emailHash) : q.eq('ip_hash', ipHash);
      const { count, error } = await q;
      if (error) throw new Error(`auth_events: ${error.message}`);
      return count || 0;
    },
    async addEvent(kind, { emailHash, ipHash }) {
      const { error } = await admin.from('auth_events').insert({ kind, email_hash: emailHash, ip_hash: ipHash });
      if (error) throw new Error(`auth_events: ${error.message}`);
    },
    async findClientByEmail(email) {
      const { data } = await admin.from('users')
        .select('id, name, email, language, auth_user_id')
        .eq('email', email).eq('role', 'client').maybeSingle();
      return data || null;
    },
    async expireOpenCodes(email, now) {
      const { error } = await admin.from('login_codes')
        .update({ expires_at: new Date(now).toISOString() })
        .eq('email', email).is('used_at', null).gt('expires_at', new Date(now).toISOString());
      if (error) throw new Error(`login_codes: ${error.message}`);
    },
    async insertCode(row) {
      const { error } = await admin.from('login_codes').insert(row);
      if (error) throw new Error(`login_codes: ${error.message}`);
    },
    async latestOpenCode(email) {
      const { data } = await admin.from('login_codes')
        .select('id, code_hash, expires_at, attempts, used_at')
        .eq('email', email).is('used_at', null)
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      return data || null;
    },
    async addAttempt(row) {
      // Compare-and-set so parallel guesses cannot share one attempt.
      await admin.from('login_codes').update({ attempts: row.attempts + 1 })
        .eq('id', row.id).eq('attempts', row.attempts);
    },
    async markUsed(id, now) {
      const { data } = await admin.from('login_codes')
        .update({ used_at: new Date(now).toISOString() })
        .eq('id', id).is('used_at', null).select('id');
      return Boolean(data && data.length);
    },
  };
}
