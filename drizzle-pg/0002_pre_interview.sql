CREATE TABLE "pre_interview_requests" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "contact" text NOT NULL,
  "organization" text DEFAULT '' NOT NULL,
  "role" text DEFAULT '' NOT NULL,
  "topic" text NOT NULL,
  "story" text NOT NULL,
  "schedule_note" text DEFAULT '' NOT NULL,
  "consent_personal_at" bigint NOT NULL,
  "consent_voice_at" bigint NOT NULL,
  "status" text DEFAULT 'received' NOT NULL,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL
);
CREATE INDEX "pre_interview_requests_created_idx" ON "pre_interview_requests" ("created_at");
