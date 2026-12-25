CREATE TABLE `mail_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`host` text NOT NULL,
	`port` integer NOT NULL,
	`secure` integer DEFAULT true NOT NULL,
	`username` text NOT NULL,
	`from_name` text DEFAULT '' NOT NULL,
	`from_address` text NOT NULL,
	`password_enc` text NOT NULL,
	`verified_at` integer,
	`last_error` text,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `share_links` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`export_id` text NOT NULL,
	`project_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`download_count` integer DEFAULT 0 NOT NULL,
	`last_downloaded_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`export_id`) REFERENCES `exports`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `share_links_token_uq` ON `share_links` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `share_links_export_idx` ON `share_links` (`export_id`,`created_at`);
