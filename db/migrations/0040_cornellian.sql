CREATE TABLE "corn_ads" (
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
	"ordinal" integer DEFAULT 1 NOT NULL,
	"order_id" uuid,
	"paid_on" date,
	"buyer_name" text,
	"buyer_email" text,
	"package_name" text,
	"canceled_in_shopify" boolean DEFAULT false NOT NULL,
	"advertiser" text,
	"stage" text DEFAULT 'paid' NOT NULL,
	"assignee" text,
	"due_on" date,
	"file_link" text,
	"placed_page" text,
	"contacted_on" date,
	CONSTRAINT "corn_ads_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "corn_ads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "corn_deadlines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"title" text NOT NULL,
	"due_on" date NOT NULL,
	"area" text DEFAULT 'general' NOT NULL,
	"assignee" text,
	"done_on" date,
	CONSTRAINT "corn_deadlines_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "corn_deadlines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "corn_dedications" (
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
	"ordinal" integer DEFAULT 1 NOT NULL,
	"order_id" uuid,
	"paid_on" date,
	"buyer_name" text,
	"buyer_email" text,
	"product" text,
	"size" text,
	"design_help" boolean,
	"with_hoodie" boolean DEFAULT false NOT NULL,
	"email_sent" boolean DEFAULT false NOT NULL,
	"email_sent_on" date,
	"reminder_sent" boolean DEFAULT false NOT NULL,
	"reminder_sent_on" date,
	"sheet_says_submitted" boolean DEFAULT false NOT NULL,
	"form_submitted" boolean DEFAULT false NOT NULL,
	"form_submitted_on" date,
	"canceled_in_shopify" boolean DEFAULT false NOT NULL,
	"stage" text DEFAULT 'paid' NOT NULL,
	"assignee" text,
	"due_on" date,
	"placed_page" text,
	"contacted_on" date,
	CONSTRAINT "corn_dedications_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "corn_dedications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "corn_form_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"response_key" text NOT NULL,
	"submitted_at" timestamp with time zone,
	"order_number_typed" text,
	"order_number" text,
	"email" text,
	"answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"dedication_id" uuid,
	"matched_by" text,
	CONSTRAINT "corn_form_responses_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "corn_form_responses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "corn_imports" (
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
	"synced_to" timestamp with time zone,
	CONSTRAINT "corn_imports_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "corn_imports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "corn_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"dedication_id" uuid,
	"ad_id" uuid,
	"page_id" uuid,
	"body" text NOT NULL,
	"author_name" text NOT NULL,
	CONSTRAINT "corn_notes_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "corn_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "corn_orders" (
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
	"placed_at" timestamp with time zone NOT NULL,
	"financial_status" text DEFAULT 'paid' NOT NULL,
	"canceled_at" timestamp with time zone,
	"total_cents" integer DEFAULT 0 NOT NULL,
	"refunded_cents" integer DEFAULT 0 NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "corn_orders_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "corn_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "corn_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"section_id" uuid NOT NULL,
	"title" text NOT NULL,
	"page_number" text,
	"position" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'not_started' NOT NULL,
	"assignee" text,
	"due_on" date,
	"photos_needed" integer DEFAULT 0 NOT NULL,
	"photos_received" integer DEFAULT 0 NOT NULL,
	"content_needed" text,
	CONSTRAINT "corn_pages_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "corn_pages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "corn_sections" (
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
	"position" integer DEFAULT 0 NOT NULL,
	"editor" text,
	"due_on" date,
	CONSTRAINT "corn_sections_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "corn_sections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "corn_ads" ADD CONSTRAINT "corn_ads_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corn_ads" ADD CONSTRAINT "corn_ads_order_fk" FOREIGN KEY ("business_id","environment","order_id") REFERENCES "public"."corn_orders"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corn_deadlines" ADD CONSTRAINT "corn_deadlines_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corn_dedications" ADD CONSTRAINT "corn_dedications_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corn_dedications" ADD CONSTRAINT "corn_dedications_order_fk" FOREIGN KEY ("business_id","environment","order_id") REFERENCES "public"."corn_orders"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corn_form_responses" ADD CONSTRAINT "corn_form_responses_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corn_form_responses" ADD CONSTRAINT "corn_form_responses_dedication_fk" FOREIGN KEY ("business_id","environment","dedication_id") REFERENCES "public"."corn_dedications"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corn_imports" ADD CONSTRAINT "corn_imports_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corn_notes" ADD CONSTRAINT "corn_notes_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corn_notes" ADD CONSTRAINT "corn_notes_dedication_fk" FOREIGN KEY ("business_id","environment","dedication_id") REFERENCES "public"."corn_dedications"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corn_notes" ADD CONSTRAINT "corn_notes_ad_fk" FOREIGN KEY ("business_id","environment","ad_id") REFERENCES "public"."corn_ads"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corn_notes" ADD CONSTRAINT "corn_notes_page_fk" FOREIGN KEY ("business_id","environment","page_id") REFERENCES "public"."corn_pages"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corn_orders" ADD CONSTRAINT "corn_orders_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corn_pages" ADD CONSTRAINT "corn_pages_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corn_pages" ADD CONSTRAINT "corn_pages_section_fk" FOREIGN KEY ("business_id","environment","section_id") REFERENCES "public"."corn_sections"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corn_sections" ADD CONSTRAINT "corn_sections_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "corn_ads_scope_idx" ON "corn_ads" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "corn_ads_source" ON "corn_ads" USING btree ("business_id","environment","order_number","ordinal");--> statement-breakpoint
CREATE INDEX "corn_ads_stage_idx" ON "corn_ads" USING btree ("business_id","environment","stage");--> statement-breakpoint
CREATE INDEX "corn_deadlines_scope_idx" ON "corn_deadlines" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "corn_deadlines_due_idx" ON "corn_deadlines" USING btree ("business_id","environment","due_on");--> statement-breakpoint
CREATE INDEX "corn_dedications_scope_idx" ON "corn_dedications" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "corn_dedications_source" ON "corn_dedications" USING btree ("business_id","environment","order_number","ordinal");--> statement-breakpoint
CREATE INDEX "corn_dedications_stage_idx" ON "corn_dedications" USING btree ("business_id","environment","stage");--> statement-breakpoint
CREATE INDEX "corn_form_responses_scope_idx" ON "corn_form_responses" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "corn_form_responses_key" ON "corn_form_responses" USING btree ("business_id","environment","response_key");--> statement-breakpoint
CREATE INDEX "corn_form_responses_dedication_idx" ON "corn_form_responses" USING btree ("business_id","environment","dedication_id");--> statement-breakpoint
CREATE INDEX "corn_imports_scope_idx" ON "corn_imports" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "corn_imports_kind_idx" ON "corn_imports" USING btree ("business_id","environment","kind","created_at");--> statement-breakpoint
CREATE INDEX "corn_notes_scope_idx" ON "corn_notes" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "corn_notes_dedication_idx" ON "corn_notes" USING btree ("business_id","environment","dedication_id");--> statement-breakpoint
CREATE INDEX "corn_notes_ad_idx" ON "corn_notes" USING btree ("business_id","environment","ad_id");--> statement-breakpoint
CREATE INDEX "corn_notes_page_idx" ON "corn_notes" USING btree ("business_id","environment","page_id");--> statement-breakpoint
CREATE INDEX "corn_orders_scope_idx" ON "corn_orders" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "corn_orders_number" ON "corn_orders" USING btree ("business_id","environment","order_number");--> statement-breakpoint
CREATE INDEX "corn_orders_placed_idx" ON "corn_orders" USING btree ("business_id","environment","placed_at");--> statement-breakpoint
CREATE INDEX "corn_pages_scope_idx" ON "corn_pages" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "corn_pages_section_idx" ON "corn_pages" USING btree ("business_id","environment","section_id");--> statement-breakpoint
CREATE INDEX "corn_sections_scope_idx" ON "corn_sections" USING btree ("business_id","environment");--> statement-breakpoint
CREATE POLICY "corn_ads_read" ON "corn_ads" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "corn_ads_write" ON "corn_ads" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "corn_deadlines_read" ON "corn_deadlines" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "corn_deadlines_write" ON "corn_deadlines" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "corn_dedications_read" ON "corn_dedications" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "corn_dedications_write" ON "corn_dedications" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "corn_form_responses_read" ON "corn_form_responses" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "corn_form_responses_write" ON "corn_form_responses" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "corn_imports_read" ON "corn_imports" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "corn_imports_write" ON "corn_imports" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "corn_notes_read" ON "corn_notes" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "corn_notes_write" ON "corn_notes" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "corn_orders_read" ON "corn_orders" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "corn_orders_write" ON "corn_orders" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "corn_pages_read" ON "corn_pages" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "corn_pages_write" ON "corn_pages" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "corn_sections_read" ON "corn_sections" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "corn_sections_write" ON "corn_sections" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));