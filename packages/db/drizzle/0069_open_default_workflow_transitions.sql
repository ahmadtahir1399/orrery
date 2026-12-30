-- Repair auto-seeded workflows that block ordinary status changes.
--
-- The issue transition policy only allows explicit workflow_transitions edges.
-- Two seeders produced workflows that reject normal board moves:
--   * self-serve organization creation seeded statuses with NO transitions,
--     so every status change failed with workflow_transition_not_allowed;
--   * the first-run setup wizard seeded a strict linear chain
--     (Start Progress / Submit for Review / Complete / Reopen), so moves such
--     as "In Progress -> Done" or "In Progress -> To Do" failed.
--
-- For exactly those untouched workflows, add an edge between every ordered
-- pair of distinct statuses. Workflows an admin has customised (any other
-- transition set) are left alone. Ids are deterministic and the insert skips
-- existing edges, so re-running this migration is a no-op.

WITH seeded_workflows AS (
  SELECT w."id"
  FROM "workflows" w
  WHERE NOT EXISTS (
    SELECT 1 FROM "workflow_transitions" t WHERE t."workflow_id" = w."id"
  )
  OR (
    (SELECT count(*) FROM "workflow_transitions" t WHERE t."workflow_id" = w."id") = 4
    AND NOT EXISTS (
      SELECT 1
      FROM "workflow_transitions" t
      WHERE t."workflow_id" = w."id"
        AND (
          t."name" NOT IN ('Start Progress', 'Submit for Review', 'Complete', 'Reopen')
          OR t."requires_approval" = true
          OR t."allowed_roles" <> '["admin","member"]'::jsonb
        )
    )
  )
)
INSERT INTO "workflow_transitions" ("id", "workflow_id", "name", "from_status_id", "to_status_id")
SELECT
  'wft' || substr(md5(s_from."id" || ':' || s_to."id"), 1, 21),
  sw."id",
  left(s_from."name" || ' → ' || s_to."name", 255),
  s_from."id",
  s_to."id"
FROM seeded_workflows sw
JOIN "workflow_statuses" s_from ON s_from."workflow_id" = sw."id"
JOIN "workflow_statuses" s_to ON s_to."workflow_id" = sw."id" AND s_to."id" <> s_from."id"
WHERE NOT EXISTS (
  SELECT 1
  FROM "workflow_transitions" existing
  WHERE existing."workflow_id" = sw."id"
    AND existing."from_status_id" = s_from."id"
    AND existing."to_status_id" = s_to."id"
)
ON CONFLICT ("id") DO NOTHING;
