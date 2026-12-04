-- Migration: Nachrichten-Chat (2026-12-04, v23)
-- Additiv — neue Tabelle, neue Funktionen. Keine bestehende Tabelle, Spalte
-- oder Zeile wird geändert oder gelöscht.
--
-- v22 hatte Nachrichten als Zeilen in checkins (kind = 'message') mit Thread in
-- replies. Ein Chat ist aber EIN fortlaufender Verlauf pro Klient. Darum eine
-- eigene Tabelle: eine Zeile = eine Blase. client_id ist die Unterhaltung
-- (es gibt einen Coach).
--
-- Inhalt: nur Text, Sprachnachricht oder Anhang (Foto, PDF, Office-Datei).
-- Video gibt es im Chat bewusst nicht — weder als Typ noch als MIME-Typ noch
-- als Dateiendung. Anhänge höchstens 20 MB.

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

-- ------------------------------------------------- Übernahme der v22-Nachrichten
-- Jede checkins-Zeile mit kind = 'message' wird die erste Blase, jede ihrer
-- replies eine weitere. Gleiche id wie die Quelle → beliebig oft ausführbar
-- (ON CONFLICT DO NOTHING). Die Quellzeilen bleiben unverändert stehen
-- (Rückweg auf v22); v23 blendet sie im Check-in-Verlauf aus.
-- Gelesen: Coach-Blasen gelten als gelesen, wenn der Klient die App danach
-- geöffnet hat (users.last_seen), Klienten-Blasen, wenn der Coach den Thread
-- danach gesehen hat (coach_seen_at). v22-Videos werden nicht übernommen
-- (im Chat gibt es kein Video; am 04.12. existiert keins) — sie blieben in
-- checkins/replies stehen.

INSERT INTO public.messages (id, client_id, sender, type, body, media_path, media_mime, created_at, read_at)
SELECT c.id,
       c.user_id,
       c.started_by,
       CASE WHEN src.mtype = 'audio' THEN 'audio' ELSE 'text' END,
       src.body,
       CASE WHEN src.mtype = 'audio' THEN src.mpath END,
       NULL,
       src.at,
       CASE WHEN c.started_by = 'coach'
              THEN CASE WHEN u.last_seen > src.at THEN u.last_seen END
            ELSE CASE WHEN c.coach_seen_at >= src.at THEN c.coach_seen_at END END
  FROM public.checkins c
  JOIN public.users u ON u.id = c.user_id
  CROSS JOIN LATERAL (
    SELECT CASE WHEN c.started_by = 'coach' THEN coalesce(c.coach_response->>'type', 'text')
                ELSE coalesce(nullif(c.media_type, 'none'), 'text') END AS mtype,
           CASE WHEN c.started_by = 'coach' THEN coalesce(c.coach_response->>'text', '')
                ELSE coalesce(c.text_note, '') END AS body,
           CASE WHEN c.started_by = 'coach' THEN c.coach_response->>'mediaPath'
                ELSE c.media_path END AS mpath,
           CASE WHEN c.started_by = 'coach'
                  THEN coalesce((c.coach_response->>'timestamp')::timestamptz, c.created_at)
                ELSE c.created_at END AS at
  ) src
 WHERE c.kind = 'message' AND src.mtype <> 'video'
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.messages (id, client_id, sender, type, body, media_path, media_mime, created_at, read_at)
SELECT r.id,
       c.user_id,
       r."from",
       CASE WHEN r.type = 'audio' THEN 'audio' ELSE 'text' END,
       coalesce(r.text, ''),
       CASE WHEN r.type = 'audio' THEN r.media_path END,
       NULL,
       coalesce(r.timestamp, c.created_at),
       CASE WHEN r."from" = 'coach'
              THEN CASE WHEN u.last_seen > r.timestamp THEN u.last_seen END
            ELSE CASE WHEN c.coach_seen_at >= r.timestamp THEN c.coach_seen_at END END
  FROM public.replies r
  JOIN public.checkins c ON c.id = r.checkin_id
  JOIN public.users u ON u.id = c.user_id
 WHERE c.kind = 'message' AND coalesce(r.type, 'text') <> 'video'
ON CONFLICT (id) DO NOTHING;
