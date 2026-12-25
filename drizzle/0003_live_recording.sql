ALTER TABLE `media_files` ADD `source` text DEFAULT 'upload' NOT NULL;--> statement-breakpoint
ALTER TABLE `media_files` ADD `live_markers` text;
