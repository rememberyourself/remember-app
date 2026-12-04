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

-- ============================================================ Chat (Migration 006, v23)
-- Eine Zeile = eine Blase im Chat Klient <-> Coach. Nur Text, Sprachnachricht,
-- Anhang (Foto/PDF/Office, max. 20 MB); kein Video. Die Übernahme der
-- v22-Nachrichten steht nur in 006 (auf einer frischen DB gibt es keine).

CREATE TABLE IF NOT EXISTS public.messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  sender      text NOT NULL CHECK (sender IN ('client', 'coach')),
  type        text NOT NULL CHECK (type IN ('text', 'audio', 'file')),
  body        text NOT NULL DEFAULT '' CHECK (char_length(body) <= 5000),
  media_path  text CHECK (media_path IS NULL OR media_path ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,255}$'),
  media_mime  text,
  media_name  text CHECK (media_name IS NULL OR char_length(media_name) <= 200),
  media_size  bigint CHECK (media_size IS NULL OR (media_size >= 0 AND media_size <= 20971520)),
  duration_ms integer CHECK (duration_ms IS NULL OR (duration_ms >= 0 AND duration_ms <= 900000)),
  created_at  timestamptz NOT NULL DEFAULT now(),
  read_at     timestamptz,
  -- Text braucht Text, Audio und Anhang brauchen eine Datei.
  CONSTRAINT messages_content CHECK (
    (type = 'text' AND char_length(btrim(body)) > 0 AND media_path IS NULL)
    OR (type IN ('audio', 'file') AND media_path IS NOT NULL)
  ),
  -- Kein Video im Chat.
  CONSTRAINT messages_no_video CHECK (media_mime IS NULL OR media_mime NOT ILIKE 'video/%'),
  CONSTRAINT messages_audio_ext CHECK (
    type <> 'audio' OR lower(media_path) ~ '\.(webm|m4a|ogg|mp3|wav|aac)$'
  ),
  CONSTRAINT messages_file_ext CHECK (
    type <> 'file' OR lower(media_path) ~ '\.(jpg|jpeg|png|gif|webp|heic|pdf|doc|docx|xls|xlsx|ppt|pptx|csv|txt)$'
  )
);

CREATE INDEX IF NOT EXISTS messages_client_created ON public.messages (client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS messages_unread ON public.messages (client_id, sender) WHERE read_at IS NULL;

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.messages FROM anon;
REVOKE ALL ON public.messages FROM authenticated;
-- Kein UPDATE: gelesen wird nur über mark_messages_read() gesetzt.
GRANT SELECT, INSERT, DELETE ON public.messages TO authenticated;
GRANT ALL ON public.messages TO service_role;

DROP POLICY IF EXISTS messages_select ON public.messages;
CREATE POLICY messages_select ON public.messages
  FOR SELECT USING (
    public.get_user_role() = 'coach'
    OR client_id IN (SELECT id FROM public.users WHERE auth_user_id = auth.uid())
  );

DROP POLICY IF EXISTS messages_insert ON public.messages;
CREATE POLICY messages_insert ON public.messages
  FOR INSERT WITH CHECK (
    public.get_user_role() = 'coach'
    OR client_id IN (SELECT id FROM public.users WHERE auth_user_id = auth.uid())
  );

-- Löschen nur der Coach (Aufräumen); in der App gibt es dafür keinen Knopf.
DROP POLICY IF EXISTS messages_delete ON public.messages;
CREATE POLICY messages_delete ON public.messages
  FOR DELETE USING (public.get_user_role() = 'coach');

-- Absender, Zeit und Gelesen-Status bestimmt der Server, nicht der Aufrufer:
-- ein Klient kann keine «Nachricht von Oliver» fälschen, nichts rückdatieren
-- und nichts als gelesen anlegen. Direkte DB-Verbindung und service_role
-- (Migration, Serverless) bleiben unberührt.
CREATE OR REPLACE FUNCTION public.guard_messages_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_role text;
BEGIN
  IF public.request_role() IN ('', 'service_role', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  caller_role := public.get_user_role();
  IF caller_role IS NULL THEN
    RAISE EXCEPTION 'no app profile' USING ERRCODE = '42501';
  END IF;

  IF NEW.sender IS DISTINCT FROM caller_role THEN
    RAISE EXCEPTION 'sender must be the caller (%)', caller_role USING ERRCODE = '42501';
  END IF;

  NEW.created_at := now();
  NEW.read_at := NULL;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_messages_insert ON public.messages;
CREATE TRIGGER guard_messages_insert
  BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.guard_messages_insert();

-- Gelesen setzen: immer nur die Nachrichten der ANDEREN Seite.
-- Coach: alle Klienten-Nachrichten dieses Klienten. Klient: nur in der eigenen
-- Unterhaltung, nur die des Coachs. Gibt die Zahl der markierten Zeilen zurück.
CREATE OR REPLACE FUNCTION public.mark_messages_read(p_client_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_role text;
  caller_id uuid;
  n integer;
BEGIN
  SELECT id, role INTO caller_id, caller_role
    FROM public.users WHERE auth_user_id = auth.uid() LIMIT 1;

  IF caller_role = 'coach' THEN
    UPDATE public.messages SET read_at = now()
     WHERE client_id = p_client_id AND sender = 'client' AND read_at IS NULL;
  ELSIF caller_role = 'client' AND caller_id = p_client_id THEN
    UPDATE public.messages SET read_at = now()
     WHERE client_id = p_client_id AND sender = 'coach' AND read_at IS NULL;
  ELSE
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;

  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_messages_read(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mark_messages_read(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.mark_messages_read(uuid) TO authenticated;

-- Live-Aktualisierung im offenen Chat (Supabase Realtime respektiert RLS).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables
                      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'messages') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
  END IF;
END;
$$;

-- ============================================================ Storage
-- Medien liegen in Cloudflare R2, nicht in Supabase Storage. Es wird absichtlich
-- KEIN Bucket angelegt. Falls doch einmal einer entsteht: niemals public.
