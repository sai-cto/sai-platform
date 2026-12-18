ALTER TABLE "brss_outbox" ADD COLUMN "origin" text DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "brss_outbox" ADD COLUMN "send_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "brss_outbox" ADD COLUMN "dedupe_key" text;--> statement-breakpoint
ALTER TABLE "brss_outbox" ADD COLUMN "sent_to" text;--> statement-breakpoint
ALTER TABLE "brss_outbox" ADD COLUMN "test_copy" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "brss_outbox" ADD COLUMN "sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "brss_outbox" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "brss_outbox" ADD COLUMN "tracking_id" text;--> statement-breakpoint
ALTER TABLE "brss_outbox" ADD COLUMN "message_id" text;--> statement-breakpoint
ALTER TABLE "brss_outbox" ADD COLUMN "note" text;--> statement-breakpoint
CREATE INDEX "brss_outbox_due_idx" ON "brss_outbox" USING btree ("business_id","environment","status","send_at");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_outbox_dedupe" ON "brss_outbox" USING btree ("business_id","environment","dedupe_key");