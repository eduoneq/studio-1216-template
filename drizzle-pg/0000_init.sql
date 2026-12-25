-- 스튜디오1216 Postgres 스키마.
-- SQLite 와 같은 컬럼 이름·의미(정수 시각은 epoch ms, 불리언은 0/1, JSON 은 텍스트)를 유지합니다.
-- 부모 테이블을 먼저 만듭니다. Postgres 는 아직 없는 테이블을 REFERENCES 할 수 없습니다.

CREATE TABLE "projects" (
  "id" text PRIMARY KEY NOT NULL,
  "title" text NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "interviewee" text DEFAULT '' NOT NULL,
  "interviewer" text DEFAULT '' NOT NULL,
  "interview_date" text,
  "tags" text DEFAULT '[]' NOT NULL,
  "glossary" text DEFAULT '' NOT NULL,
  "cover_visual_id" text,
  "cover_preset" text,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL
);

CREATE INDEX "projects_updated_idx" ON "projects" ("updated_at");

CREATE TABLE "media_files" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL,
  "original_name" text NOT NULL,
  "ext" text DEFAULT '' NOT NULL,
  "mime_type" text DEFAULT 'application/octet-stream' NOT NULL,
  "size_bytes" bigint DEFAULT 0 NOT NULL,
  "uploaded_bytes" bigint DEFAULT 0 NOT NULL,
  "kind" text DEFAULT 'unknown' NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "error_code" text,
  "error_message" text,
  "error_detail" text,
  "storage_path" text,
  "audio_path" text,
  "peaks_path" text,
  "duration_ms" bigint,
  "audio_codec" text,
  "video_codec" text,
  "width" bigint,
  "height" bigint,
  "sample_rate" bigint,
  "channels" bigint,
  "position" bigint DEFAULT 0 NOT NULL,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL,
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE NO ACTION ON DELETE CASCADE
);

CREATE INDEX "media_project_idx" ON "media_files" ("project_id", "position");

CREATE TABLE "jobs" (
  "id" text PRIMARY KEY NOT NULL,
  "type" text NOT NULL,
  "project_id" text,
  "media_id" text,
  "target_id" text,
  "status" text DEFAULT 'queued' NOT NULL,
  "provider" text,
  "progress" double precision DEFAULT 0 NOT NULL,
  "stage" text,
  "payload" text DEFAULT '{}' NOT NULL,
  "result" text,
  "error_code" text,
  "error_message" text,
  "error_detail" text,
  "attempts" bigint DEFAULT 0 NOT NULL,
  "max_attempts" bigint DEFAULT 1 NOT NULL,
  "run_after" bigint DEFAULT 0 NOT NULL,
  "external_id" text,
  "idempotency_key" text,
  "heartbeat_at" bigint,
  "started_at" bigint,
  "finished_at" bigint,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL,
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE NO ACTION ON DELETE CASCADE,
  FOREIGN KEY ("media_id") REFERENCES "media_files"("id") ON UPDATE NO ACTION ON DELETE CASCADE
);

CREATE INDEX "jobs_status_idx" ON "jobs" ("status", "type", "run_after");
CREATE INDEX "jobs_project_idx" ON "jobs" ("project_id", "created_at");
CREATE INDEX "jobs_media_idx" ON "jobs" ("media_id", "created_at");

CREATE TABLE "transcripts" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL,
  "media_id" text NOT NULL,
  "source" text NOT NULL,
  "provider" text NOT NULL,
  "model" text,
  "language" text,
  "is_demo" bigint DEFAULT 0 NOT NULL,
  "version" bigint DEFAULT 1 NOT NULL,
  "has_timestamps" bigint DEFAULT 1 NOT NULL,
  "duration_ms" bigint,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL,
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE NO ACTION ON DELETE CASCADE,
  FOREIGN KEY ("media_id") REFERENCES "media_files"("id") ON UPDATE NO ACTION ON DELETE CASCADE
);

CREATE UNIQUE INDEX "transcripts_media_uq" ON "transcripts" ("media_id");
CREATE INDEX "transcripts_project_idx" ON "transcripts" ("project_id");

CREATE TABLE "transcript_segments" (
  "id" text PRIMARY KEY NOT NULL,
  "transcript_id" text NOT NULL,
  "idx" bigint NOT NULL,
  "start_ms" bigint,
  "end_ms" bigint,
  "speaker" text,
  "text" text NOT NULL,
  "confidence" double precision,
  "edited" bigint DEFAULT 0 NOT NULL,
  FOREIGN KEY ("transcript_id") REFERENCES "transcripts"("id") ON UPDATE NO ACTION ON DELETE CASCADE
);

