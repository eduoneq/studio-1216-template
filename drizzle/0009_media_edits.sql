CREATE TABLE `media_edits` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`media_id` text NOT NULL,
	`source` text DEFAULT 'transcript' NOT NULL,
	`source_name` text,
	`transcript_id` text,
	`transcript_version` integer,
	`lines` text DEFAULT '[]' NOT NULL,
	`lines_rev` integer DEFAULT 1 NOT NULL,
	`cut_meta` text,
	`highlights` text DEFAULT '[]' NOT NULL,
	`highlights_meta` text,
	`scripts` text,
	`scripts_meta` text,
	`scripts_version` integer DEFAULT 0 NOT NULL,
	`cut_approved_at` integer,
	`highlights_approved_at` integer,
	`scripts_approved_at` integer,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`media_id`) REFERENCES `media_files`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `media_edits_media_uq` ON `media_edits` (`media_id`);--> statement-breakpoint
CREATE INDEX `media_edits_project_idx` ON `media_edits` (`project_id`);
