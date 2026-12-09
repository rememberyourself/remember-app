-- v27: clients log in with a one-time code sent to their email address.
--
-- users.email     invited address (lower case). Only rows with an email can
--                 request a code. Coach and legacy code accounts keep NULL.
-- users.language  'de' | 'en' — language of the welcome and code mails.
--
-- login_codes and auth_events are only ever touched by the service role
-- (api/auth-*.mjs). RLS is on and there are no policies, so the anon and
-- authenticated roles cannot read or write them at all.

ALTER TABLE users ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'de';
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_language_check;
ALTER TABLE users ADD CONSTRAINT users_language_check CHECK (language IN ('de', 'en'));
CREATE UNIQUE INDEX IF NOT EXISTS users_email_key ON users (lower(email)) WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS login_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL,                -- lower case
  code_hash   text NOT NULL,                -- HMAC-SHA256(code), never the code
  expires_at  timestamptz NOT NULL,
  attempts    int NOT NULL DEFAULT 0,       -- wrong guesses against this code
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_codes_email_idx ON login_codes (email, created_at DESC);
ALTER TABLE login_codes ENABLE ROW LEVEL SECURITY;

-- Rate-limit ledger: one row per code request / failed verification.
-- email_hash and ip_hash are HMACs, so the table holds no addresses.
CREATE TABLE IF NOT EXISTS auth_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('request', 'verify_fail')),
  email_hash  text,
  ip_hash     text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_events_email_idx ON auth_events (kind, email_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS auth_events_ip_idx ON auth_events (kind, ip_hash, created_at DESC);
ALTER TABLE auth_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON login_codes FROM anon, authenticated;
REVOKE ALL ON auth_events FROM anon, authenticated;

-- Clients may edit their own profile row (avatar, practices, ...) but not the
-- address their login codes go to. Same guard as 003, plus email.
CREATE OR REPLACE FUNCTION public.guard_users_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.request_role() IN ('', 'service_role', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  IF public.get_user_role() = 'coach' THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.code IS DISTINCT FROM OLD.code
     OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
     OR NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'changing id, role, code, email or auth_user_id is not allowed'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;
