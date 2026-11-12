CREATE TABLE `dataset_examples` (
	`id` text PRIMARY KEY NOT NULL,
	`dataset_id` text NOT NULL,
	`split` text NOT NULL,
	`input` text NOT NULL,
	`output` text NOT NULL,
	`rejected` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`dataset_id`) REFERENCES `datasets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `dataset_examples_dataset_idx` ON `dataset_examples` (`dataset_id`);--> statement-breakpoint
CREATE TABLE `datasets` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`kind` text NOT NULL,
	`teacher_model_ids` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `model_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`model_ids` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `models` (
	`id` text PRIMARY KEY NOT NULL,
	`provider_id` text NOT NULL,
	`model_id` text NOT NULL,
	`name` text NOT NULL,
	`lab` text NOT NULL,
	`family` text NOT NULL,
	`input_modalities` text NOT NULL,
	`output_modalities` text NOT NULL,
	`context_window` integer,
	`max_output_tokens` integer,
	`input_price` real,
	`output_price` real,
	`image_price` real,
	`price_source` text,
	`description` text,
	`released_at` integer,
	`source` text NOT NULL,
	`favorite` integer DEFAULT false NOT NULL,
	`hidden` integer DEFAULT false NOT NULL,
	`overrides` text DEFAULT '{}' NOT NULL,
	`lineage` text,
	`first_seen_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `models_provider_idx` ON `models` (`provider_id`);--> statement-breakpoint
CREATE INDEX `models_lab_idx` ON `models` (`lab`);--> statement-breakpoint
CREATE TABLE `provider_status` (
	`provider_id` text PRIMARY KEY NOT NULL,
	`last_refresh_at` integer NOT NULL,
	`ok` integer NOT NULL,
	`error` text,
	`model_count` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `training_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`dataset_id` text NOT NULL,
	`base_model_id` text NOT NULL,
	`method` text NOT NULL,
	`target` text NOT NULL,
	`external_job_id` text,
	`status` text NOT NULL,
	`estimated_cost` real,
	`actual_cost` real,
	`result_model_id` text,
	`error` text,
	`created_at` integer NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`dataset_id`) REFERENCES `datasets`(`id`) ON UPDATE no action ON DELETE no action
);
