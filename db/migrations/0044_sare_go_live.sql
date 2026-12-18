CREATE TABLE "sare_payout_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"payout_id" uuid NOT NULL,
	"item_ref" text NOT NULL,
	"kind" text NOT NULL,
	"gross_cents" integer NOT NULL,
	"fee_cents" integer NOT NULL,
	"net_cents" integer NOT NULL,
	"payment_ref" text,
	"payment_id" uuid,
	"description" text,
	CONSTRAINT "sare_payout_items_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_payout_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_payouts" (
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
	"payout_ref" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"status" text NOT NULL,
	"automatic" boolean DEFAULT true NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"arrives_on" date NOT NULL,
	"failure_reason" text,
	"bank_seen_on" date,
	"bank_amount_cents" integer,
	CONSTRAINT "sare_payouts_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_payouts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sare_leases" ADD COLUMN "billed_here_from" text;--> statement-breakpoint
ALTER TABLE "sare_leases" ADD COLUMN "end_before_notice" text;--> statement-breakpoint
ALTER TABLE "sare_ledger_entries" ADD COLUMN "counts_here" boolean;--> statement-breakpoint
ALTER TABLE "sare_payout_items" ADD CONSTRAINT "sare_payout_items_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_payout_items" ADD CONSTRAINT "sare_payout_items_payout_fk" FOREIGN KEY ("business_id","environment","payout_id") REFERENCES "public"."sare_payouts"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_payout_items" ADD CONSTRAINT "sare_payout_items_payment_fk" FOREIGN KEY ("business_id","environment","payment_id") REFERENCES "public"."sare_rent_payments"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_payouts" ADD CONSTRAINT "sare_payouts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sare_payout_items_scope_idx" ON "sare_payout_items" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_payout_items_ref" ON "sare_payout_items" USING btree ("business_id","environment","payout_id","item_ref");--> statement-breakpoint
CREATE INDEX "sare_payout_items_payment_idx" ON "sare_payout_items" USING btree ("business_id","environment","payment_id");--> statement-breakpoint
CREATE INDEX "sare_payouts_scope_idx" ON "sare_payouts" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_payouts_ref" ON "sare_payouts" USING btree ("business_id","environment","provider","payout_ref");--> statement-breakpoint
CREATE INDEX "sare_payouts_sent_idx" ON "sare_payouts" USING btree ("business_id","environment","sent_at");--> statement-breakpoint
CREATE POLICY "sare_payout_items_read" ON "sare_payout_items" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_payout_items_write" ON "sare_payout_items" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_payouts_read" ON "sare_payouts" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_payouts_write" ON "sare_payouts" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));