ALTER TABLE "hhmc_estimates" ADD COLUMN "delivery_status" text;--> statement-breakpoint
ALTER TABLE "hhmc_estimates" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hhmc_estimates" ADD COLUMN "delivery_to" text;--> statement-breakpoint
ALTER TABLE "hhmc_estimates" ADD COLUMN "delivery_error" text;--> statement-breakpoint
ALTER TABLE "hhmc_job_days" ADD COLUMN "actual_time" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "hhmc_job_days" ADD COLUMN "time_decision" text;--> statement-breakpoint
ALTER TABLE "hhmc_jobs" ADD COLUMN "booking_status" text;--> statement-breakpoint
ALTER TABLE "hhmc_jobs" ADD COLUMN "booking_issue" text;--> statement-breakpoint
ALTER TABLE "hhmc_jobs" ADD COLUMN "booking_checked_at" timestamp with time zone;--> statement-breakpoint
-- Backfill (no row is deleted): a move already on the calendar has its capacity reserved.
UPDATE "hhmc_jobs" SET "booking_status" = 'confirmed' WHERE "stage" = 'booked' AND "booking_status" IS NULL;--> statement-breakpoint
-- An estimate a manager already emailed from the preview counts as delivered.
UPDATE "hhmc_estimates" e SET "delivery_status" = 'sent', "delivered_at" = m."sent_at", "delivery_to" = array_to_string(m."to_addresses", ', ')
FROM (SELECT DISTINCT ON ("estimate_id") "estimate_id", "sent_at", "to_addresses" FROM "hhmc_customer_emails" WHERE "kind" = 'estimate' AND "status" IN ('sent', 'delivered') AND "estimate_id" IS NOT NULL ORDER BY "estimate_id", "sent_at" DESC) m
WHERE e."id" = m."estimate_id" AND e."delivery_status" IS NULL;
