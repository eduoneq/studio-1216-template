CREATE TABLE `research` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`input` text NOT NULL,
	`content` text NOT NULL,
	`generated_content` text,
	`sources` text DEFAULT '[]' NOT NULL,
	`provider` text,
	`model` text,
	`is_demo` integer DEFAULT false NOT NULL,
	`search_count` integer DEFAULT 0 NOT NULL,
	`fetch_count` integer DEFAULT 0 NOT NULL,
	`report_approved_at` integer,
	`questions_approved_at` integer,
	`target` text,
	`version` integer DEFAULT 1 NOT NULL,
	`error_code` text,
	`error_message` text,
	`generated_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_project_uq` ON `research` (`project_id`);