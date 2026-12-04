-- Remember App — vollständiges Schema der App-Tabellen (Stand 01.12.2026)
--
-- Diese Datei beschreibt den KOMPLETTEN Zielzustand und ist idempotent: auf
-- einem frischen Supabase-Projekt baut sie alles auf, auf dem bestehenden
-- Projekt ändert sie nichts. Sie ist die einzige Datei, die
-- scripts/isolate-to-new-project.sh einspielt.
--
-- Die Dateien 001–003 sind die historischen Einzelschritte auf dem alten,
-- gemeinsam mit dem Finance-Dashboard genutzten Projekt, 004 der Gelesen-Status
-- des Coach (02.12.2026, eigenes Projekt), 005 die Nachrichten ohne Check-in
-- (04.12.2026). Deren Inhalt ist hier vollständig enthalten.
--
-- NICHT enthalten (gehören dem Finance-Dashboard, nicht dieser App):
-- dashboard_items, dashboard_status, finance_indicators.
-- Enthält keine Schlüssel, Passwörter und keine Daten.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ============================================================ Tabellen

CREATE TABLE IF NOT EXISTS public.users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name               text NOT NULL,
  role               text NOT NULL CHECK (role IN ('coach', 'client')),
  code               text NOT NULL UNIQUE,
  avatar             text,
  custom_practices   jsonb DEFAULT '[]'::jsonb,
  resources          jsonb DEFAULT '[]'::jsonb,
  created_at         timestamptz DEFAULT now(),
  auth_user_id       uuid REFERENCES auth.users(id),
  last_seen          timestamptz,
  push_subscriptions jsonb NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS public.checkins (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  date                  text NOT NULL,
  ratings               jsonb DEFAULT '{}'::jsonb,
  practices             jsonb DEFAULT '{}'::jsonb,
  media_type            text DEFAULT 'none'::text,
  text_note             text DEFAULT ''::text,
  media_path            text,
  ai_analysis           jsonb,
  coach_response        jsonb,
  conversation_analysis jsonb,
  created_at            timestamptz DEFAULT now(),
  coach_seen_at         timestamptz,
  -- 005: 'message' = Thread ohne Check-in; zählt nirgends als Check-in.
  kind                  text NOT NULL DEFAULT 'checkin' CONSTRAINT checkins_kind_check CHECK (kind IN ('checkin', 'message')),
  started_by            text NOT NULL DEFAULT 'client' CONSTRAINT checkins_started_by_check CHECK (started_by IN ('client', 'coach')),
  CONSTRAINT checkins_coach_start_is_message CHECK (started_by = 'client' OR kind = 'message')
);

