CREATE TABLE `merchant_plan_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`request_id` text NOT NULL,
	`status` text NOT NULL,
	`amount` integer NOT NULL,
	`created` integer NOT NULL,
	`updated` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plan_owner_request` ON `merchant_plan_orders` (`owner`,`request_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `plan_owner_active` ON `merchant_plan_orders` (`owner`) WHERE status IN ('pending','paid');--> statement-breakpoint
CREATE INDEX `plan_owner_created` ON `merchant_plan_orders` (`owner`,`created`);