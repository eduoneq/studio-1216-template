CREATE TABLE IF NOT EXISTS "google_accounts" (
  "id" text PRIMARY KEY NOT NULL,
  "email" text NOT NULL,
  "sub" text DEFAULT '' NOT NULL,
  "scopes" text DEFAULT '[]' NOT NULL,
  "refresh_token_enc" text NOT NULL,
  "status" text DEFAULT 'connected' NOT NULL,
  "problem_code" text,
  "problem_message" text,
  "connected_at" bigint NOT NULL,
  "last_used_at" bigint,
  "updated_at" bigint NOT NULL
);
