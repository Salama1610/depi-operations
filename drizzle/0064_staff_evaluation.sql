CREATE TABLE `evaluation_cycles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'Draft' NOT NULL,
	`config` text,
	`created_by` text NOT NULL REFERENCES users(id),
	`created_at` text NOT NULL,
	`opened_at` text,
	`closed_at` text,
	`results` text
);
--> statement-breakpoint
CREATE TABLE `evaluation_assignments` (
	`id` text PRIMARY KEY NOT NULL,
	`cycle_id` text NOT NULL REFERENCES evaluation_cycles(id),
	`ratee_id` text NOT NULL REFERENCES users(id),
	`rater_id` text NOT NULL REFERENCES users(id),
	`relation` text NOT NULL,
	`ratee_class` text NOT NULL,
	`overall_comment` text,
	`submitted_at` text,
	`updated_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `evaluation_assignments_pair` ON `evaluation_assignments` (`cycle_id`,`ratee_id`,`rater_id`);--> statement-breakpoint
CREATE INDEX `evaluation_assignments_rater_idx` ON `evaluation_assignments` (`rater_id`,`cycle_id`);--> statement-breakpoint
CREATE INDEX `evaluation_assignments_ratee_idx` ON `evaluation_assignments` (`cycle_id`,`ratee_id`);--> statement-breakpoint
CREATE TABLE `evaluation_answers` (
	`id` text PRIMARY KEY NOT NULL,
	`assignment_id` text NOT NULL REFERENCES evaluation_assignments(id),
	`question_key` text NOT NULL,
	`rating` integer,
	`comment` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `evaluation_answers_question` ON `evaluation_answers` (`assignment_id`,`question_key`);--> statement-breakpoint
CREATE TABLE `evaluation_numbers` (
	`id` text PRIMARY KEY NOT NULL,
	`cycle_id` text NOT NULL REFERENCES evaluation_cycles(id),
	`ratee_id` text NOT NULL REFERENCES users(id),
	`metric_key` text NOT NULL,
	`value` real NOT NULL,
	`note` text,
	`entered_by` text NOT NULL REFERENCES users(id),
	`entered_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `evaluation_numbers_metric` ON `evaluation_numbers` (`cycle_id`,`ratee_id`,`metric_key`);--> statement-breakpoint
CREATE TABLE `evaluation_decisions` (
	`id` text PRIMARY KEY NOT NULL,
	`cycle_id` text NOT NULL REFERENCES evaluation_cycles(id),
	`ratee_id` text NOT NULL REFERENCES users(id),
	`decision` text NOT NULL,
	`note` text,
	`decided_by` text NOT NULL REFERENCES users(id),
	`decided_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `evaluation_decisions_person` ON `evaluation_decisions` (`cycle_id`,`ratee_id`);
