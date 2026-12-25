CREATE TABLE `google_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`sub` text DEFAULT '' NOT NULL,
	`scopes` text DEFAULT '[]' NOT NULL,
	`refresh_token_enc` text NOT NULL,
	`status` text DEFAULT 'connected' NOT NULL,
	`problem_code` text,
	`problem_message` text,
	`connected_at` integer NOT NULL,
	`last_used_at` integer,
	`updated_at` integer NOT NULL
);
