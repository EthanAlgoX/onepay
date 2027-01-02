CREATE TABLE `commercial_rates` (
	`revision` integer PRIMARY KEY NOT NULL,
	`fee_bps` integer NOT NULL,
	`referral_bps` integer NOT NULL,
	`created` integer NOT NULL,
	`operator` text NOT NULL
);
