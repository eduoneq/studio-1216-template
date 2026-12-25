ALTER TABLE "visuals" ADD COLUMN IF NOT EXISTS "source_kind" text;
ALTER TABLE "visuals" ADD COLUMN IF NOT EXISTS "source_id" text;
ALTER TABLE "visuals" ADD COLUMN IF NOT EXISTS "channel" text;
