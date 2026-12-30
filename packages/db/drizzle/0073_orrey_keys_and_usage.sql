-- Orrey: per-user provider keys and the free daily message allowance.
--
-- orrey_user_settings holds a user's own AI key (AES-256-GCM envelope) and
-- model choice; when present it replaces the free platform allowance.
-- orrey_usage counts free messages spent on the platform key in a rolling
-- 24-hour window that restarts lazily.

CREATE TABLE IF NOT EXISTS "orrey_user_settings" (
  "user_id" text PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "provider" text NOT NULL,
  "model" text NOT NULL,
  "key_iv" text NOT NULL,
  "key_auth_tag" text NOT NULL,
  "key_ciphertext" text NOT NULL,
  "key_preview" text NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "orrey_usage" (
  "user_id" text PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "window_started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "messages_used" integer DEFAULT 0 NOT NULL
);
