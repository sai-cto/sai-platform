CREATE TABLE "labs_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"client_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"hostname" text,
	"provider" text,
	"account_owner" text DEFAULT 'client' NOT NULL,
	"url" text,
	"vault_ref_id" uuid,
	"renews_on" date,
	"cost_cents" integer DEFAULT 0 NOT NULL,
	"cost_interval" text,
	"owner" text,
	"notes" text,
	CONSTRAINT "labs_assets_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "labs_assets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "labs_clients" (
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
	"kind" text DEFAULT 'business' NOT NULL,
	"status" text DEFAULT 'prospect' NOT NULL,
	"owner" text,
	"backup" text,
	"website" text,
	"started_on" date,
	"last_contact_on" date,
	"readme" text,
	CONSTRAINT "labs_clients_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "labs_clients" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "labs_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"client_id" uuid NOT NULL,
	"name" text NOT NULL,
	"role" text,
	"email" text,
	"phone" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"is_billing" boolean DEFAULT false NOT NULL,
	"ends_on" date,
	CONSTRAINT "labs_contacts_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "labs_contacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "labs_engagements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"client_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"started_on" date,
	"ends_on" date,
	"renews_on" date,
	"one_time_cents" integer DEFAULT 0 NOT NULL,
	"recurring_cents" integer DEFAULT 0 NOT NULL,
	"interval" text,
	"included_hours" integer,
	"hourly_rate_cents" integer,
	CONSTRAINT "labs_engagements_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "labs_engagements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "labs_incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"monitor_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"detail" text,
	CONSTRAINT "labs_incidents_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "labs_incidents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "labs_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"number" text NOT NULL,
	"client_id" uuid NOT NULL,
	"engagement_id" uuid,
	"period" text,
	"description" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"issued_on" date,
	"due_on" date,
	"paid_on" date,
	"paid_cents" integer DEFAULT 0 NOT NULL,
	"external_ref" text,
	CONSTRAINT "labs_invoices_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "labs_invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "labs_monitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"asset_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"target" text NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"state" text DEFAULT 'unknown' NOT NULL,
	"detail" text,
	"failures" integer DEFAULT 0 NOT NULL,
	"expires_on" date,
	"last_change_at" timestamp with time zone,
	"checked_on" date,
	CONSTRAINT "labs_monitors_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "labs_monitors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "labs_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"client_id" uuid NOT NULL,
	"kind" text DEFAULT 'note' NOT NULL,
	"body" text NOT NULL,
	"author_name" text NOT NULL,
	CONSTRAINT "labs_notes_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "labs_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "labs_sweeps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"ran_at" timestamp with time zone NOT NULL,
	"checked" integer DEFAULT 0 NOT NULL,
	"up" integer DEFAULT 0 NOT NULL,
	"warn" integer DEFAULT 0 NOT NULL,
	"down" integer DEFAULT 0 NOT NULL,
	"changed" integer DEFAULT 0 NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"results" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "labs_sweeps_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "labs_sweeps" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "labs_vault_refs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"client_id" uuid,
	"label" text NOT NULL,
	"dashlane_item" text NOT NULL,
	"dashlane_collection" text,
	"held_by" text DEFAULT 'sai' NOT NULL,
	"shared_with" text,
	"owner" text,
	"rotate_every_days" integer,
	"last_rotated_on" date,
	CONSTRAINT "labs_vault_refs_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "labs_vault_refs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "labs_assets" ADD CONSTRAINT "labs_assets_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_assets" ADD CONSTRAINT "labs_assets_client_fk" FOREIGN KEY ("business_id","environment","client_id") REFERENCES "public"."labs_clients"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_assets" ADD CONSTRAINT "labs_assets_vault_ref_fk" FOREIGN KEY ("business_id","environment","vault_ref_id") REFERENCES "public"."labs_vault_refs"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_clients" ADD CONSTRAINT "labs_clients_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_contacts" ADD CONSTRAINT "labs_contacts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_contacts" ADD CONSTRAINT "labs_contacts_client_fk" FOREIGN KEY ("business_id","environment","client_id") REFERENCES "public"."labs_clients"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_engagements" ADD CONSTRAINT "labs_engagements_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_engagements" ADD CONSTRAINT "labs_engagements_client_fk" FOREIGN KEY ("business_id","environment","client_id") REFERENCES "public"."labs_clients"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_incidents" ADD CONSTRAINT "labs_incidents_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_incidents" ADD CONSTRAINT "labs_incidents_monitor_fk" FOREIGN KEY ("business_id","environment","monitor_id") REFERENCES "public"."labs_monitors"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_incidents" ADD CONSTRAINT "labs_incidents_client_fk" FOREIGN KEY ("business_id","environment","client_id") REFERENCES "public"."labs_clients"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_invoices" ADD CONSTRAINT "labs_invoices_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_invoices" ADD CONSTRAINT "labs_invoices_client_fk" FOREIGN KEY ("business_id","environment","client_id") REFERENCES "public"."labs_clients"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_invoices" ADD CONSTRAINT "labs_invoices_engagement_fk" FOREIGN KEY ("business_id","environment","engagement_id") REFERENCES "public"."labs_engagements"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_monitors" ADD CONSTRAINT "labs_monitors_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_monitors" ADD CONSTRAINT "labs_monitors_asset_fk" FOREIGN KEY ("business_id","environment","asset_id") REFERENCES "public"."labs_assets"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_monitors" ADD CONSTRAINT "labs_monitors_client_fk" FOREIGN KEY ("business_id","environment","client_id") REFERENCES "public"."labs_clients"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_notes" ADD CONSTRAINT "labs_notes_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_notes" ADD CONSTRAINT "labs_notes_client_fk" FOREIGN KEY ("business_id","environment","client_id") REFERENCES "public"."labs_clients"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_sweeps" ADD CONSTRAINT "labs_sweeps_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_vault_refs" ADD CONSTRAINT "labs_vault_refs_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs_vault_refs" ADD CONSTRAINT "labs_vault_refs_client_fk" FOREIGN KEY ("business_id","environment","client_id") REFERENCES "public"."labs_clients"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "labs_assets_scope_idx" ON "labs_assets" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "labs_assets_client_idx" ON "labs_assets" USING btree ("business_id","environment","client_id");--> statement-breakpoint
CREATE INDEX "labs_assets_provider_idx" ON "labs_assets" USING btree ("business_id","environment","provider");--> statement-breakpoint
CREATE INDEX "labs_clients_scope_idx" ON "labs_clients" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "labs_clients_status_idx" ON "labs_clients" USING btree ("business_id","environment","status");--> statement-breakpoint
CREATE INDEX "labs_contacts_scope_idx" ON "labs_contacts" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "labs_contacts_client_idx" ON "labs_contacts" USING btree ("business_id","environment","client_id");--> statement-breakpoint
CREATE INDEX "labs_engagements_scope_idx" ON "labs_engagements" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "labs_engagements_client_idx" ON "labs_engagements" USING btree ("business_id","environment","client_id");--> statement-breakpoint
CREATE INDEX "labs_incidents_scope_idx" ON "labs_incidents" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "labs_incidents_monitor_idx" ON "labs_incidents" USING btree ("business_id","environment","monitor_id","started_at");--> statement-breakpoint
CREATE INDEX "labs_invoices_scope_idx" ON "labs_invoices" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "labs_invoices_number" ON "labs_invoices" USING btree ("business_id","environment","number");--> statement-breakpoint
CREATE UNIQUE INDEX "labs_invoices_period" ON "labs_invoices" USING btree ("business_id","environment","engagement_id","period") WHERE archived_at is null;--> statement-breakpoint
CREATE INDEX "labs_invoices_client_idx" ON "labs_invoices" USING btree ("business_id","environment","client_id");--> statement-breakpoint
CREATE INDEX "labs_monitors_scope_idx" ON "labs_monitors" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "labs_monitors_asset_idx" ON "labs_monitors" USING btree ("business_id","environment","asset_id");--> statement-breakpoint
CREATE INDEX "labs_monitors_state_idx" ON "labs_monitors" USING btree ("business_id","environment","state");--> statement-breakpoint
CREATE INDEX "labs_notes_scope_idx" ON "labs_notes" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "labs_notes_client_idx" ON "labs_notes" USING btree ("business_id","environment","client_id");--> statement-breakpoint
CREATE INDEX "labs_sweeps_scope_idx" ON "labs_sweeps" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "labs_sweeps_ran_idx" ON "labs_sweeps" USING btree ("business_id","environment","ran_at");--> statement-breakpoint
CREATE INDEX "labs_vault_refs_scope_idx" ON "labs_vault_refs" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "labs_vault_refs_client_idx" ON "labs_vault_refs" USING btree ("business_id","environment","client_id");--> statement-breakpoint
CREATE POLICY "labs_assets_read" ON "labs_assets" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "labs_assets_write" ON "labs_assets" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "labs_clients_read" ON "labs_clients" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "labs_clients_write" ON "labs_clients" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "labs_contacts_read" ON "labs_contacts" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "labs_contacts_write" ON "labs_contacts" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "labs_engagements_read" ON "labs_engagements" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "labs_engagements_write" ON "labs_engagements" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "labs_incidents_read" ON "labs_incidents" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "labs_incidents_write" ON "labs_incidents" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "labs_invoices_read" ON "labs_invoices" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "labs_invoices_write" ON "labs_invoices" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "labs_monitors_read" ON "labs_monitors" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "labs_monitors_write" ON "labs_monitors" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "labs_notes_read" ON "labs_notes" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "labs_notes_write" ON "labs_notes" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "labs_sweeps_read" ON "labs_sweeps" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "labs_sweeps_write" ON "labs_sweeps" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "labs_vault_refs_read" ON "labs_vault_refs" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "labs_vault_refs_write" ON "labs_vault_refs" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));