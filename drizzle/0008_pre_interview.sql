ALTER TABLE `interview_sessions` ADD `mode` text DEFAULT 'video' NOT NULL;--> statement-breakpoint
ALTER TABLE `interview_sessions` ADD `channel_name` text;--> statement-breakpoint
ALTER TABLE `interview_sessions` ADD `channel_slug` text;--> statement-breakpoint
ALTER TABLE `interview_sessions` ADD `channel_email` text;--> statement-breakpoint
ALTER TABLE `interview_sessions` ADD `reviewed_at` integer;--> statement-breakpoint
ALTER TABLE `interview_invites` ADD `respondent_name` text;--> statement-breakpoint
ALTER TABLE `interview_invites` ADD `respondent_email` text;--> statement-breakpoint
ALTER TABLE `interview_invites` ADD `revoked_at` integer;--> statement-breakpoint
ALTER TABLE `interview_invites` ADD `shared_at` integer;--> statement-breakpoint
ALTER TABLE `interview_runs` ADD `manuscript_email` text;--> statement-breakpoint
ALTER TABLE `interview_runs` ADD `last_step` text;--> statement-breakpoint
ALTER TABLE `interview_runs` ADD `last_saved_at` integer;--> statement-breakpoint
ALTER TABLE `interview_answers` ADD `answer_text` text;--> statement-breakpoint
ALTER TABLE `interview_answers` ADD `skipped` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `interview_answers` ADD `speech_status` text;--> statement-breakpoint
ALTER TABLE `interview_answers` ADD `answer_updated_at` integer;--> statement-breakpoint
CREATE TABLE `pre_interview_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`status` text DEFAULT 'idle' NOT NULL,
	`content` text,
	`generated_content` text,
	`free_text` text DEFAULT '' NOT NULL,
	`provider` text,
	`model` text,
	`is_demo` integer DEFAULT false NOT NULL,
	`error_code` text,
	`error_message` text,
	`approved_at` integer,
	`version` integer DEFAULT 1 NOT NULL,
	`generated_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pre_interview_notes_project_uq` ON `pre_interview_notes` (`project_id`);
