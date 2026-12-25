ALTER TABLE "media_files" ADD COLUMN IF NOT EXISTS "frame_rate" double precision;
ALTER TABLE "media_files" ADD COLUMN IF NOT EXISTS "silence_cache" text;
