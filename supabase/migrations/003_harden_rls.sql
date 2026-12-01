-- Migration: RLS- und RPC-Härtung (2026-12-01)
--
-- Drei live nachgewiesene Löcher im alten Stand:
--
-- 1. public.update_auth_credentials ist SECURITY DEFINER, schreibt
--    auth.users.email + encrypted_password für eine beliebige user_id — und war
--    per PostgREST mit dem öffentlichen anon-Key aufrufbar (HTTP 204). Damit
--    konnte jeder Unbekannte Zugangsdaten überschreiben. EXECUTE gehört allein
--    dem service_role (api/update-client.mjs).
--
-- 2. Die Policy users_update erlaubt UPDATE auf die eigene Zeile und hat kein
--    WITH CHECK, das Spalten einschränkt. Live bewiesen: ein Klient setzte
--    sein eigenes role auf 'coach' (HTTP 200) und konnte danach alle Benutzer
--    lesen, umbenennen und löschen. Policies können OLD/NEW nicht vergleichen,
--    deshalb ein BEFORE-UPDATE-Trigger.
--
-- 3. replies.from wird nirgends geprüft: ein Klient konnte in seinem eigenen
--    Thread eine Antwort mit from = 'coach' einfügen.
--
-- Alles idempotent und ohne Datenänderung.

-- ---------------------------------------------------------------- 1. RPC-Rechte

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

-- get_user_role wird von jeder Policy aufgerufen, bleibt also für anon und
-- authenticated ausführbar; nur der search_path wird festgenagelt.
CREATE OR REPLACE FUNCTION public.get_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT role FROM public.users WHERE auth_user_id = auth.uid() LIMIT 1;
$$;

-- -------------------------------------------- 2. Rollenwechsel durch Klienten

-- Hinweis für die Trigger unten: in einer SECURITY-DEFINER-Funktion ist
-- current_user der Eigentümer (postgres), NICHT der Aufrufer. Das ist genau die
-- Falle, in die der erste Versuch dieser Migration gelaufen ist: der Trigger
-- hielt jeden Aufruf für den Server und liess alles durch. Die Rolle des
-- Aufrufers steht in den JWT-Claims, die PostgREST pro Anfrage setzt. Leer
-- heisst: direkte Datenbankverbindung (Migration, psql) — die hat ohnehin
-- vollen Zugriff.
CREATE OR REPLACE FUNCTION public.request_role()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::json ->> 'role', '');
$$;


CREATE OR REPLACE FUNCTION public.guard_users_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Serverless-Funktionen (service_role) und direkte DB-Verbindungen dürfen alles.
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

-- ------------------------------------------------- 3. Gefälschte Coach-Antwort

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

-- ------------------------------------------------------------- 4. Storage
-- Medien liegen in Cloudflare R2. Der Supabase-Bucket 'uploads' ist nur noch
-- ein Altbestand (leer), war aber öffentlich lesbar UND per Policy für jeden
-- (auch anon) überschreib- und löschbar. Falls vorhanden: zumachen.

DO $$
BEGIN
  BEGIN
    UPDATE storage.buckets SET public = false WHERE id = 'uploads' AND public;
  EXCEPTION WHEN insufficient_privilege OR undefined_table THEN
    RAISE NOTICE 'storage.buckets nicht änderbar — über die Storage-API nachziehen';
  END;

  BEGIN
    DROP POLICY IF EXISTS public_read ON storage.objects;
    DROP POLICY IF EXISTS auth_upload ON storage.objects;
    DROP POLICY IF EXISTS auth_update ON storage.objects;
    DROP POLICY IF EXISTS auth_delete ON storage.objects;
  EXCEPTION WHEN insufficient_privilege OR undefined_table THEN
    RAISE NOTICE 'storage.objects-Policies nicht änderbar — über das Dashboard nachziehen';
  END;
END;
$$;
