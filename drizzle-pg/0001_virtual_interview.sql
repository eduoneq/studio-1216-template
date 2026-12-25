CREATE TABLE "interview_sessions" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "title" text NOT NULL,
  "intro" text DEFAULT '' NOT NULL,
  "followup_enabled" integer DEFAULT 0 NOT NULL,
  "followup_max" integer DEFAULT 1 NOT NULL,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL
);
CREATE INDEX "interview_sessions_project_idx" ON "interview_sessions" ("project_id", "created_at");

CREATE TABLE "interview_questions" (
  "id" text PRIMARY KEY NOT NULL,
  "session_id" text NOT NULL REFERENCES "interview_sessions"("id") ON DELETE cascade,
  "position" integer NOT NULL,
  "prompt" text NOT NULL,
  "limit_sec" integer NOT NULL
);
CREATE INDEX "interview_questions_session_idx" ON "interview_questions" ("session_id", "position");

CREATE TABLE "interview_invites" (
  "id" text PRIMARY KEY NOT NULL,
  "session_id" text NOT NULL REFERENCES "interview_sessions"("id") ON DELETE cascade,
  "token" text NOT NULL,
  "expires_at" bigint NOT NULL,
  "max_uses" integer,
  "use_count" integer DEFAULT 0 NOT NULL,
  "created_at" bigint NOT NULL
);
CREATE UNIQUE INDEX "interview_invites_token_uq" ON "interview_invites" ("token");
CREATE INDEX "interview_invites_session_idx" ON "interview_invites" ("session_id");

CREATE TABLE "interview_runs" (
  "id" text PRIMARY KEY NOT NULL,
  "invite_id" text NOT NULL REFERENCES "interview_invites"("id") ON DELETE cascade,
  "session_id" text NOT NULL REFERENCES "interview_sessions"("id") ON DELETE cascade,
  "project_id" text NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "name" text NOT NULL,
  "consented_at" bigint NOT NULL,
  "status" text DEFAULT 'in_progress' NOT NULL,
  "started_at" bigint NOT NULL,
  "completed_at" bigint
);
CREATE INDEX "interview_runs_session_idx" ON "interview_runs" ("session_id", "started_at");
CREATE INDEX "interview_runs_project_idx" ON "interview_runs" ("project_id");

CREATE TABLE "interview_answers" (
  "id" text PRIMARY KEY NOT NULL,
  "run_id" text NOT NULL REFERENCES "interview_runs"("id") ON DELETE cascade,
  "question_id" text REFERENCES "interview_questions"("id") ON DELETE set null,
  "position" integer NOT NULL,
  "kind" text NOT NULL,
  "prompt" text NOT NULL,
  "limit_sec" integer NOT NULL,
  "attempt" integer DEFAULT 1 NOT NULL,
  "media_id" text REFERENCES "media_files"("id") ON DELETE set null,
  "created_at" bigint NOT NULL
);
CREATE INDEX "interview_answers_run_idx" ON "interview_answers" ("run_id", "position");
CREATE INDEX "interview_answers_media_idx" ON "interview_answers" ("media_id");
