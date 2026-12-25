CREATE TABLE IF NOT EXISTS "research" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "status" text DEFAULT 'draft' NOT NULL,
  "input" text NOT NULL,
  "content" text NOT NULL,
  "generated_content" text,
  "sources" text DEFAULT '[]' NOT NULL,
  "provider" text,
  "model" text,
  "is_demo" bigint DEFAULT 0 NOT NULL,
  "search_count" bigint DEFAULT 0 NOT NULL,
  "fetch_count" bigint DEFAULT 0 NOT NULL,
  "report_approved_at" bigint,
  "questions_approved_at" bigint,
  "target" text,
  "version" bigint DEFAULT 1 NOT NULL,
  "error_code" text,
  "error_message" text,
  "generated_at" bigint,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "research_project_uq" ON "research" ("project_id");
