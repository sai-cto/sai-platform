CREATE TABLE "brm_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"kind" text DEFAULT 'question' NOT NULL,
	"name" text,
	"email" text NOT NULL,
	"phone" text,
	"body" text,
	"answered_at" timestamp with time zone,
	"answered_by" text,
	CONSTRAINT "brm_messages_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brm_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cbb_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"kind" text DEFAULT 'question' NOT NULL,
	"name" text,
	"email" text NOT NULL,
	"phone" text,
	"body" text,
	"answered_at" timestamp with time zone,
	"answered_by" text,
	CONSTRAINT "cbb_messages_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "cbb_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "brm_messages" ADD CONSTRAINT "brm_messages_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbb_messages" ADD CONSTRAINT "cbb_messages_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "brm_messages_scope_idx" ON "brm_messages" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "brm_messages_open_idx" ON "brm_messages" USING btree ("business_id","environment","kind","answered_at");--> statement-breakpoint
CREATE INDEX "cbb_messages_scope_idx" ON "cbb_messages" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "cbb_messages_open_idx" ON "cbb_messages" USING btree ("business_id","environment","kind","answered_at");--> statement-breakpoint
CREATE POLICY "brm_messages_read" ON "brm_messages" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brm_messages_write" ON "brm_messages" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "cbb_messages_read" ON "cbb_messages" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "cbb_messages_write" ON "cbb_messages" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));