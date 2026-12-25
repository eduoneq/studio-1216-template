ALTER TABLE "media_files" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'upload' NOT NULL;
ALTER TABLE "media_files" ADD COLUMN IF NOT EXISTS "live_markers" text;
