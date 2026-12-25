CREATE TABLE IF NOT EXISTS "media_edits" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL,
  "media_id" text NOT NULL,
  "source" text DEFAULT 'transcript' NOT NULL,
  "source_name" text,
  "transcript_id" text,
  "transcript_version" bigint,
  "lines" text DEFAULT '[]' NOT NULL,
  "lines_rev" bigint DEFAULT 1 NOT NULL,
  "cut_meta" text,
  "highlights" text DEFAULT '[]' NOT NULL,
  "highlights_meta" text,
  "scripts" text,
  "scripts_meta" text,
  "scripts_version" bigint DEFAULT 0 NOT NULL,
  "cut_approved_at" bigint,
  "highlights_approved_at" bigint,
  "scripts_approved_at" bigint,
  "version" bigint DEFAULT 1 NOT NULL,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL,
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE NO ACTION ON DELETE CASCADE,
  FOREIGN KEY ("media_id") REFERENCES "media_files"("id") ON UPDATE NO ACTION ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "media_edits_media_uq" ON "media_edits" ("media_id");
CREATE INDEX IF NOT EXISTS "media_edits_project_idx" ON "media_edits" ("project_id");
