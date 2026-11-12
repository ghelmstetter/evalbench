CREATE TABLE `response_cache` (
	`key` text PRIMARY KEY NOT NULL,
	`model_id` text NOT NULL,
	`output` text NOT NULL,
	`finish_reason` text,
	`input_tokens` integer,
	`output_tokens` integer,
	`reasoning_tokens` integer,
	`latency_ms` integer,
	`ttft_ms` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `run_items` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`suite_id` text NOT NULL,
	`case_id` text NOT NULL,
	`model_id` text NOT NULL,
	`repeat` integer NOT NULL,
	`status` text NOT NULL,
	`cache_key` text NOT NULL,
	`cached` integer DEFAULT false NOT NULL,
	`est_worst_cost` real,
	`output` text,
	`finish_reason` text,
	`input_tokens` integer,
	`output_tokens` integer,
	`reasoning_tokens` integer,
	`cost` real,
	`charged` real,
	`latency_ms` integer,
	`ttft_ms` integer,
	`tokens_per_sec` real,
	`score` real,
	`error` text,
	`started_at` integer,
	`finished_at` integer,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `run_items_run_idx` ON `run_items` (`run_id`);--> statement-breakpoint
CREATE INDEX `run_items_model_suite_idx` ON `run_items` (`model_id`,`suite_id`);--> statement-breakpoint
CREATE TABLE `runs` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`status` text NOT NULL,
	`spec` text NOT NULL,
	`suites` text NOT NULL,
	`estimate` text,
	`charged` real DEFAULT 0 NOT NULL,
	`item_count` integer DEFAULT 0 NOT NULL,
	`stop_reason` text,
	`heartbeat_at` integer,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`finished_at` integer
);
--> statement-breakpoint
CREATE TABLE `scores` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`run_id` text NOT NULL,
	`grader_id` text NOT NULL,
	`grader_type` text NOT NULL,
	`weight` real DEFAULT 1 NOT NULL,
	`score` real NOT NULL,
	`pass` integer NOT NULL,
	`details` text,
	`cost` real DEFAULT 0 NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `run_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `scores_item_idx` ON `scores` (`item_id`);--> statement-breakpoint
CREATE INDEX `scores_run_idx` ON `scores` (`run_id`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `spend_ledger` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` integer NOT NULL,
	`run_id` text,
	`model_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`kind` text NOT NULL,
	`cost` real NOT NULL,
	`input_tokens` integer,
	`output_tokens` integer
);
--> statement-breakpoint
CREATE INDEX `spend_ledger_at_idx` ON `spend_ledger` (`at`);