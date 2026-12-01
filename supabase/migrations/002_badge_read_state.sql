-- Migration: Badge & Read-State Fix (2026-12-01)
-- Additive only — no existing data is modified or deleted.
--
-- Background:
-- 1. The whole read-state/badge code (markResponsesSeen, getUnreadResponseCount,
--    send-push badge calculation) reads/writes users.last_seen — but that column
--    was never created. Every one of those queries failed with 42703.
-- 2. Push subscriptions were stored as a property on users.resources, which is
--    used as a JSON ARRAY by the Toolbox feature. Setting .push_subscriptions on
--    an array is dropped by JSON serialization, so no subscription was ever saved.
--    Subscriptions get their own column.

ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS push_subscriptions jsonb NOT NULL DEFAULT '[]'::jsonb;
