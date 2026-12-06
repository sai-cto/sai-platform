CREATE TABLE "customer_short_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"kind" text NOT NULL,
	"number" text NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"purpose" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customer_short_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customer_short_links" ADD CONSTRAINT "customer_short_links_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "customer_short_links_code" ON "customer_short_links" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_short_links_subject" ON "customer_short_links" USING btree ("business_id","environment","purpose","subject_id");--> statement-breakpoint
CREATE POLICY "customer_short_links_read" ON "customer_short_links" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "customer_short_links_insert" ON "customer_short_links" AS PERMISSIVE FOR INSERT TO "sai_app" WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "customer_short_links_update" ON "customer_short_links" AS PERMISSIVE FOR UPDATE TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));