CREATE TABLE "brss_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"message_number" text NOT NULL,
	"customer_id" uuid,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"notes" text,
	CONSTRAINT "brss_messages_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_site_accounts" (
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
	"username" text NOT NULL,
	"password_hash" text,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_sign_in_at" timestamp with time zone,
	CONSTRAINT "brss_site_accounts_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_site_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_site_checkouts" (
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
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"charges" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reason" text,
	"finished_at" timestamp with time zone,
	CONSTRAINT "brss_site_checkouts_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_site_checkouts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_site_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"purpose" text NOT NULL,
	"email" text NOT NULL,
	"customer_id" uuid,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "brss_site_codes_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_site_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brss_site_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"account_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "brss_site_sessions_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "brss_site_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "brss_customer_profiles" ADD COLUMN "gender" text;--> statement-breakpoint
ALTER TABLE "brss_orders" ADD COLUMN "placed_online" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "brss_orders" ADD COLUMN "awaiting_payment" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "brss_payments" ADD COLUMN "line_ids" jsonb;--> statement-breakpoint
ALTER TABLE "brss_messages" ADD CONSTRAINT "brss_messages_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_messages" ADD CONSTRAINT "brss_messages_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_site_accounts" ADD CONSTRAINT "brss_site_accounts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_site_accounts" ADD CONSTRAINT "brss_site_accounts_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_site_checkouts" ADD CONSTRAINT "brss_site_checkouts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_site_checkouts" ADD CONSTRAINT "brss_site_checkouts_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_site_codes" ADD CONSTRAINT "brss_site_codes_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_site_codes" ADD CONSTRAINT "brss_site_codes_customer_fk" FOREIGN KEY ("business_id","environment","customer_id") REFERENCES "public"."customers"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_site_sessions" ADD CONSTRAINT "brss_site_sessions_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brss_site_sessions" ADD CONSTRAINT "brss_site_sessions_account_fk" FOREIGN KEY ("business_id","environment","account_id") REFERENCES "public"."brss_site_accounts"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "brss_messages_scope_idx" ON "brss_messages" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "brss_messages_status_idx" ON "brss_messages" USING btree ("business_id","environment","status","created_at");--> statement-breakpoint
CREATE INDEX "brss_site_accounts_scope_idx" ON "brss_site_accounts" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_site_accounts_username" ON "brss_site_accounts" USING btree ("business_id","environment","username");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_site_accounts_customer" ON "brss_site_accounts" USING btree ("business_id","environment","customer_id");--> statement-breakpoint
CREATE INDEX "brss_site_checkouts_scope_idx" ON "brss_site_checkouts" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_site_checkouts_key" ON "brss_site_checkouts" USING btree ("business_id","environment","key");--> statement-breakpoint
CREATE INDEX "brss_site_checkouts_open_idx" ON "brss_site_checkouts" USING btree ("business_id","environment","status","created_at");--> statement-breakpoint
CREATE INDEX "brss_site_codes_scope_idx" ON "brss_site_codes" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "brss_site_codes_email_idx" ON "brss_site_codes" USING btree ("business_id","environment","email","created_at");--> statement-breakpoint
CREATE INDEX "brss_site_codes_hash_idx" ON "brss_site_codes" USING btree ("business_id","environment","code_hash");--> statement-breakpoint
CREATE INDEX "brss_site_sessions_scope_idx" ON "brss_site_sessions" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "brss_site_sessions_token" ON "brss_site_sessions" USING btree ("business_id","environment","token_hash");--> statement-breakpoint
CREATE POLICY "brss_messages_read" ON "brss_messages" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_messages_write" ON "brss_messages" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_site_accounts_read" ON "brss_site_accounts" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_site_accounts_write" ON "brss_site_accounts" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_site_checkouts_read" ON "brss_site_checkouts" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_site_checkouts_write" ON "brss_site_checkouts" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_site_codes_read" ON "brss_site_codes" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_site_codes_write" ON "brss_site_codes" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "brss_site_sessions_read" ON "brss_site_sessions" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "brss_site_sessions_write" ON "brss_site_sessions" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));