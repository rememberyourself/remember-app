-- Migration: Gelesen-Status für den Coach (2026-12-02)
-- Additiv — es werden keine bestehenden Daten geändert oder gelöscht.
--
-- Hintergrund:
-- Der Coach-Badge (App-Icon, Push-Zähler, roter Punkt in der Klientenliste)
-- wurde aus «checkins ohne coach_response» berechnet. Er ging damit erst auf 0,
-- wenn der Coach ANTWORTET — das Ansehen eines Check-ins hatte keine Wirkung.
-- Es gab coach-seitig überhaupt keinen Gelesen-Status: markCoachCheckinsSeen()
-- schrieb users.last_seen des Coach, und diese Spalte las kein Zähler.
--
-- Neu: pro Check-in ein Zeitstempel, wann der Coach ihn gesehen hat.
-- NULL = ungelesen. Gesetzt wird er, wenn der Coach die Klientenansicht öffnet.
-- Schreiben darf das nur der Coach: die bestehende Policy checkins_update
-- erlaubt UPDATE ausschliesslich für public.get_user_role() = 'coach'.

ALTER TABLE public.checkins ADD COLUMN IF NOT EXISTS coach_seen_at timestamptz;

-- Teilindex für die Zählabfrage des Badges (nur ungelesene Zeilen).
CREATE INDEX IF NOT EXISTS idx_checkins_coach_unseen
  ON public.checkins (user_id) WHERE coach_seen_at IS NULL;

-- Bestandsdaten: Check-ins, die der Coach schon beantwortet hat, gelten als
-- gesehen. Alles ohne Antwort bleibt ungelesen — das ist der Stand, den der
-- Coach beim ersten Start der neuen Fassung erwartet.
UPDATE public.checkins
   SET coach_seen_at = now()
 WHERE coach_seen_at IS NULL
   AND coach_response IS NOT NULL;
