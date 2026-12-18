CREATE TABLE "brm_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"package_id" uuid NOT NULL,
	"run_id" uuid,
	"at" timestamp with time zone NOT NULL,
	"by_name" text NOT NULL,
	"reason" text NOT NULL,
	CONSTRAINT "brm_attempts_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brm_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brm_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"package_id" uuid,
	"customer_id" uuid,
	"body" text NOT NULL,
	"author_name" text NOT NULL,
	CONSTRAINT "brm_notes_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brm_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brm_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"order_number" text NOT NULL,
	"shopify_id" text,
	"read_from" text DEFAULT 'shopify' NOT NULL,
	"placed_at" timestamp with time zone NOT NULL,
	"financial_status" text DEFAULT 'paid' NOT NULL,
	"fulfillment_status" text DEFAULT 'unfulfilled' NOT NULL,
	"fulfilled_at" timestamp with time zone,
	"canceled_at" timestamp with time zone,
	"discount_cents" integer DEFAULT 0 NOT NULL,
	"shipping_cents" integer DEFAULT 0 NOT NULL,
	"tax_cents" integer DEFAULT 0 NOT NULL,
	"total_cents" integer DEFAULT 0 NOT NULL,
	"refunded_cents" integer DEFAULT 0 NOT NULL,
	"customer_id" uuid,
	"buyer_name" text,
	"buyer_email" text,
	"buyer_phone" text,
	"ship_to" jsonb,
	"shipping_method" text,
	"note" text,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"risk" text,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "brm_orders_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brm_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brm_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"order_id" uuid,
	"order_number" text,
	"ordinal" integer DEFAULT 1 NOT NULL,
	"line_key" text,
	"customer_id" uuid,
	"ordered_at" timestamp with time zone,
	"service" text DEFAULT 'same_day' NOT NULL,
	"paid_size" text,
	"price_cents" integer DEFAULT 0 NOT NULL,
	"canceled_in_shopify" boolean DEFAULT false NOT NULL,
	"recipient" text,
	"phone" text,
	"email" text,
	"carrier" text,
	"tracking" text,
	"tracking_key" text,
	"building" text,
	"room" text,
	"details_edited" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'expected' NOT NULL,
	"received_at" timestamp with time zone,
	"received_by" text,
	"shelf" text,
	"actual_size" text,
	"due_on" date,
	"run_id" uuid,
	"delivered_at" timestamp with time zone,
	"delivered_by" text,
	"handover" text,
	"recorded_later" boolean DEFAULT false NOT NULL,
	"closed_reason" text,
	"extra_cents" integer DEFAULT 0 NOT NULL,
	"extra_status" text,
	CONSTRAINT "brm_packages_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brm_packages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brm_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"day" date NOT NULL,
	"runner" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "brm_runs_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brm_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brm_syncs" (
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
	"by_name" text NOT NULL,
	"rows_read" integer DEFAULT 0 NOT NULL,
	"created" integer DEFAULT 0 NOT NULL,
	"updated" integer DEFAULT 0 NOT NULL,
	"unchanged" integer DEFAULT 0 NOT NULL,
	"problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"orders_synced_to" timestamp with time zone,
	"customers_synced_to" timestamp with time zone,
	"last_check" jsonb,
	CONSTRAINT "brm_syncs_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brm_syncs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cbb_charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"rental_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"status" text DEFAULT 'owed' NOT NULL,
	"added_on" date NOT NULL,
	"settled_on" date,
	"note" text,
	CONSTRAINT "cbb_charges_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "cbb_charges" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cbb_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"rental_id" uuid,
	"customer_id" uuid,
	"body" text NOT NULL,
	"author_name" text NOT NULL,
	CONSTRAINT "cbb_notes_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "cbb_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cbb_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"order_number" text NOT NULL,
	"shopify_id" text,
	"read_from" text DEFAULT 'shopify' NOT NULL,
	"placed_at" timestamp with time zone NOT NULL,
	"financial_status" text DEFAULT 'paid' NOT NULL,
	"fulfillment_status" text DEFAULT 'unfulfilled' NOT NULL,
	"fulfilled_at" timestamp with time zone,
	"canceled_at" timestamp with time zone,
	"discount_cents" integer DEFAULT 0 NOT NULL,
	"shipping_cents" integer DEFAULT 0 NOT NULL,
	"tax_cents" integer DEFAULT 0 NOT NULL,
	"total_cents" integer DEFAULT 0 NOT NULL,
	"refunded_cents" integer DEFAULT 0 NOT NULL,
	"customer_id" uuid,
	"buyer_name" text,
	"buyer_email" text,
	"buyer_phone" text,
	"ship_to" jsonb,
	"shipping_method" text,
	"note" text,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"risk" text,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "cbb_orders_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "cbb_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cbb_rentals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"order_id" uuid NOT NULL,
	"order_number" text NOT NULL,
	"ordinal" integer DEFAULT 1 NOT NULL,
	"line_key" text,
	"customer_id" uuid,
	"placed_on" date NOT NULL,
	"term_id" uuid,
	"size" text,
	"sheets" boolean,
	"canceled_in_shopify" boolean DEFAULT false NOT NULL,
	"student_name" text,
	"phone" text,
	"email" text,
	"building" text,
	"room" text,
	"place_notes" text,
	"place_edited" boolean DEFAULT false NOT NULL,
	"stage" text DEFAULT 'to_deliver' NOT NULL,
	"delivered_on" date,
	"returned_on" date,
	"recorded_later" boolean DEFAULT false NOT NULL,
	"condition" text,
	"condition_outcome" text,
	"condition_settled_on" date,
	"cancel_reason" text,
	CONSTRAINT "cbb_rentals_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "cbb_rentals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cbb_stock" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"name" text NOT NULL,
	"size" text,
	"owned" integer DEFAULT 0 NOT NULL,
	"counted_on" date,
	CONSTRAINT "cbb_stock_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "cbb_stock" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cbb_stock_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"stock_id" uuid NOT NULL,
	"owned_before" integer NOT NULL,
	"owned_after" integer NOT NULL,
	"reason" text NOT NULL,
	"by_name" text NOT NULL,
	CONSTRAINT "cbb_stock_changes_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "cbb_stock_changes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cbb_syncs" (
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
	"by_name" text NOT NULL,
	"rows_read" integer DEFAULT 0 NOT NULL,
	"created" integer DEFAULT 0 NOT NULL,
	"updated" integer DEFAULT 0 NOT NULL,
	"unchanged" integer DEFAULT 0 NOT NULL,
	"problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"orders_synced_to" timestamp with time zone,
	"customers_synced_to" timestamp with time zone,
	"last_check" jsonb,
	CONSTRAINT "cbb_syncs_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "cbb_syncs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cbb_terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"deliver_from" date,
	"deliver_by" date,
	"pickup_from" date,
	"pickup_by" date,
	CONSTRAINT "cbb_terms_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "cbb_terms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cbb_visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"rental_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"day" date NOT NULL,
	"window_start" text,
	"window_end" text,
	"crew" text,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"finished_at" timestamp with time zone,
	"finished_by" text,
	"outcome_note" text,
	CONSTRAINT "cbb_visits_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "cbb_visits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "brm_attempts" ADD CONSTRAINT "brm_attempts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brm_attempts" ADD CONSTRAINT "brm_attempts_package_fk" FOREIGN KEY ("business_id","environment","package_id") REFERENCES "public"."brm_packages"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brm_attempts" ADD CONSTRAINT "brm_attempts_run_fk" FOREIGN KEY ("business_id","environment","run_id") REFERENCES "public"."brm_runs"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brm_notes" ADD CONSTRAINT "brm_notes_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brm_notes" ADD CONSTRAINT "brm_notes_package_fk" FOREIGN KEY ("business_id","environment","package_id") REFERENCES "public"."brm_packages"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brm_notes" ADD CONSTRAINT "brm_notes_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brm_orders" ADD CONSTRAINT "brm_orders_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brm_orders" ADD CONSTRAINT "brm_orders_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brm_packages" ADD CONSTRAINT "brm_packages_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brm_packages" ADD CONSTRAINT "brm_packages_order_fk" FOREIGN KEY ("business_id","environment","order_id") REFERENCES "public"."brm_orders"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brm_packages" ADD CONSTRAINT "brm_packages_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brm_packages" ADD CONSTRAINT "brm_packages_run_fk" FOREIGN KEY ("business_id","environment","run_id") REFERENCES "public"."brm_runs"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brm_runs" ADD CONSTRAINT "brm_runs_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brm_syncs" ADD CONSTRAINT "brm_syncs_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_charges" ADD CONSTRAINT "cbb_charges_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_charges" ADD CONSTRAINT "cbb_charges_rental_fk" FOREIGN KEY ("business_id","environment","rental_id") REFERENCES "public"."cbb_rentals"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_notes" ADD CONSTRAINT "cbb_notes_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_notes" ADD CONSTRAINT "cbb_notes_rental_fk" FOREIGN KEY ("business_id","environment","rental_id") REFERENCES "public"."cbb_rentals"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_notes" ADD CONSTRAINT "cbb_notes_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_orders" ADD CONSTRAINT "cbb_orders_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_orders" ADD CONSTRAINT "cbb_orders_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_rentals" ADD CONSTRAINT "cbb_rentals_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_rentals" ADD CONSTRAINT "cbb_rentals_order_fk" FOREIGN KEY ("business_id","environment","order_id") REFERENCES "public"."cbb_orders"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_rentals" ADD CONSTRAINT "cbb_rentals_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_rentals" ADD CONSTRAINT "cbb_rentals_term_fk" FOREIGN KEY ("business_id","environment","term_id") REFERENCES "public"."cbb_terms"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_stock" ADD CONSTRAINT "cbb_stock_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_stock_changes" ADD CONSTRAINT "cbb_stock_changes_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_stock_changes" ADD CONSTRAINT "cbb_stock_changes_stock_fk" FOREIGN KEY ("business_id","environment","stock_id") REFERENCES "public"."cbb_stock"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_syncs" ADD CONSTRAINT "cbb_syncs_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_terms" ADD CONSTRAINT "cbb_terms_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_visits" ADD CONSTRAINT "cbb_visits_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_visits" ADD CONSTRAINT "cbb_visits_rental_fk" FOREIGN KEY ("business_id","environment","rental_id") REFERENCES "public"."cbb_rentals"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "brm_attempts_scope_idx" ON "brm_attempts" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "brm_attempts_package_idx" ON "brm_attempts" USING btree ("business_id","environment","package_id");--> statement-breakpoint
CREATE INDEX "brm_notes_scope_idx" ON "brm_notes" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "brm_notes_package_idx" ON "brm_notes" USING btree ("business_id","environment","package_id");--> statement-breakpoint
CREATE INDEX "brm_notes_customer_idx" ON "brm_notes" USING btree ("business_id","environment","customer_id");--> statement-breakpoint
CREATE INDEX "brm_orders_scope_idx" ON "brm_orders" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brm_orders_number" ON "brm_orders" USING btree ("business_id","environment","order_number");--> statement-breakpoint
CREATE INDEX "brm_orders_placed_idx" ON "brm_orders" USING btree ("business_id","environment","placed_at");--> statement-breakpoint
CREATE INDEX "brm_orders_customer_idx" ON "brm_orders" USING btree ("business_id","environment","customer_id");--> statement-breakpoint
CREATE INDEX "brm_packages_scope_idx" ON "brm_packages" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brm_packages_source" ON "brm_packages" USING btree ("business_id","environment","order_id","ordinal");--> statement-breakpoint
CREATE INDEX "brm_packages_status_idx" ON "brm_packages" USING btree ("business_id","environment","status");--> statement-breakpoint
CREATE INDEX "brm_packages_tracking_idx" ON "brm_packages" USING btree ("business_id","environment","tracking_key");--> statement-breakpoint
CREATE INDEX "brm_packages_customer_idx" ON "brm_packages" USING btree ("business_id","environment","customer_id");--> statement-breakpoint
CREATE INDEX "brm_runs_scope_idx" ON "brm_runs" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "brm_runs_day_idx" ON "brm_runs" USING btree ("business_id","environment","day");--> statement-breakpoint
CREATE INDEX "brm_syncs_scope_idx" ON "brm_syncs" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "brm_syncs_kind_idx" ON "brm_syncs" USING btree ("business_id","environment","kind","created_at");--> statement-breakpoint
CREATE INDEX "cbb_charges_scope_idx" ON "cbb_charges" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "cbb_charges_rental_idx" ON "cbb_charges" USING btree ("business_id","environment","rental_id");--> statement-breakpoint
CREATE INDEX "cbb_notes_scope_idx" ON "cbb_notes" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "cbb_notes_rental_idx" ON "cbb_notes" USING btree ("business_id","environment","rental_id");--> statement-breakpoint
CREATE INDEX "cbb_notes_customer_idx" ON "cbb_notes" USING btree ("business_id","environment","customer_id");--> statement-breakpoint
CREATE INDEX "cbb_orders_scope_idx" ON "cbb_orders" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "cbb_orders_number" ON "cbb_orders" USING btree ("business_id","environment","order_number");--> statement-breakpoint
CREATE INDEX "cbb_orders_placed_idx" ON "cbb_orders" USING btree ("business_id","environment","placed_at");--> statement-breakpoint
CREATE INDEX "cbb_orders_customer_idx" ON "cbb_orders" USING btree ("business_id","environment","customer_id");--> statement-breakpoint
CREATE INDEX "cbb_rentals_scope_idx" ON "cbb_rentals" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "cbb_rentals_source" ON "cbb_rentals" USING btree ("business_id","environment","order_id","ordinal");--> statement-breakpoint
CREATE INDEX "cbb_rentals_stage_idx" ON "cbb_rentals" USING btree ("business_id","environment","stage");--> statement-breakpoint
CREATE INDEX "cbb_rentals_customer_idx" ON "cbb_rentals" USING btree ("business_id","environment","customer_id");--> statement-breakpoint
CREATE INDEX "cbb_stock_scope_idx" ON "cbb_stock" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "cbb_stock_changes_scope_idx" ON "cbb_stock_changes" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "cbb_stock_changes_stock_idx" ON "cbb_stock_changes" USING btree ("business_id","environment","stock_id");--> statement-breakpoint
CREATE INDEX "cbb_syncs_scope_idx" ON "cbb_syncs" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "cbb_syncs_kind_idx" ON "cbb_syncs" USING btree ("business_id","environment","kind","created_at");--> statement-breakpoint
CREATE INDEX "cbb_terms_scope_idx" ON "cbb_terms" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "cbb_terms_key" ON "cbb_terms" USING btree ("business_id","environment","key");--> statement-breakpoint
CREATE INDEX "cbb_visits_scope_idx" ON "cbb_visits" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "cbb_visits_day_idx" ON "cbb_visits" USING btree ("business_id","environment","day");--> statement-breakpoint
CREATE INDEX "cbb_visits_rental_idx" ON "cbb_visits" USING btree ("business_id","environment","rental_id");--> statement-breakpoint
CREATE POLICY "brm_attempts_read" ON "brm_attempts" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brm_attempts_write" ON "brm_attempts" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brm_notes_read" ON "brm_notes" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brm_notes_write" ON "brm_notes" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brm_orders_read" ON "brm_orders" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brm_orders_write" ON "brm_orders" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brm_packages_read" ON "brm_packages" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brm_packages_write" ON "brm_packages" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brm_runs_read" ON "brm_runs" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brm_runs_write" ON "brm_runs" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brm_syncs_read" ON "brm_syncs" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brm_syncs_write" ON "brm_syncs" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "cbb_charges_read" ON "cbb_charges" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "cbb_charges_write" ON "cbb_charges" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "cbb_notes_read" ON "cbb_notes" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "cbb_notes_write" ON "cbb_notes" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "cbb_orders_read" ON "cbb_orders" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "cbb_orders_write" ON "cbb_orders" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "cbb_rentals_read" ON "cbb_rentals" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "cbb_rentals_write" ON "cbb_rentals" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "cbb_stock_read" ON "cbb_stock" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "cbb_stock_write" ON "cbb_stock" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "cbb_stock_changes_read" ON "cbb_stock_changes" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "cbb_stock_changes_write" ON "cbb_stock_changes" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "cbb_syncs_read" ON "cbb_syncs" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "cbb_syncs_write" ON "cbb_syncs" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "cbb_terms_read" ON "cbb_terms" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "cbb_terms_write" ON "cbb_terms" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "cbb_visits_read" ON "cbb_visits" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "cbb_visits_write" ON "cbb_visits" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));