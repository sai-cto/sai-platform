CREATE TABLE "brss_website_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"request_key" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text,
	"net_id" text,
	"class_year" text,
	"referrer" text,
	"types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"storage_term_months" integer,
	"insurance_extra_cents" integer,
	"ship_home" jsonb,
	"visit" jsonb,
	"supplies" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"order_id" uuid,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	CONSTRAINT "brss_website_orders_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_website_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "brss_website_orders" ADD CONSTRAINT "brss_website_orders_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_website_orders" ADD CONSTRAINT "brss_website_orders_order_fk" FOREIGN KEY ("business_id","environment","order_id") REFERENCES "public"."brss_orders"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "brss_website_orders_scope_idx" ON "brss_website_orders" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_website_orders_request" ON "brss_website_orders" USING btree ("business_id","environment","request_key");--> statement-breakpoint
CREATE INDEX "brss_website_orders_status_idx" ON "brss_website_orders" USING btree ("business_id","environment","status","received_at");--> statement-breakpoint
CREATE POLICY "brss_website_orders_read" ON "brss_website_orders" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_website_orders_write" ON "brss_website_orders" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));