CREATE INDEX "segments_transcript_idx" ON "transcript_segments" ("transcript_id", "idx");

CREATE TABLE "transcript_revisions" (
  "id" text PRIMARY KEY NOT NULL,
  "transcript_id" text NOT NULL,
  "version" bigint NOT NULL,
  "reason" text NOT NULL,
  "segments" text NOT NULL,
  "created_at" bigint NOT NULL,
  FOREIGN KEY ("transcript_id") REFERENCES "transcripts"("id") ON UPDATE NO ACTION ON DELETE CASCADE
);

CREATE INDEX "revisions_transcript_idx" ON "transcript_revisions" ("transcript_id", "version");

CREATE TABLE "ai_drafts" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL,
  "status" text DEFAULT 'generating' NOT NULL,
  "content" text NOT NULL,
  "generated_content" text,
  "review" text NOT NULL,
  "sources" text DEFAULT '[]' NOT NULL,
  "provider" text,
  "model" text,
  "is_demo" bigint DEFAULT 0 NOT NULL,
  "error_code" text,
  "error_message" text,
  "version" bigint DEFAULT 1 NOT NULL,
  "generated_at" bigint,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL,
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE NO ACTION ON DELETE CASCADE
);

CREATE UNIQUE INDEX "drafts_project_uq" ON "ai_drafts" ("project_id");

CREATE TABLE "qa_entries" (
  "rowid" bigint GENERATED BY DEFAULT AS IDENTITY,
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL,
  "question" text NOT NULL,
  "preset_key" text,
  "status" text DEFAULT 'queued' NOT NULL,
  "answer" text,
  "answer_text" text,
  "citations" text DEFAULT '[]' NOT NULL,
  "sources" text DEFAULT '[]' NOT NULL,
  "provider" text,
  "model" text,
  "is_demo" bigint DEFAULT 0 NOT NULL,
  "error_code" text,
  "error_message" text,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL,
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE NO ACTION ON DELETE CASCADE
);

CREATE INDEX "qa_project_idx" ON "qa_entries" ("project_id", "created_at");

CREATE TABLE "exports" (
  "rowid" bigint GENERATED BY DEFAULT AS IDENTITY,
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL,
  "media_id" text,
  "format" text NOT NULL,
  "scope" text NOT NULL,
  "title" text NOT NULL,
  "file_name" text NOT NULL,
  "storage_path" text NOT NULL,
  "mime_type" text NOT NULL,
  "size_bytes" bigint DEFAULT 0 NOT NULL,
  "options" text DEFAULT '{}' NOT NULL,
  "sources" text DEFAULT '[]' NOT NULL,
  "created_at" bigint NOT NULL,
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE NO ACTION ON DELETE CASCADE,
  FOREIGN KEY ("media_id") REFERENCES "media_files"("id") ON UPDATE NO ACTION ON DELETE SET NULL
);

CREATE INDEX "exports_project_idx" ON "exports" ("project_id", "created_at");

CREATE TABLE "visuals" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL,
  "kind" text NOT NULL,
  "status" text DEFAULT 'queued' NOT NULL,
  "provider" text DEFAULT 'higgsfield' NOT NULL,
  "model" text,
  "prompt" text DEFAULT '' NOT NULL,
  "params" text DEFAULT '{}' NOT NULL,
  "source_visual_id" text,
  "quote_id" text,
  "request_id" text,
  "output_path" text,
  "output_mime" text,
  "width" bigint,
  "height" bigint,
  "duration_ms" bigint,
  "cost_estimate_usd" text,
  "error_code" text,
  "error_message" text,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL,
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE NO ACTION ON DELETE CASCADE
);

CREATE INDEX "visuals_project_idx" ON "visuals" ("project_id", "created_at");

CREATE TABLE "events" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text,
  "media_id" text,
  "type" text NOT NULL,
  "message" text NOT NULL,
  "level" text DEFAULT 'info' NOT NULL,
  "data" text DEFAULT '{}' NOT NULL,
  "created_at" bigint NOT NULL,
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE NO ACTION ON DELETE CASCADE
);

CREATE INDEX "events_created_idx" ON "events" ("created_at");
CREATE INDEX "events_project_idx" ON "events" ("project_id", "created_at");
