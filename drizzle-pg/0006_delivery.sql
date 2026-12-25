CREATE TABLE IF NOT EXISTS "mail_settings" (
  "id" text PRIMARY KEY NOT NULL,
  "provider" text NOT NULL,
  "host" text NOT NULL,
  "port" integer NOT NULL,
  "secure" integer DEFAULT 1 NOT NULL,
  "username" text NOT NULL,
  "from_name" text DEFAULT '' NOT NULL,
  "from_address" text NOT NULL,
  "password_enc" text NOT NULL,
  "verified_at" bigint,
  "last_error" text,
  "updated_at" bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS "share_links" (
  "id" text PRIMARY KEY NOT NULL,
  "token_hash" text NOT NULL,
  "export_id" text NOT NULL REFERENCES "exports"("id") ON DELETE cascade,
  "project_id" text NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "expires_at" bigint NOT NULL,
  "revoked_at" bigint,
  "download_count" integer DEFAULT 0 NOT NULL,
  "last_downloaded_at" bigint,
  "created_at" bigint NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "share_links_token_uq" ON "share_links" ("token_hash");
CREATE INDEX IF NOT EXISTS "share_links_export_idx" ON "share_links" ("export_id", "created_at");
