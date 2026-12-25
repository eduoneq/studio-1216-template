CREATE TABLE `ai_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`status` text DEFAULT 'generating' NOT NULL,
	`content` text NOT NULL,
	`generated_content` text,
	`review` text NOT NULL,
	`sources` text DEFAULT '[]' NOT NULL,
	`provider` text,
	`model` text,
	`is_demo` integer DEFAULT false NOT NULL,
	`error_code` text,
	`error_message` text,
	`version` integer DEFAULT 1 NOT NULL,
	`generated_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `drafts_project_uq` ON `ai_drafts` (`project_id`);--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text,
	`media_id` text,
	`type` text NOT NULL,
	`message` text NOT NULL,
	`level` text DEFAULT 'info' NOT NULL,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `events_created_idx` ON `events` (`created_at`);--> statement-breakpoint
CREATE INDEX `events_project_idx` ON `events` (`project_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `exports` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`media_id` text,
	`format` text NOT NULL,
	`scope` text NOT NULL,
	`title` text NOT NULL,
	`file_name` text NOT NULL,
	`storage_path` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`options` text DEFAULT '{}' NOT NULL,
	`sources` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`media_id`) REFERENCES `media_files`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `exports_project_idx` ON `exports` (`project_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`project_id` text,
	`media_id` text,
	`target_id` text,
	`status` text DEFAULT 'queued' NOT NULL,
	`provider` text,
	`progress` real DEFAULT 0 NOT NULL,
	`stage` text,
	`payload` text DEFAULT '{}' NOT NULL,
	`result` text,
	`error_code` text,
	`error_message` text,
	`error_detail` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer DEFAULT 1 NOT NULL,
	`run_after` integer DEFAULT 0 NOT NULL,
	`external_id` text,
	`idempotency_key` text,
	`heartbeat_at` integer,
	`started_at` integer,
	`finished_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`media_id`) REFERENCES `media_files`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `jobs_status_idx` ON `jobs` (`status`,`type`,`run_after`);--> statement-breakpoint
CREATE INDEX `jobs_project_idx` ON `jobs` (`project_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `jobs_media_idx` ON `jobs` (`media_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `media_files` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`original_name` text NOT NULL,
	`ext` text DEFAULT '' NOT NULL,
	`mime_type` text DEFAULT 'application/octet-stream' NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`uploaded_bytes` integer DEFAULT 0 NOT NULL,
	`kind` text DEFAULT 'unknown' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`error_code` text,
	`error_message` text,
	`error_detail` text,
	`storage_path` text,
	`audio_path` text,
	`peaks_path` text,
	`duration_ms` integer,
	`audio_codec` text,
	`video_codec` text,
	`width` integer,
	`height` integer,
	`sample_rate` integer,
	`channels` integer,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `media_project_idx` ON `media_files` (`project_id`,`position`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`interviewee` text DEFAULT '' NOT NULL,
	`interviewer` text DEFAULT '' NOT NULL,
	`interview_date` text,
	`tags` text DEFAULT '[]' NOT NULL,
	`glossary` text DEFAULT '' NOT NULL,
	`cover_visual_id` text,
	`cover_preset` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `projects_updated_idx` ON `projects` (`updated_at`);--> statement-breakpoint
CREATE TABLE `qa_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`question` text NOT NULL,
	`preset_key` text,
	`status` text DEFAULT 'queued' NOT NULL,
	`answer` text,
	`answer_text` text,
	`citations` text DEFAULT '[]' NOT NULL,
	`sources` text DEFAULT '[]' NOT NULL,
	`provider` text,
	`model` text,
	`is_demo` integer DEFAULT false NOT NULL,
	`error_code` text,
	`error_message` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `qa_project_idx` ON `qa_entries` (`project_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `transcript_revisions` (
	`id` text PRIMARY KEY NOT NULL,
	`transcript_id` text NOT NULL,
	`version` integer NOT NULL,
	`reason` text NOT NULL,
	`segments` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`transcript_id`) REFERENCES `transcripts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `revisions_transcript_idx` ON `transcript_revisions` (`transcript_id`,`version`);--> statement-breakpoint
CREATE TABLE `transcript_segments` (
	`id` text PRIMARY KEY NOT NULL,
	`transcript_id` text NOT NULL,
	`idx` integer NOT NULL,
	`start_ms` integer,
	`end_ms` integer,
	`speaker` text,
	`text` text NOT NULL,
	`confidence` real,
	`edited` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`transcript_id`) REFERENCES `transcripts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `segments_transcript_idx` ON `transcript_segments` (`transcript_id`,`idx`);--> statement-breakpoint
CREATE TABLE `transcripts` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`media_id` text NOT NULL,
	`source` text NOT NULL,
	`provider` text NOT NULL,
	`model` text,
	`language` text,
	`is_demo` integer DEFAULT false NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`has_timestamps` integer DEFAULT true NOT NULL,
	`duration_ms` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`media_id`) REFERENCES `media_files`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transcripts_media_uq` ON `transcripts` (`media_id`);--> statement-breakpoint
CREATE INDEX `transcripts_project_idx` ON `transcripts` (`project_id`);--> statement-breakpoint
CREATE TABLE `visuals` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`kind` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`provider` text DEFAULT 'higgsfield' NOT NULL,
	`model` text,
	`prompt` text DEFAULT '' NOT NULL,
	`params` text DEFAULT '{}' NOT NULL,
	`source_visual_id` text,
	`quote_id` text,
	`request_id` text,
	`output_path` text,
	`output_mime` text,
	`width` integer,
	`height` integer,
	`duration_ms` integer,
	`cost_estimate_usd` text,
	`error_code` text,
	`error_message` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `visuals_project_idx` ON `visuals` (`project_id`,`created_at`);