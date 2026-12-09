import crypto from 'node:crypto';
import { requireCoach } from './_lib/auth.mjs';
import { normalizeEmail, issueCode, supabaseStore } from './_lib/loginCodes.mjs';
import { composeMail, sendMail, firstName } from './_lib/mailer.mjs';
import { isProgram } from './_lib/mailTemplates.mjs';

// v27: the coach invites a client by email address. The client gets a welcome
// mail with a one-time code and logs in with address + code from then on.
// There is no password and no shared code any more.
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Creating clients means creating auth users — coach only.
  const ctx = await requireCoach(req, res);
  if (!ctx) return;
  const supabase = ctx.admin;

  const { name, email: rawEmail, language: rawLanguage, program } = req.body || {};
  const email = normalizeEmail(rawEmail);
  // English is the default; German only when asked for.
  const language = rawLanguage === 'de' ? 'de' : 'en';
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'Name required' });
  }
  if (!email) {
    return res.status(400).json({ error: 'Valid email required' });
  }
  // The programme only picks the reply line in the welcome mail. It is not
  // stored (users has no column for it).
  if (!isProgram(program)) {
    return res.status(400).json({ error: 'Programme required' });
  }

  try {
    const { data: taken } = await supabase.from('users').select('id').eq('email', email).maybeSingle();
    if (taken) return res.status(409).json({ error: 'This email is already invited' });

    // No password is set, so this account can only be entered with a mailed code.
    let { data: authData, error: authError } = await supabase.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { name: name.trim(), role: 'client' },
    });
    if (authError && /already|registered|exists/i.test(authError.message)) {
      // A deleted client leaves its auth user behind. Reuse it, but only when
      // no app profile is attached to it any more.
      const orphan = await findOrphanAuthUser(supabase, email);
      if (!orphan) return res.status(409).json({ error: 'This email is already in use' });
      authData = { user: orphan };
      authError = null;
    }
    if (authError) {
      console.error('Auth create error:', authError.message);
      return res.status(500).json({ error: 'Failed to create auth user' });
    }

    // users.code stays unique and NOT NULL; for mail accounts it is an internal
    // marker that matches no login.
    const marker = `MAIL-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const { data: user, error: userError } = await supabase
      .from('users')
      .insert({ name: name.trim(), role: 'client', code: marker, email, language, auth_user_id: authData.user.id })
      .select('id')
      .single();
    if (userError) {
      await supabase.auth.admin.deleteUser(authData.user.id);
      console.error('User create error:', userError.message);
      return res.status(500).json({ error: 'Failed to create user' });
    }

    let mailSent = false;
    try {
      const code = await issueCode(supabaseStore(supabase), email);
      await sendMail(composeMail('welcome', { language, firstName: firstName(name), code, to: email, program }));
      mailSent = true;
    } catch (err) {
      console.error('Welcome mail failed:', err.message);
    }

    return res.status(200).json({ id: user.id, email, language, mailSent });
  } catch (err) {
    console.error('Invite error:', err.message);
    return res.status(500).json({ error: 'Server error' });
  }
}

async function findOrphanAuthUser(supabase, email) {
  const { data } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
  const authUser = (data?.users || []).find((u) => (u.email || '').toLowerCase() === email);
  if (!authUser) return null;
  const { data: linked } = await supabase.from('users').select('id').eq('auth_user_id', authUser.id).maybeSingle();
  return linked ? null : authUser;
}
