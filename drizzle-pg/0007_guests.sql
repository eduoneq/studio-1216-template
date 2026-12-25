ALTER TABLE "pre_interview_requests" ADD COLUMN IF NOT EXISTS "email" text DEFAULT '' NOT NULL;
ALTER TABLE "pre_interview_requests" ADD COLUMN IF NOT EXISTS "links" text DEFAULT '[]' NOT NULL;
ALTER TABLE "pre_interview_requests" ADD COLUMN IF NOT EXISTS "channel_id" text;
ALTER TABLE "pre_interview_requests" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'form' NOT NULL;

CREATE TABLE IF NOT EXISTS "channels" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "email" text DEFAULT '' NOT NULL,
  "position" integer DEFAULT 0 NOT NULL,
  "is_default" integer DEFAULT 0 NOT NULL,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "channels_slug_uq" ON "channels" ("slug");

CREATE TABLE IF NOT EXISTS "guests" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "request_id" text REFERENCES "pre_interview_requests"("id") ON DELETE SET NULL,
  "name" text NOT NULL,
  "contact" text DEFAULT '' NOT NULL,
  "email" text DEFAULT '' NOT NULL,
  "topic" text DEFAULT '' NOT NULL,
  "story" text DEFAULT '' NOT NULL,
  "links" text DEFAULT '[]' NOT NULL,
  "channel_id" text REFERENCES "channels"("id") ON DELETE SET NULL,
  "consent_personal_at" bigint,
  "consent_recording_at" bigint,
  "consent_by" text,
  "stage" text DEFAULT 'pre_interview' NOT NULL,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "guests_project_uq" ON "guests" ("project_id");
CREATE INDEX IF NOT EXISTS "guests_request_idx" ON "guests" ("request_id");

CREATE TABLE IF NOT EXISTS "project_metrics" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "minutes" integer NOT NULL,
  "updated_at" bigint NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_metrics_project_kind_uq" ON "project_metrics" ("project_id", "kind");

CREATE TABLE IF NOT EXISTS "metric_baselines" (
  "kind" text PRIMARY KEY NOT NULL,
  "minutes" integer NOT NULL,
  "updated_at" bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS "apply_rate_limits" (
  "bucket" text PRIMARY KEY NOT NULL,
  "count" integer DEFAULT 0 NOT NULL,
  "expires_at" bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS "apply_rate_limits_expires_idx" ON "apply_rate_limits" ("expires_at");

INSERT INTO "channels" ("id", "name", "slug", "email", "position", "is_default", "created_at", "updated_at") VALUES ('ch_seedhagojob', '하고잡', 'hagojob', 'hagojob101@gmail.com', 0, 1, 1795000000000, 1795000000000) ON CONFLICT DO NOTHING;
INSERT INTO "channels" ("id", "name", "slug", "email", "position", "is_default", "created_at", "updated_at") VALUES ('ch_seedbooktalk', '북톡', 'booktalk', '', 1, 0, 1795000000000, 1795000000000) ON CONFLICT DO NOTHING;
INSERT INTO "channels" ("id", "name", "slug", "email", "position", "is_default", "created_at", "updated_at") VALUES ('ch_seedwoorijip', '우리집인테리어', 'woorijip', '', 2, 0, 1795000000000, 1795000000000) ON CONFLICT DO NOTHING;
