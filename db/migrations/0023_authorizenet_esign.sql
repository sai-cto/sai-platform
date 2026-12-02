CREATE TABLE "payment_reconciliations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"provider" text NOT NULL,
	"account" text NOT NULL,
	"day" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"settled_count" integer NOT NULL,
	"matched_count" integer NOT NULL,
	"mismatches" jsonb NOT NULL,
	"status" text NOT NULL,
	"error" text,
	CONSTRAINT "payment_reconciliations_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "payment_reconciliations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "hhmc_signature_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"estimate_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"estimate_number" text NOT NULL,
	"estimate_version" integer NOT NULL,
	"signer_name" text NOT NULL,
	"consent" jsonb NOT NULL,
	"clauses" jsonb NOT NULL,
	"intent" text NOT NULL,
	"terms_version" text NOT NULL,
	"terms_pdf_sha256" text,
	"document_sha256" text NOT NULL,
	"signed_file_id" uuid,
	"ip" text,
	"user_agent" text,
	"signed_at" timestamp with time zone NOT NULL,
	"previous_record_sha256" text,
	"record_sha256" text NOT NULL,
	CONSTRAINT "hhmc_signature_records_tenant_id" UNIQUE("business_id","environment","id"),
	CONSTRAINT "hhmc_signature_records_hashes" CHECK ("hhmc_signature_records"."document_sha256" ~ '^[0-9a-f]{64}$' and "hhmc_signature_records"."record_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "hhmc_signature_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hhmc_payment_methods" ALTER COLUMN "provider" SET DEFAULT 'authorizenet';--> statement-breakpoint
ALTER TABLE "hhmc_payment_methods" ALTER COLUMN "stripe_customer_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "hhmc_payment_methods" ALTER COLUMN "stripe_payment_method_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "hhmc_payment_methods" ADD COLUMN "customer_ref" text;--> statement-breakpoint
ALTER TABLE "hhmc_payment_methods" ADD COLUMN "payment_ref" text;--> statement-breakpoint
ALTER TABLE "hhmc_payment_methods" ADD COLUMN "funding" text DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_reconciliations" ADD CONSTRAINT "payment_reconciliations_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hhmc_signature_records" ADD CONSTRAINT "hhmc_signature_records_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hhmc_signature_records" ADD CONSTRAINT "hhmc_signature_records_estimate_fk" FOREIGN KEY ("business_id","environment","estimate_id") REFERENCES "public"."hhmc_estimates"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hhmc_signature_records" ADD CONSTRAINT "hhmc_signature_records_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hhmc_signature_records" ADD CONSTRAINT "hhmc_signature_records_file_fk" FOREIGN KEY ("business_id","environment","signed_file_id") REFERENCES "public"."files"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_reconciliations_scope_idx" ON "payment_reconciliations" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_reconciliations_day" ON "payment_reconciliations" USING btree ("business_id","environment","provider","account","day");--> statement-breakpoint
CREATE INDEX "hhmc_signature_records_scope_idx" ON "hhmc_signature_records" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "hhmc_signature_records_estimate" ON "hhmc_signature_records" USING btree ("business_id","environment","estimate_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hhmc_payment_methods_payment_ref" ON "hhmc_payment_methods" USING btree ("business_id","environment","customer_id","provider","payment_ref");--> statement-breakpoint
CREATE POLICY "payment_reconciliations_read" ON "payment_reconciliations" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "payment_reconciliations_write" ON "payment_reconciliations" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "hhmc_signature_records_read" ON "hhmc_signature_records" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "hhmc_signature_records_write" ON "hhmc_signature_records" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
-- Hand-written: e-signature records are append-only, like the activity log. The app role may
-- not change them, and a trigger stops even the owner role from changing or removing a live one.
-- (Test-mode rows can be deleted, so "Reset test data" still works; they are practice data.)
REVOKE UPDATE, TRUNCATE ON hhmc_signature_records FROM sai_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION hhmc_signature_records_are_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.environment = 'sandbox' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'hhmc_signature_records is append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER hhmc_signature_records_no_update_or_delete
  BEFORE UPDATE OR DELETE ON hhmc_signature_records
  FOR EACH ROW EXECUTE FUNCTION hhmc_signature_records_are_append_only();--> statement-breakpoint
CREATE TRIGGER hhmc_signature_records_no_truncate
  BEFORE TRUNCATE ON hhmc_signature_records
  FOR EACH STATEMENT EXECUTE FUNCTION hhmc_signature_records_are_append_only();
