CREATE TABLE `merchant_referrals` (
	`id` text PRIMARY KEY NOT NULL,
	`inviter` text NOT NULL,
	`invitee` text NOT NULL,
	`bps` integer NOT NULL,
	`created` integer NOT NULL,
	FOREIGN KEY (`inviter`) REFERENCES `referral_codes`(`owner`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `merchant_referrals_invitee_unique` ON `merchant_referrals` (`invitee`);--> statement-breakpoint
CREATE INDEX `referral_inviter` ON `merchant_referrals` (`inviter`,`created`);--> statement-breakpoint
CREATE TABLE `referral_codes` (
	`owner` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `referral_codes_code_unique` ON `referral_codes` (`code`);--> statement-breakpoint
CREATE TABLE `referral_settlements` (
	`referral` text PRIMARY KEY NOT NULL,
	`plan_order` text NOT NULL,
	`amount` integer NOT NULL,
	`settled` integer NOT NULL,
	`operator` text NOT NULL,
	`recovered` integer,
	`recovered_by` text,
	FOREIGN KEY (`referral`) REFERENCES `merchant_referrals`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_order`) REFERENCES `merchant_plan_orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `referral_settlements_plan_order_unique` ON `referral_settlements` (`plan_order`);