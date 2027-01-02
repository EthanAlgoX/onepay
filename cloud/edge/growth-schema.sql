CREATE TABLE `growth_reviews` (
	`task` text PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`reviewed` integer NOT NULL,
	`updated` integer NOT NULL,
	`operator` text NOT NULL
);
