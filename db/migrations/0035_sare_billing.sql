CREATE TABLE "sare_recurring_charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"lease_id" uuid NOT NULL,
	"account" text NOT NULL,
	"description" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"from_month" text NOT NULL,
	"to_month" text,
	CONSTRAINT "sare_recurring_charges_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_recurring_charges" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sare_ledger_entries" ADD COLUMN "billing_key" text;--> statement-breakpoint
ALTER TABLE "sare_recurring_charges" ADD CONSTRAINT "sare_recurring_charges_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_recurring_charges" ADD CONSTRAINT "sare_recurring_charges_lease_fk" FOREIGN KEY ("business_id","environment","lease_id") REFERENCES "public"."sare_leases"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sare_recurring_charges_scope_idx" ON "sare_recurring_charges" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "sare_recurring_charges_lease_idx" ON "sare_recurring_charges" USING btree ("business_id","environment","lease_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_ledger_entries_billing_key" ON "sare_ledger_entries" USING btree ("business_id","environment","billing_key");--> statement-breakpoint
CREATE POLICY "sare_recurring_charges_read" ON "sare_recurring_charges" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_recurring_charges_write" ON "sare_recurring_charges" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));