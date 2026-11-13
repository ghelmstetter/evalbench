CREATE TABLE `arena_votes` (
	`id` text PRIMARY KEY NOT NULL,
	`suite_id` text NOT NULL,
	`case_id` text NOT NULL,
	`item_a` text NOT NULL,
	`item_b` text NOT NULL,
	`model_a` text NOT NULL,
	`model_b` text NOT NULL,
	`outcome` text NOT NULL,
	`voter` text NOT NULL,
	`seconds` real,
	`reason` text,
	`cost` real DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `arena_votes_models_idx` ON `arena_votes` (`model_a`,`model_b`);--> statement-breakpoint
CREATE INDEX `arena_votes_suite_idx` ON `arena_votes` (`suite_id`);