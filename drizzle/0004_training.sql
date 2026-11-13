ALTER TABLE `dataset_examples` ADD `source` text;--> statement-breakpoint
ALTER TABLE `dataset_examples` ADD `source_ref` text;--> statement-breakpoint
ALTER TABLE `datasets` ADD `system_prompt` text;--> statement-breakpoint
ALTER TABLE `datasets` ADD `style_guide` text;--> statement-breakpoint
ALTER TABLE `training_jobs` ADD `config` text;--> statement-breakpoint
ALTER TABLE `training_jobs` ADD `cost_cap` real;--> statement-breakpoint
ALTER TABLE `training_jobs` ADD `time_limit_min` integer;--> statement-breakpoint
ALTER TABLE `training_jobs` ADD `progress` real;--> statement-breakpoint
ALTER TABLE `training_jobs` ADD `status_detail` text;--> statement-breakpoint
ALTER TABLE `training_jobs` ADD `log` text;--> statement-breakpoint
ALTER TABLE `training_jobs` ADD `training_tokens` integer;--> statement-breakpoint
ALTER TABLE `training_jobs` ADD `started_at` integer;--> statement-breakpoint
ALTER TABLE `training_jobs` ADD `checked_at` integer;