-- Bestehende Projekte (Tabelle schon da): Spalten aus 005 nachziehen.
ALTER TABLE public.checkins ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'checkin';
ALTER TABLE public.checkins ADD COLUMN IF NOT EXISTS started_by text NOT NULL DEFAULT 'client';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'checkins_kind_check') THEN
    ALTER TABLE public.checkins ADD CONSTRAINT checkins_kind_check CHECK (kind IN ('checkin', 'message'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'checkins_started_by_check') THEN
    ALTER TABLE public.checkins ADD CONSTRAINT checkins_started_by_check CHECK (started_by IN ('client', 'coach'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'checkins_coach_start_is_message') THEN
    ALTER TABLE public.checkins ADD CONSTRAINT checkins_coach_start_is_message CHECK (started_by = 'client' OR kind = 'message');
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.replies (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkin_id  uuid NOT NULL REFERENCES public.checkins(id) ON DELETE CASCADE,
  "from"      text NOT NULL CHECK ("from" IN ('client', 'coach')),
  type        text DEFAULT 'text'::text,
  media_path  text,
  text        text DEFAULT ''::text,
  timestamp   timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_users_auth_user_id ON public.users (auth_user_id);
CREATE INDEX IF NOT EXISTS idx_checkins_user_id   ON public.checkins (user_id);
CREATE INDEX IF NOT EXISTS idx_checkins_date      ON public.checkins (date DESC);
CREATE INDEX IF NOT EXISTS idx_replies_checkin_id ON public.replies (checkin_id);

-- Ungelesene Check-ins des Coach (Badge-Zähler). Teilindex, siehe Migration 004.
CREATE INDEX IF NOT EXISTS idx_checkins_coach_unseen
  ON public.checkins (user_id) WHERE coach_seen_at IS NULL;

-- ============================================================ Rechte
-- anon braucht auf keiner App-Tabelle etwas: die App arbeitet ausschliesslich
-- mit angemeldeten Benutzern, der Login läuft über /auth, nicht über PostgREST.
-- RLS schützt zwar auch so, aber ein Recht, das nicht existiert, kann keine
-- künftige Policy versehentlich öffnen.

REVOKE ALL ON public.users, public.checkins, public.replies FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.users, public.checkins, public.replies TO authenticated;
GRANT ALL ON public.users, public.checkins, public.replies TO service_role;

-- ============================================================ Funktionen

-- Rolle des angemeldeten App-Benutzers. Wird von jeder Policy aufgerufen und
-- muss daher für authenticated ausführbar bleiben.
CREATE OR REPLACE FUNCTION public.get_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT role FROM public.users WHERE auth_user_id = auth.uid() LIMIT 1;
$$;

-- Rolle des AUFRUFERS laut JWT. Achtung: in einer SECURITY-DEFINER-Funktion
-- ist current_user der Eigentümer, nicht der Aufrufer — darauf darf keine
-- Prüfung aufbauen. Leeres Ergebnis heisst: direkte Datenbankverbindung.
CREATE OR REPLACE FUNCTION public.request_role()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::json ->> 'role', '');
$$;

-- Setzt E-Mail und Passwort eines Auth-Benutzers, wenn der Coach den Code
-- eines Klienten ändert (api/update-client.mjs). SECURITY DEFINER, deshalb
-- ausschliesslich für service_role ausführbar.
CREATE OR REPLACE FUNCTION public.update_auth_credentials(user_id uuid, new_email text, new_password text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions, pg_temp
AS $$
BEGIN
  UPDATE auth.users
     SET email = new_email,
         encrypted_password = crypt(new_password, gen_salt('bf'))
   WHERE id = user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.update_auth_credentials(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_auth_credentials(uuid, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.update_auth_credentials(uuid, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.update_auth_credentials(uuid, text, text) TO service_role;

-- ============================================================ Row Level Security

ALTER TABLE public.users    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checkins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.replies  ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_select ON public.users;
CREATE POLICY users_select ON public.users
  FOR SELECT USING (auth_user_id = auth.uid() OR public.get_user_role() = 'coach');

DROP POLICY IF EXISTS users_insert ON public.users;
CREATE POLICY users_insert ON public.users
  FOR INSERT WITH CHECK (public.get_user_role() = 'coach');

-- Klienten dürfen ihre eigene Zeile pflegen (avatar, last_seen,
-- custom_practices, push_subscriptions). Welche Spalten tabu sind, regelt der
-- Trigger weiter unten — eine Policy kann OLD und NEW nicht vergleichen.
DROP POLICY IF EXISTS users_update ON public.users;
CREATE POLICY users_update ON public.users
  FOR UPDATE USING (auth_user_id = auth.uid() OR public.get_user_role() = 'coach')
  WITH CHECK (auth_user_id = auth.uid() OR public.get_user_role() = 'coach');

DROP POLICY IF EXISTS users_delete ON public.users;
CREATE POLICY users_delete ON public.users
  FOR DELETE USING (public.get_user_role() = 'coach');

DROP POLICY IF EXISTS checkins_select ON public.checkins;
CREATE POLICY checkins_select ON public.checkins
  FOR SELECT USING (
    public.get_user_role() = 'coach'
    OR user_id IN (SELECT id FROM public.users WHERE auth_user_id = auth.uid())
  );

DROP POLICY IF EXISTS checkins_insert ON public.checkins;
CREATE POLICY checkins_insert ON public.checkins
  FOR INSERT WITH CHECK (
    public.get_user_role() = 'coach'
    OR user_id IN (SELECT id FROM public.users WHERE auth_user_id = auth.uid())
  );

DROP POLICY IF EXISTS checkins_update ON public.checkins;
CREATE POLICY checkins_update ON public.checkins
  FOR UPDATE USING (public.get_user_role() = 'coach');

DROP POLICY IF EXISTS checkins_delete ON public.checkins;
CREATE POLICY checkins_delete ON public.checkins
  FOR DELETE USING (public.get_user_role() = 'coach');

DROP POLICY IF EXISTS replies_select ON public.replies;
CREATE POLICY replies_select ON public.replies
  FOR SELECT USING (
    public.get_user_role() = 'coach'
    OR checkin_id IN (
      SELECT c.id FROM public.checkins c
      JOIN public.users u ON c.user_id = u.id
      WHERE u.auth_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS replies_insert ON public.replies;
CREATE POLICY replies_insert ON public.replies
  FOR INSERT WITH CHECK (
    public.get_user_role() = 'coach'
    OR checkin_id IN (
      SELECT c.id FROM public.checkins c
      JOIN public.users u ON c.user_id = u.id
      WHERE u.auth_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS replies_update ON public.replies;
CREATE POLICY replies_update ON public.replies
  FOR UPDATE USING (public.get_user_role() = 'coach');

DROP POLICY IF EXISTS replies_delete ON public.replies;
CREATE POLICY replies_delete ON public.replies
  FOR DELETE USING (public.get_user_role() = 'coach');

-- ============================================================ Trigger

-- Ohne diesen Trigger kann ein Klient seine eigene Zeile auf role = 'coach'
-- setzen und sieht danach alle Klienten samt ihren Check-ins. Live bewiesen
-- am 01.12.2026.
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
     OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id THEN
    RAISE EXCEPTION 'changing id, role, code or auth_user_id is not allowed'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_users_privileged_columns ON public.users;
CREATE TRIGGER guard_users_privileged_columns
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.guard_users_privileged_columns();

-- Ohne diesen Trigger kann ein Klient in seinem eigenen Thread eine Antwort
-- mit from = 'coach' einfügen.
CREATE OR REPLACE FUNCTION public.guard_replies_author()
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

  IF NEW."from" IS DISTINCT FROM 'client' THEN
    RAISE EXCEPTION 'clients may only write replies as client'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_replies_author ON public.replies;
CREATE TRIGGER guard_replies_author
  BEFORE INSERT OR UPDATE ON public.replies
  FOR EACH ROW EXECUTE FUNCTION public.guard_replies_author();

-- Ohne diesen Trigger kann ein Klient eine Zeile mit started_by = 'coach' oder
-- eigener coach_response anlegen (gefälschte «Nachricht von Oliver») oder sie
-- per coach_seen_at als gelesen markieren. Migration 005.
CREATE OR REPLACE FUNCTION public.guard_checkins_insert()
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

  IF NEW.started_by IS DISTINCT FROM 'client'
     OR NEW.coach_response IS NOT NULL
     OR NEW.coach_seen_at IS NOT NULL THEN
    RAISE EXCEPTION 'clients may only create their own check-ins and messages'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_checkins_insert ON public.checkins;
CREATE TRIGGER guard_checkins_insert
  BEFORE INSERT ON public.checkins
  FOR EACH ROW EXECUTE FUNCTION public.guard_checkins_insert();

-- ============================================================ Storage
-- Medien liegen in Cloudflare R2, nicht in Supabase Storage. Es wird absichtlich
-- KEIN Bucket angelegt. Falls doch einmal einer entsteht: niemals public.
