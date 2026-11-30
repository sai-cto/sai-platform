CREATE TABLE "hhmc_customer_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"kind" text NOT NULL,
	"job_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"estimate_id" uuid,
	"invoice_id" uuid,
	"from_address" text NOT NULL,
	"to_addresses" text[] NOT NULL,
	"cc_addresses" text[] DEFAULT '{}'::text[] NOT NULL,
	"requested_to" text[] NOT NULL,
	"requested_cc" text[] DEFAULT '{}'::text[] NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"link" text,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'sending' NOT NULL,
	"error" text,
	"provider" text NOT NULL,
	"provider_message_id" text,
	"test_mode" boolean DEFAULT false NOT NULL,
	"sent_by_name" text NOT NULL,
	"sent_at" timestamp with time zone,
	"status_checked_at" timestamp with time zone,
	"resend_of_id" uuid,
	"attempt_key" text NOT NULL,
	CONSTRAINT "hhmc_customer_emails_tenant_id" UNIQUE("business_id","environment","id"),
	CONSTRAINT "hhmc_customer_emails_kind" CHECK ("hhmc_customer_emails"."kind" in ('estimate', 'invoice'))
);
--> statement-breakpoint
ALTER TABLE "hhmc_customer_emails" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hhmc_customer_emails" ADD CONSTRAINT "hhmc_customer_emails_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hhmc_customer_emails" ADD CONSTRAINT "hhmc_customer_emails_job_fk" FOREIGN KEY ("business_id","environment","job_id") REFERENCES "public"."hhmc_jobs"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hhmc_customer_emails" ADD CONSTRAINT "hhmc_customer_emails_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hhmc_customer_emails" ADD CONSTRAINT "hhmc_customer_emails_estimate_fk" FOREIGN KEY ("business_id","environment","estimate_id") REFERENCES "public"."hhmc_estimates"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hhmc_customer_emails" ADD CONSTRAINT "hhmc_customer_emails_invoice_fk" FOREIGN KEY ("business_id","environment","invoice_id") REFERENCES "public"."hhmc_invoices"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hhmc_customer_emails_scope_idx" ON "hhmc_customer_emails" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "hhmc_customer_emails_attempt" ON "hhmc_customer_emails" USING btree ("business_id","environment","attempt_key");--> statement-breakpoint
CREATE INDEX "hhmc_customer_emails_job_idx" ON "hhmc_customer_emails" USING btree ("business_id","job_id");--> statement-breakpoint
CREATE INDEX "hhmc_customer_emails_customer_idx" ON "hhmc_customer_emails" USING btree ("business_id","customer_id");--> statement-breakpoint
CREATE POLICY "hhmc_customer_emails_read" ON "hhmc_customer_emails" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "hhmc_customer_emails_write" ON "hhmc_customer_emails" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));