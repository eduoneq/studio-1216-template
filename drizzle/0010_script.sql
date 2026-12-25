CREATE TABLE `scripts` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`status` text DEFAULT 'ready' NOT NULL,
	`shooting_script` text DEFAULT '' NOT NULL,
	`article` text DEFAULT '' NOT NULL,
	`generated_shooting_script` text,
	`generated_article` text,
	`feedback` text DEFAULT '' NOT NULL,
	`delivery_note` text DEFAULT '' NOT NULL,
	`recipients` text DEFAULT '{}' NOT NULL,
	`checks` text DEFAULT '{}' NOT NULL,
	`provider` text,
	`model` text,
	`is_demo` integer DEFAULT false NOT NULL,
	`error_code` text,
	`error_message` text,
	`version` integer DEFAULT 1 NOT NULL,
	`approved_at` integer,
	`generated_at` integer,
	`google_doc_id` text,
	`google_doc_url` text,
	`google_doc_approved_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `scripts_project_uq` ON `scripts` (`project_id`);--> statement-breakpoint
CREATE TABLE `delivery_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`seq` integer NOT NULL,
	`kind` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `delivery_logs_project_idx` ON `delivery_logs` (`project_id`,`seq`);
