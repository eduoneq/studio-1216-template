CREATE TABLE IF NOT EXISTS "scripts" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL,
  "status" text DEFAULT 'ready' NOT NULL,
  "shooting_script" text DEFAULT '' NOT NULL,
  "article" text DEFAULT '' NOT NULL,
  "generated_shooting_script" text,
  "generated_article" text,
  "feedback" text DEFAULT '' NOT NULL,
  "delivery_note" text DEFAULT '' NOT NULL,
  "recipients" text DEFAULT '{}' NOT NULL,
  "checks" text DEFAULT '{}' NOT NULL,
  "provider" text,
  "model" text,
  "is_demo" bigint DEFAULT 0 NOT NULL,
  "error_code" text,
  "error_message" text,
  "version" bigint DEFAULT 1 NOT NULL,
  "approved_at" bigint,
  "generated_at" bigint,
  "google_doc_id" text,
  "google_doc_url" text,
  "google_doc_approved_at" bigint,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL,
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE NO ACTION ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "scripts_project_uq" ON "scripts" ("project_id");
CREATE TABLE IF NOT EXISTS "delivery_logs" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL,
  "seq" bigint NOT NULL,
  "kind" text NOT NULL,
  "detail" text DEFAULT '' NOT NULL,
  "created_at" bigint NOT NULL,
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE NO ACTION ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "delivery_logs_project_idx" ON "delivery_logs" ("project_id", "seq");
