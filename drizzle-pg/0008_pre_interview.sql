ALTER TABLE "interview_sessions" ADD COLUMN IF NOT EXISTS "mode" text DEFAULT 'video' NOT NULL;
ALTER TABLE "interview_sessions" ADD COLUMN IF NOT EXISTS "channel_name" text;
ALTER TABLE "interview_sessions" ADD COLUMN IF NOT EXISTS "channel_slug" text;
ALTER TABLE "interview_sessions" ADD COLUMN IF NOT EXISTS "channel_email" text;
ALTER TABLE "interview_sessions" ADD COLUMN IF NOT EXISTS "reviewed_at" bigint;
ALTER TABLE "interview_invites" ADD COLUMN IF NOT EXISTS "respondent_name" text;
ALTER TABLE "interview_invites" ADD COLUMN IF NOT EXISTS "respondent_email" text;
ALTER TABLE "interview_invites" ADD COLUMN IF NOT EXISTS "revoked_at" bigint;
ALTER TABLE "interview_invites" ADD COLUMN IF NOT EXISTS "shared_at" bigint;
ALTER TABLE "interview_runs" ADD COLUMN IF NOT EXISTS "manuscript_email" text;
ALTER TABLE "interview_runs" ADD COLUMN IF NOT EXISTS "last_step" text;
ALTER TABLE "interview_runs" ADD COLUMN IF NOT EXISTS "last_saved_at" bigint;
ALTER TABLE "interview_answers" ADD COLUMN IF NOT EXISTS "answer_text" text;
ALTER TABLE "interview_answers" ADD COLUMN IF NOT EXISTS "skipped" integer DEFAULT 0 NOT NULL;
ALTER TABLE "interview_answers" ADD COLUMN IF NOT EXISTS "speech_status" text;
ALTER TABLE "interview_answers" ADD COLUMN IF NOT EXISTS "answer_updated_at" bigint;

CREATE TABLE IF NOT EXISTS "pre_interview_notes" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "status" text DEFAULT 'idle' NOT NULL,
  "content" text,
  "generated_content" text,
  "free_text" text DEFAULT '' NOT NULL,
  "provider" text,
  "model" text,
  "is_demo" integer DEFAULT 0 NOT NULL,
  "error_code" text,
  "error_message" text,
  "approved_at" bigint,
  "version" integer DEFAULT 1 NOT NULL,
  "generated_at" bigint,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "pre_interview_notes_project_uq" ON "pre_interview_notes" ("project_id");
