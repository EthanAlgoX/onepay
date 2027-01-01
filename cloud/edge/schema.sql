CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`name` text NOT NULL,
	`offer` text NOT NULL,
	`auth` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`state` text DEFAULT '{}' NOT NULL,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_auth_unique` ON `projects` (`auth`);--> statement-breakpoint
CREATE UNIQUE INDEX `project_owner_name` ON `projects` (`owner`,`name`);