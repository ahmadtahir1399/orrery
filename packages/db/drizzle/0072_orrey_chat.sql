-- Orrey chat assistant: conversation + message persistence.
--
-- No new budget/usage table — Orrey deliberately shares the existing
-- org_token_budgets ceiling (ai-cost-guard.ts), tagged via
-- llm_call_audit.feature = 'orrey_chat'. Only conversational state lives
-- here; every actual issue mutation Orrey performs still goes through the
-- existing /api/issues validation, permission, and agent-policy guard code.

CREATE TABLE IF NOT EXISTS "orrey_conversations" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "title" text,
  "pending_action" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "orrey_conversations_organization_idx"
  ON "orrey_conversations" ("organization_id");
CREATE INDEX IF NOT EXISTS "orrey_conversations_user_idx"
  ON "orrey_conversations" ("user_id");
CREATE INDEX IF NOT EXISTS "orrey_conversations_user_updated_idx"
  ON "orrey_conversations" ("user_id", "updated_at");

CREATE TABLE IF NOT EXISTS "orrey_messages" (
  "id" text PRIMARY KEY NOT NULL,
  "conversation_id" text NOT NULL REFERENCES "orrey_conversations"("id") ON DELETE CASCADE,
  "organization_id" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "role" text NOT NULL,
  "content" text NOT NULL,
  "tool_calls" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "orrey_messages_conversation_idx"
  ON "orrey_messages" ("conversation_id");
CREATE INDEX IF NOT EXISTS "orrey_messages_organization_idx"
  ON "orrey_messages" ("organization_id");
CREATE INDEX IF NOT EXISTS "orrey_messages_conversation_created_idx"
  ON "orrey_messages" ("conversation_id", "created_at");

-- role is constrained at the app layer (OrreyMessageRole), not via a CHECK,
-- matching llm_call_audit.status's existing free-form-text convention in
-- this package so adding a role never needs a migration.
