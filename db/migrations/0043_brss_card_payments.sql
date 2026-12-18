CREATE TABLE "brss_card_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"purpose" text DEFAULT 'payment' NOT NULL,
	"status" text DEFAULT 'created' NOT NULL,
	"provider" text NOT NULL,
	"order_id" uuid,
	"customer_id" uuid NOT NULL,
	"appointment_id" uuid,
	"line_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"amount_cents" integer DEFAULT 0 NOT NULL,
	"subtotal_cents" integer DEFAULT 0 NOT NULL,
	"discount_cents" integer DEFAULT 0 NOT NULL,
	"tax_cents" integer DEFAULT 0 NOT NULL,
	"tip_cents" integer DEFAULT 0 NOT NULL,
	"saved_card_id" uuid,
	"save_card" boolean DEFAULT false NOT NULL,
	"checkout_ref" text,
	"provider_ref" text,
	"failure_reason" text,
	"payment_id" uuid,
	"idempotency_key" text NOT NULL,
	"submitted_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	CONSTRAINT "brss_card_attempts_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_card_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_card_customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"customer_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"customer_ref" text NOT NULL,
	CONSTRAINT "brss_card_customers_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_card_customers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_card_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"event_id" text NOT NULL,
	"type" text NOT NULL,
	"result" text,
	"processed_at" timestamp with time zone,
	CONSTRAINT "brss_card_events_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_card_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_saved_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"customer_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"method_ref" text NOT NULL,
	"brand" text DEFAULT 'Card' NOT NULL,
	"last4" text DEFAULT '' NOT NULL,
	"exp_month" integer,
	"exp_year" integer,
	CONSTRAINT "brss_saved_cards_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_saved_cards" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "brss_payments" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "brss_card_attempts" ADD CONSTRAINT "brss_card_attempts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_card_attempts" ADD CONSTRAINT "brss_card_attempts_order_fk" FOREIGN KEY ("business_id","environment","order_id") REFERENCES "public"."brss_orders"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_card_attempts" ADD CONSTRAINT "brss_card_attempts_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_card_attempts" ADD CONSTRAINT "brss_card_attempts_appointment_fk" FOREIGN KEY ("business_id","environment","appointment_id") REFERENCES "public"."brss_appointments"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_card_attempts" ADD CONSTRAINT "brss_card_attempts_payment_fk" FOREIGN KEY ("business_id","environment","payment_id") REFERENCES "public"."brss_payments"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_card_customers" ADD CONSTRAINT "brss_card_customers_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_card_customers" ADD CONSTRAINT "brss_card_customers_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_card_events" ADD CONSTRAINT "brss_card_events_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_saved_cards" ADD CONSTRAINT "brss_saved_cards_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_saved_cards" ADD CONSTRAINT "brss_saved_cards_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "brss_card_attempts_scope_idx" ON "brss_card_attempts" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_card_attempts_key" ON "brss_card_attempts" USING btree ("business_id","environment","idempotency_key");--> statement-breakpoint
CREATE INDEX "brss_card_attempts_order_idx" ON "brss_card_attempts" USING btree ("business_id","environment","order_id","status");--> statement-breakpoint
CREATE INDEX "brss_card_attempts_open_idx" ON "brss_card_attempts" USING btree ("business_id","environment","status","created_at");--> statement-breakpoint
CREATE INDEX "brss_card_customers_scope_idx" ON "brss_card_customers" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_card_customers_one" ON "brss_card_customers" USING btree ("business_id","environment","customer_id","provider");--> statement-breakpoint
CREATE INDEX "brss_card_events_scope_idx" ON "brss_card_events" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_card_events_event" ON "brss_card_events" USING btree ("business_id","environment","event_id");--> statement-breakpoint
CREATE INDEX "brss_saved_cards_scope_idx" ON "brss_saved_cards" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_saved_cards_method" ON "brss_saved_cards" USING btree ("business_id","environment","provider","method_ref");--> statement-breakpoint
CREATE INDEX "brss_saved_cards_customer_idx" ON "brss_saved_cards" USING btree ("business_id","environment","customer_id");--> statement-breakpoint
CREATE POLICY "brss_card_attempts_read" ON "brss_card_attempts" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_card_attempts_write" ON "brss_card_attempts" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_card_customers_read" ON "brss_card_customers" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_card_customers_write" ON "brss_card_customers" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_card_events_read" ON "brss_card_events" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_card_events_write" ON "brss_card_events" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_saved_cards_read" ON "brss_saved_cards" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_saved_cards_write" ON "brss_saved_cards" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));