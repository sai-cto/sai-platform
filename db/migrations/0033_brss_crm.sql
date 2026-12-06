CREATE TABLE "brss_appointments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"sf_id" text,
	"appointment_number" text NOT NULL,
	"order_id" uuid,
	"customer_id" uuid,
	"type" text NOT NULL,
	"status" text DEFAULT 'unconfirmed' NOT NULL,
	"day" date,
	"time_window" text,
	"region" text,
	"building" text,
	"room" text,
	"address1" text,
	"address2" text,
	"city" text,
	"state" text,
	"zip" text,
	"elevator" boolean DEFAULT false NOT NULL,
	"contact_name" text,
	"contact_email" text,
	"contact_phone" text,
	"net_id" text,
	"class_year" text,
	"estimated_boxes" integer,
	"estimated_non_boxed" integer,
	"packing_estimate_hours" double precision,
	"notes" text,
	"truck_id" uuid,
	"packing_answer" text,
	"packing_hours" double precision,
	"locked_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"last_reminder_sent_at" timestamp with time zone,
	"last_reminder_type" text,
	"sf_created_at" timestamp with time zone,
	CONSTRAINT "brss_appointments_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_appointments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_articles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"sf_id" text,
	"article_number" text NOT NULL,
	"customer_id" uuid,
	"type" text NOT NULL,
	"product_id" uuid,
	"description" text,
	"status" text,
	"weight_lbs" double precision,
	"length_in" double precision,
	"width_in" double precision,
	"height_in" double precision,
	"billable_weight" integer,
	"other_storage_price_cents" integer,
	"additional_insurance_cents" integer,
	"warehouse" text,
	"section" text,
	"row" text,
	"pallet" text,
	"sf_created_at" timestamp with time zone,
	CONSTRAINT "brss_articles_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_articles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_blocked_dates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"sf_id" text,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"all_day" boolean DEFAULT true NOT NULL,
	"windows" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"buildings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reason" text,
	CONSTRAINT "brss_blocked_dates_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_blocked_dates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_content" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"sf_id" text,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"category" text,
	"display_on_website" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "brss_content_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_content" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_customer_profiles" (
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
	"sf_id" text,
	"sf_account_id" text,
	"sf_contact_id" text,
	"net_id" text,
	"class_year" text,
	"major" text,
	"college" text,
	"affiliation" text,
	"referrer" text,
	"sms_marketing_opt_in" boolean DEFAULT false NOT NULL,
	"sms_consent_at" timestamp with time zone,
	"sms_consent_source" text,
	"sms_consent_phone" text,
	"stripe_customer_ref" text,
	"sf_created_at" timestamp with time zone,
	CONSTRAINT "brss_customer_profiles_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_customer_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"sf_id" text,
	"issue_number" text NOT NULL,
	"area" text DEFAULT 'General' NOT NULL,
	"message" text NOT NULL,
	"details" text,
	"record_ref" text,
	"resolved" boolean DEFAULT false NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brss_issues_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_issues" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_move_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"sf_id" text,
	"request_number" text NOT NULL,
	"customer_id" uuid,
	"contact_name" text NOT NULL,
	"contact_email" text,
	"contact_phone" text,
	"from_building" text,
	"to_building" text,
	"move_date" date,
	"what_is_moving" text,
	"quote_cents" integer,
	"status" text DEFAULT 'new' NOT NULL,
	"notes" text,
	CONSTRAINT "brss_move_requests_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_move_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_order_articles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"sf_id" text,
	"order_id" uuid NOT NULL,
	"article_id" uuid NOT NULL,
	"cornell_shipping_account" boolean DEFAULT false NOT NULL,
	"received_from_zip" text,
	CONSTRAINT "brss_order_articles_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_order_articles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"sf_id" text,
	"order_id" uuid NOT NULL,
	"product_id" uuid,
	"article_id" uuid,
	"description" text DEFAULT '' NOT NULL,
	"unit_price_cents" integer DEFAULT 0 NOT NULL,
	"quantity_hundredths" integer DEFAULT 100 NOT NULL,
	"total_cents" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"kind" text DEFAULT 'manual' NOT NULL,
	"automatic" boolean DEFAULT false NOT NULL,
	"service_date" date,
	"appointment_id" uuid,
	"sf_created_at" timestamp with time zone,
	CONSTRAINT "brss_order_items_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_order_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"sf_id" text,
	"order_number" text NOT NULL,
	"customer_id" uuid,
	"types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"order_date" date NOT NULL,
	"storage_term_months" integer,
	"storage_effective_date" date,
	"storage_expiration_date" date,
	"order_location" text,
	"warehouse_notes" text,
	"large_items" text,
	"delivered_on" date,
	"items_discarded_on" date,
	"is_test" boolean DEFAULT false NOT NULL,
	"campus_category" text,
	"counter" boolean DEFAULT false NOT NULL,
	"prearrival" boolean DEFAULT false NOT NULL,
	"net_id" text,
	"current_building" text,
	"current_room" text,
	"housing_updated_at" timestamp with time zone,
	"ship_home_name" text,
	"ship_home_address1" text,
	"ship_home_address2" text,
	"ship_home_city" text,
	"ship_home_state" text,
	"ship_home_zip" text,
	"ship_home_phone" text,
	"ship_home_date" date,
	"ship_home_zone" integer,
	"ship_to_cornell_packages" integer,
	"insurance_extra_cover_cents" integer DEFAULT 0 NOT NULL,
	"discount_cents" integer DEFAULT 0 NOT NULL,
	"tip_cents" integer DEFAULT 0 NOT NULL,
	"subtotal_cents" integer DEFAULT 0 NOT NULL,
	"tax_cents" integer DEFAULT 0 NOT NULL,
	"total_cents" integer DEFAULT 0 NOT NULL,
	"paid_cents" integer DEFAULT 0 NOT NULL,
	"unpaid_items" integer DEFAULT 0 NOT NULL,
	"peak_fee_waived" boolean DEFAULT false NOT NULL,
	"overdue_monthly_fee_cents" integer,
	"overdue_months_charged" integer DEFAULT 0 NOT NULL,
	"notes" text,
	"sf_created_at" timestamp with time zone,
	CONSTRAINT "brss_orders_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"channel" text DEFAULT 'email' NOT NULL,
	"template" text NOT NULL,
	"to_address" text DEFAULT '' NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"order_id" uuid,
	"appointment_id" uuid,
	"status" text DEFAULT 'logged' NOT NULL,
	CONSTRAINT "brss_outbox_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_outbox" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"sf_id" text,
	"order_id" uuid,
	"customer_id" uuid,
	"appointment_id" uuid,
	"amount_cents" integer NOT NULL,
	"kind" text DEFAULT 'charge' NOT NULL,
	"method" text DEFAULT 'card' NOT NULL,
	"reference" text,
	"amount_description" text,
	"subtotal_cents" integer,
	"discount_cents" integer,
	"tax_cents" integer,
	"tip_cents" integer,
	"card_brand" text,
	"card_last4" text,
	"stripe_charge_ref" text,
	"stripe_card_ref" text,
	"refunded_cents" integer DEFAULT 0 NOT NULL,
	"refund_notes" text,
	"paid_at" timestamp with time zone DEFAULT now() NOT NULL,
	"idempotency_key" text,
	CONSTRAINT "brss_payments_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"sf_id" text,
	"name" text NOT NULL,
	"code" text,
	"family" text DEFAULT 'Other' NOT NULL,
	"description" text,
	"price_cents" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"non_boxed" boolean DEFAULT false NOT NULL,
	"prearrival" boolean DEFAULT false NOT NULL,
	"role" text,
	CONSTRAINT "brss_products_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_settings" (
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
	"value" jsonb,
	CONSTRAINT "brss_settings_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_storage_term_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"sf_id" text,
	"term_months" integer NOT NULL,
	"is_overweight" boolean DEFAULT false NOT NULL,
	"product_id" uuid NOT NULL,
	CONSTRAINT "brss_storage_term_products_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_storage_term_products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_trucks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"sf_id" text,
	"name" text NOT NULL,
	"crew" text,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "brss_trucks_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_trucks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_zip_zones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"sf_id" text,
	"zip_low" text NOT NULL,
	"zip_high" text NOT NULL,
	"zone" integer NOT NULL,
	CONSTRAINT "brss_zip_zones_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_zip_zones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_zone_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"sf_id" text,
	"zone" integer NOT NULL,
	"weight_lbs" integer NOT NULL,
	"ship_home_cents" integer,
	"ship_cornell_cents" integer,
	CONSTRAINT "brss_zone_rates_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_zone_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "brss_appointments" ADD CONSTRAINT "brss_appointments_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_appointments" ADD CONSTRAINT "brss_appointments_order_fk" FOREIGN KEY ("business_id","environment","order_id") REFERENCES "public"."brss_orders"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_appointments" ADD CONSTRAINT "brss_appointments_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_appointments" ADD CONSTRAINT "brss_appointments_truck_fk" FOREIGN KEY ("business_id","environment","truck_id") REFERENCES "public"."brss_trucks"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_articles" ADD CONSTRAINT "brss_articles_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_articles" ADD CONSTRAINT "brss_articles_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_articles" ADD CONSTRAINT "brss_articles_product_fk" FOREIGN KEY ("business_id","environment","product_id") REFERENCES "public"."brss_products"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_blocked_dates" ADD CONSTRAINT "brss_blocked_dates_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_content" ADD CONSTRAINT "brss_content_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_customer_profiles" ADD CONSTRAINT "brss_customer_profiles_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_customer_profiles" ADD CONSTRAINT "brss_customer_profiles_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_issues" ADD CONSTRAINT "brss_issues_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_move_requests" ADD CONSTRAINT "brss_move_requests_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_move_requests" ADD CONSTRAINT "brss_move_requests_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_order_articles" ADD CONSTRAINT "brss_order_articles_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_order_articles" ADD CONSTRAINT "brss_order_articles_order_fk" FOREIGN KEY ("business_id","environment","order_id") REFERENCES "public"."brss_orders"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_order_articles" ADD CONSTRAINT "brss_order_articles_article_fk" FOREIGN KEY ("business_id","environment","article_id") REFERENCES "public"."brss_articles"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_order_items" ADD CONSTRAINT "brss_order_items_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_order_items" ADD CONSTRAINT "brss_order_items_order_fk" FOREIGN KEY ("business_id","environment","order_id") REFERENCES "public"."brss_orders"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_order_items" ADD CONSTRAINT "brss_order_items_product_fk" FOREIGN KEY ("business_id","environment","product_id") REFERENCES "public"."brss_products"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_order_items" ADD CONSTRAINT "brss_order_items_article_fk" FOREIGN KEY ("business_id","environment","article_id") REFERENCES "public"."brss_articles"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_orders" ADD CONSTRAINT "brss_orders_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_orders" ADD CONSTRAINT "brss_orders_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_outbox" ADD CONSTRAINT "brss_outbox_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_outbox" ADD CONSTRAINT "brss_outbox_order_fk" FOREIGN KEY ("business_id","environment","order_id") REFERENCES "public"."brss_orders"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_outbox" ADD CONSTRAINT "brss_outbox_appointment_fk" FOREIGN KEY ("business_id","environment","appointment_id") REFERENCES "public"."brss_appointments"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_payments" ADD CONSTRAINT "brss_payments_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_payments" ADD CONSTRAINT "brss_payments_order_fk" FOREIGN KEY ("business_id","environment","order_id") REFERENCES "public"."brss_orders"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_payments" ADD CONSTRAINT "brss_payments_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_payments" ADD CONSTRAINT "brss_payments_appointment_fk" FOREIGN KEY ("business_id","environment","appointment_id") REFERENCES "public"."brss_appointments"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_products" ADD CONSTRAINT "brss_products_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_settings" ADD CONSTRAINT "brss_settings_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_storage_term_products" ADD CONSTRAINT "brss_storage_term_products_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_storage_term_products" ADD CONSTRAINT "brss_storage_term_products_product_fk" FOREIGN KEY ("business_id","environment","product_id") REFERENCES "public"."brss_products"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_trucks" ADD CONSTRAINT "brss_trucks_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_zip_zones" ADD CONSTRAINT "brss_zip_zones_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_zone_rates" ADD CONSTRAINT "brss_zone_rates_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "brss_appointments_scope_idx" ON "brss_appointments" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_appointments_sf_id" ON "brss_appointments" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE INDEX "brss_appointments_day_idx" ON "brss_appointments" USING btree ("business_id","environment","day");--> statement-breakpoint
CREATE INDEX "brss_appointments_order_idx" ON "brss_appointments" USING btree ("business_id","environment","order_id");--> statement-breakpoint
CREATE INDEX "brss_articles_scope_idx" ON "brss_articles" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_articles_sf_id" ON "brss_articles" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE INDEX "brss_articles_customer_idx" ON "brss_articles" USING btree ("business_id","environment","customer_id");--> statement-breakpoint
CREATE INDEX "brss_articles_status_idx" ON "brss_articles" USING btree ("business_id","environment","status");--> statement-breakpoint
CREATE INDEX "brss_blocked_dates_scope_idx" ON "brss_blocked_dates" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_blocked_dates_sf_id" ON "brss_blocked_dates" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE INDEX "brss_blocked_dates_range_idx" ON "brss_blocked_dates" USING btree ("business_id","environment","start_date","end_date");--> statement-breakpoint
CREATE INDEX "brss_content_scope_idx" ON "brss_content" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_content_sf_id" ON "brss_content" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE INDEX "brss_customer_profiles_scope_idx" ON "brss_customer_profiles" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_customer_profiles_sf_id" ON "brss_customer_profiles" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_customer_profiles_customer" ON "brss_customer_profiles" USING btree ("business_id","environment","customer_id");--> statement-breakpoint
CREATE INDEX "brss_customer_profiles_netid_idx" ON "brss_customer_profiles" USING btree ("business_id","environment","net_id");--> statement-breakpoint
CREATE INDEX "brss_issues_scope_idx" ON "brss_issues" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_issues_sf_id" ON "brss_issues" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE INDEX "brss_move_requests_scope_idx" ON "brss_move_requests" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_move_requests_sf_id" ON "brss_move_requests" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE INDEX "brss_order_articles_scope_idx" ON "brss_order_articles" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_order_articles_sf_id" ON "brss_order_articles" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE INDEX "brss_order_articles_order_idx" ON "brss_order_articles" USING btree ("business_id","environment","order_id");--> statement-breakpoint
CREATE INDEX "brss_order_articles_article_idx" ON "brss_order_articles" USING btree ("business_id","environment","article_id");--> statement-breakpoint
CREATE INDEX "brss_order_items_scope_idx" ON "brss_order_items" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_order_items_sf_id" ON "brss_order_items" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE INDEX "brss_order_items_order_idx" ON "brss_order_items" USING btree ("business_id","environment","order_id");--> statement-breakpoint
CREATE INDEX "brss_orders_scope_idx" ON "brss_orders" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_orders_sf_id" ON "brss_orders" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE INDEX "brss_orders_number_idx" ON "brss_orders" USING btree ("business_id","environment","order_number");--> statement-breakpoint
CREATE INDEX "brss_orders_customer_idx" ON "brss_orders" USING btree ("business_id","environment","customer_id");--> statement-breakpoint
CREATE INDEX "brss_orders_status_idx" ON "brss_orders" USING btree ("business_id","environment","status");--> statement-breakpoint
CREATE INDEX "brss_outbox_scope_idx" ON "brss_outbox" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "brss_outbox_order_idx" ON "brss_outbox" USING btree ("business_id","environment","order_id");--> statement-breakpoint
CREATE INDEX "brss_payments_scope_idx" ON "brss_payments" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_payments_sf_id" ON "brss_payments" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE INDEX "brss_payments_order_idx" ON "brss_payments" USING btree ("business_id","environment","order_id");--> statement-breakpoint
CREATE INDEX "brss_payments_paid_idx" ON "brss_payments" USING btree ("business_id","environment","paid_at");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_payments_idempotency_key" ON "brss_payments" USING btree ("business_id","environment","idempotency_key") WHERE "brss_payments"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "brss_products_scope_idx" ON "brss_products" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_products_sf_id" ON "brss_products" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE INDEX "brss_products_family_idx" ON "brss_products" USING btree ("business_id","environment","family");--> statement-breakpoint
CREATE INDEX "brss_settings_scope_idx" ON "brss_settings" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "brss_settings_key_idx" ON "brss_settings" USING btree ("business_id","environment","key");--> statement-breakpoint
CREATE INDEX "brss_storage_term_products_scope_idx" ON "brss_storage_term_products" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_storage_term_products_sf_id" ON "brss_storage_term_products" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE INDEX "brss_trucks_scope_idx" ON "brss_trucks" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_trucks_sf_id" ON "brss_trucks" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE INDEX "brss_zip_zones_scope_idx" ON "brss_zip_zones" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_zip_zones_sf_id" ON "brss_zip_zones" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE INDEX "brss_zone_rates_scope_idx" ON "brss_zone_rates" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_zone_rates_sf_id" ON "brss_zone_rates" USING btree ("business_id","environment","sf_id");--> statement-breakpoint
CREATE INDEX "brss_zone_rates_lookup_idx" ON "brss_zone_rates" USING btree ("business_id","environment","zone","weight_lbs");--> statement-breakpoint
CREATE POLICY "brss_appointments_read" ON "brss_appointments" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_appointments_write" ON "brss_appointments" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_articles_read" ON "brss_articles" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_articles_write" ON "brss_articles" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_blocked_dates_read" ON "brss_blocked_dates" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_blocked_dates_write" ON "brss_blocked_dates" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_content_read" ON "brss_content" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_content_write" ON "brss_content" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_customer_profiles_read" ON "brss_customer_profiles" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_customer_profiles_write" ON "brss_customer_profiles" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_issues_read" ON "brss_issues" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_issues_write" ON "brss_issues" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_move_requests_read" ON "brss_move_requests" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_move_requests_write" ON "brss_move_requests" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_order_articles_read" ON "brss_order_articles" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_order_articles_write" ON "brss_order_articles" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_order_items_read" ON "brss_order_items" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_order_items_write" ON "brss_order_items" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_orders_read" ON "brss_orders" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_orders_write" ON "brss_orders" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_outbox_read" ON "brss_outbox" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_outbox_write" ON "brss_outbox" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_payments_read" ON "brss_payments" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_payments_write" ON "brss_payments" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_products_read" ON "brss_products" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_products_write" ON "brss_products" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_settings_read" ON "brss_settings" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_settings_write" ON "brss_settings" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_storage_term_products_read" ON "brss_storage_term_products" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_storage_term_products_write" ON "brss_storage_term_products" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_trucks_read" ON "brss_trucks" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_trucks_write" ON "brss_trucks" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_zip_zones_read" ON "brss_zip_zones" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_zip_zones_write" ON "brss_zip_zones" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_zone_rates_read" ON "brss_zone_rates" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_zone_rates_write" ON "brss_zone_rates" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));