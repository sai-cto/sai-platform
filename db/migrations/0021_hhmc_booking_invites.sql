ALTER TABLE "hhmc_customer_emails" DROP CONSTRAINT "hhmc_customer_emails_kind";--> statement-breakpoint
ALTER TABLE "hhmc_jobs" ADD COLUMN "calendar_invites" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "hhmc_customer_emails" ADD CONSTRAINT "hhmc_customer_emails_kind" CHECK ("hhmc_customer_emails"."kind" in ('estimate', 'invoice', 'booking', 'calendar'));