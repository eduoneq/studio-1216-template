ALTER TABLE `pre_interview_requests` ADD `email` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `pre_interview_requests` ADD `links` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `pre_interview_requests` ADD `channel_id` text;--> statement-breakpoint
ALTER TABLE `pre_interview_requests` ADD `source` text DEFAULT 'form' NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `channels` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`is_default` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `channels_slug_uq` ON `channels` (`slug`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `guests` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`request_id` text,
	`name` text NOT NULL,
	`contact` text DEFAULT '' NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`topic` text DEFAULT '' NOT NULL,
	`story` text DEFAULT '' NOT NULL,
	`links` text DEFAULT '[]' NOT NULL,
	`channel_id` text,
	`consent_personal_at` integer,
	`consent_recording_at` integer,
	`consent_by` text,
	`stage` text DEFAULT 'pre_interview' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`request_id`) REFERENCES `pre_interview_requests`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`channel_id`) REFERENCES `channels`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `guests_project_uq` ON `guests` (`project_id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `guests_request_idx` ON `guests` (`request_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `project_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`kind` text NOT NULL,
	`minutes` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `project_metrics_project_kind_uq` ON `project_metrics` (`project_id`,`kind`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `metric_baselines` (
	`kind` text PRIMARY KEY NOT NULL,
	`minutes` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `apply_rate_limits` (
	`bucket` text PRIMARY KEY NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `apply_rate_limits_expires_idx` ON `apply_rate_limits` (`expires_at`);--> statement-breakpoint
INSERT OR IGNORE INTO `channels` (`id`, `name`, `slug`, `email`, `position`, `is_default`, `created_at`, `updated_at`) VALUES ('ch_seedhagojob', '하고잡', 'hagojob', 'hagojob101@gmail.com', 0, 1, 1795000000000, 1795000000000);--> statement-breakpoint
INSERT OR IGNORE INTO `channels` (`id`, `name`, `slug`, `email`, `position`, `is_default`, `created_at`, `updated_at`) VALUES ('ch_seedbooktalk', '북톡', 'booktalk', '', 1, 0, 1795000000000, 1795000000000);--> statement-breakpoint
INSERT OR IGNORE INTO `channels` (`id`, `name`, `slug`, `email`, `position`, `is_default`, `created_at`, `updated_at`) VALUES ('ch_seedwoorijip', '우리집인테리어', 'woorijip', '', 2, 0, 1795000000000, 1795000000000);
