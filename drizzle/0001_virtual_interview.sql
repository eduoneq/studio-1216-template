CREATE TABLE `interview_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`title` text NOT NULL,
	`intro` text DEFAULT '' NOT NULL,
	`followup_enabled` integer DEFAULT false NOT NULL,
	`followup_max` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `interview_sessions_project_idx` ON `interview_sessions` (`project_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `interview_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`position` integer NOT NULL,
	`prompt` text NOT NULL,
	`limit_sec` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `interview_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `interview_questions_session_idx` ON `interview_questions` (`session_id`,`position`);
--> statement-breakpoint
CREATE TABLE `interview_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`token` text NOT NULL,
	`expires_at` integer NOT NULL,
	`max_uses` integer,
	`use_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `interview_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `interview_invites_token_uq` ON `interview_invites` (`token`);
--> statement-breakpoint
CREATE INDEX `interview_invites_session_idx` ON `interview_invites` (`session_id`);
--> statement-breakpoint
CREATE TABLE `interview_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`invite_id` text NOT NULL,
	`session_id` text NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`consented_at` integer NOT NULL,
	`status` text DEFAULT 'in_progress' NOT NULL,
	`started_at` integer NOT NULL,
	`completed_at` integer,
	FOREIGN KEY (`invite_id`) REFERENCES `interview_invites`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `interview_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `interview_runs_session_idx` ON `interview_runs` (`session_id`,`started_at`);
--> statement-breakpoint
CREATE INDEX `interview_runs_project_idx` ON `interview_runs` (`project_id`);
--> statement-breakpoint
CREATE TABLE `interview_answers` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`question_id` text,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`prompt` text NOT NULL,
	`limit_sec` integer NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`media_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `interview_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`question_id`) REFERENCES `interview_questions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`media_id`) REFERENCES `media_files`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `interview_answers_run_idx` ON `interview_answers` (`run_id`,`position`);
--> statement-breakpoint
CREATE INDEX `interview_answers_media_idx` ON `interview_answers` (`media_id`);
