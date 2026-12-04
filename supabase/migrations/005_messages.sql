-- Migration: Nachrichten ohne Check-in (2026-12-04, v22)
-- Additiv — keine Tabelle und keine Spalte wird gelöscht, keine bestehende
-- Zeile wird per UPDATE/DELETE angefasst.
--
-- Eine Nachricht ist eine Zeile in checkins mit kind = 'message': ein Thread
-- ohne Skalen und Praktiken. So gelten Antworten (replies.checkin_id), RLS,
-- Medienfreigabe, Gelesen-Status (coach_seen_at) und beide Badge-Zähler
-- unverändert. Die App filtert Nachrichten überall heraus, wo Check-ins gezählt
-- werden (Streak, Zähler, Charts, «letzter Check-in»).
--
-- started_by sagt, wer den Thread begonnen hat:
--   'client' — Inhalt in media_type/text_note/media_path, für den Coach ungelesen.
--   'coach'  — Inhalt in coach_response (wie eine Antwort), coach_seen_at gesetzt.
--
-- Bestehende Zeilen: ADD COLUMN mit konstantem Default schreibt die Tabelle
-- nicht um (PostgreSQL ≥ 11, Metadaten); alte Zeilen lesen sich als
-- kind = 'checkin', started_by = 'client' — das, was sie sind.

ALTER TABLE public.checkins ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'checkin';
ALTER TABLE public.checkins ADD COLUMN IF NOT EXISTS started_by text NOT NULL DEFAULT 'client';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'checkins_kind_check') THEN
    ALTER TABLE public.checkins
      ADD CONSTRAINT checkins_kind_check CHECK (kind IN ('checkin', 'message'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'checkins_started_by_check') THEN
    ALTER TABLE public.checkins
      ADD CONSTRAINT checkins_started_by_check CHECK (started_by IN ('client', 'coach'));
  END IF;
  -- Nur eine Nachricht kann vom Coach begonnen werden; ein Check-in nie.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'checkins_coach_start_is_message') THEN
    ALTER TABLE public.checkins
      ADD CONSTRAINT checkins_coach_start_is_message CHECK (started_by = 'client' OR kind = 'message');
  END IF;
END;
$$;

-- RLS: die bestehenden Policies auf checkins/replies gelten für Nachrichten
-- unverändert — Klient liest und legt nur Zeilen mit seiner eigenen user_id an,
-- der Coach alle; UPDATE/DELETE bleiben coach-only.
--
-- Was eine Policy nicht kann: Spalten beim INSERT prüfen. Ohne diesen Trigger
-- könnte ein Klient eine Zeile mit started_by = 'coach' oder einer eigenen
-- coach_response anlegen, also eine «Nachricht von Oliver» fälschen, oder sie
-- per coach_seen_at am Coach vorbei als gelesen markieren.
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
