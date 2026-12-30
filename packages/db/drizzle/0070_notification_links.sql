-- Deep links for in-app notifications.
--
-- Issue notifications derive their target from issue_id, but chat mentions
-- point at a specific conversation room (`/projects/<key>/chat?roomId=...`)
-- that no existing column can express. The column is nullable and readers
-- fall back to the issue/project targets when it is empty, so older rows keep
-- working. Re-running this migration is a no-op.

ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "link" text;
