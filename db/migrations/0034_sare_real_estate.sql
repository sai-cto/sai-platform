CREATE TABLE "sare_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"af_key" text,
	"applicant" text NOT NULL,
	"cosigner_for" text,
	"unit_id" uuid,
	"unit_wanted" text,
	"received_at" timestamp with time zone,
	"desired_move_in" date,
	"lease_start" date,
	"status" text DEFAULT 'new' NOT NULL,
	"source" text,
	"group_ref" text,
	CONSTRAINT "sare_applications_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_applications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_deposit_deductions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"lease_id" uuid NOT NULL,
	"description" text NOT NULL,
	"amount_cents" integer NOT NULL,
	CONSTRAINT "sare_deposit_deductions_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_deposit_deductions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_inspections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"af_key" text,
	"unit_id" uuid,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"day" date,
	"done_on" date,
	CONSTRAINT "sare_inspections_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_inspections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_lease_parties" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"af_key" text,
	"lease_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"role" text NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"rent_share_cents" integer,
	"cosigns_for_id" uuid,
	"af_status" text,
	CONSTRAINT "sare_lease_parties_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_lease_parties" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_leases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"af_key" text,
	"unit_id" uuid NOT NULL,
	"status" text NOT NULL,
	"lease_year" text,
	"start_date" date,
	"end_date" date,
	"move_in" date,
	"move_out" date,
	"rent_cents" integer DEFAULT 0 NOT NULL,
	"deposit_cents" integer DEFAULT 0 NOT NULL,
	"signing" text,
	"countersigned_on" date,
	"af_still_current" boolean DEFAULT false NOT NULL,
	"notes" text,
	CONSTRAINT "sare_leases_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_leases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"af_key" text,
	"lease_id" uuid,
	"unit_id" uuid,
	"person_id" uuid,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"account" text,
	"description" text,
	"amount_cents" integer NOT NULL,
	"paid_cents" integer,
	"payment_type" text,
	"reference" text,
	"party" text,
	CONSTRAINT "sare_ledger_entries_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_ledger_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_people" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"af_key" text,
	"first_name" text DEFAULT '' NOT NULL,
	"last_name" text DEFAULT '' NOT NULL,
	"email" text,
	"phone" text,
	CONSTRAINT "sare_people_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_people" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_properties" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"af_key" text,
	"name" text NOT NULL,
	"kind" text DEFAULT 'residential' NOT NULL,
	"address" text,
	CONSTRAINT "sare_properties_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_properties" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_showings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"af_key" text,
	"prospect" text NOT NULL,
	"unit_id" uuid,
	"unit_text" text,
	"at" timestamp with time zone,
	"status" text NOT NULL,
	"source" text,
	"assignee" text,
	CONSTRAINT "sare_showings_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_showings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_unit_turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"af_key" text,
	"unit_id" uuid NOT NULL,
	"move_out_date" date,
	"turn_end_date" date,
	"move_in_date" date,
	"target_days" integer,
	"total_days" integer,
	"billed_cents" integer,
	CONSTRAINT "sare_unit_turns_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_unit_turns" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"af_key" text,
	"property_id" uuid NOT NULL,
	"name" text NOT NULL,
	"unit_type" text,
	"bedrooms" integer,
	"bathrooms" numeric(3, 1),
	"sqft" integer,
	"market_rent_cents" integer,
	"default_deposit_cents" integer,
	"is_revenue" boolean DEFAULT true NOT NULL,
	"rent_ready" boolean,
	"notes" text,
	CONSTRAINT "sare_units_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_units" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_vendors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"af_key" text,
	"company" text NOT NULL,
	"contact_name" text,
	"trade" text,
	"phone" text,
	"email" text,
	"insurance_expires" date,
	"do_not_use" boolean DEFAULT false NOT NULL,
	CONSTRAINT "sare_vendors_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_vendors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_work_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"af_key" text,
	"number" text,
	"property_id" uuid,
	"unit_id" uuid,
	"type" text DEFAULT 'resident' NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"description" text NOT NULL,
	"vendor_id" uuid,
	"assignee" text,
	"requested_by" text,
	"requested_at" timestamp with time zone,
	"scheduled_on" date,
	"completed_on" date,
	"amount_cents" integer,
	"status_notes" text,
	CONSTRAINT "sare_work_orders_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_work_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sare_applications" ADD CONSTRAINT "sare_applications_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_applications" ADD CONSTRAINT "sare_applications_unit_fk" FOREIGN KEY ("business_id","environment","unit_id") REFERENCES "public"."sare_units"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_deposit_deductions" ADD CONSTRAINT "sare_deposit_deductions_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_deposit_deductions" ADD CONSTRAINT "sare_deposit_deductions_lease_fk" FOREIGN KEY ("business_id","environment","lease_id") REFERENCES "public"."sare_leases"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_inspections" ADD CONSTRAINT "sare_inspections_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_inspections" ADD CONSTRAINT "sare_inspections_unit_fk" FOREIGN KEY ("business_id","environment","unit_id") REFERENCES "public"."sare_units"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_lease_parties" ADD CONSTRAINT "sare_lease_parties_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_lease_parties" ADD CONSTRAINT "sare_lease_parties_lease_fk" FOREIGN KEY ("business_id","environment","lease_id") REFERENCES "public"."sare_leases"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_lease_parties" ADD CONSTRAINT "sare_lease_parties_person_fk" FOREIGN KEY ("business_id","environment","person_id") REFERENCES "public"."sare_people"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_lease_parties" ADD CONSTRAINT "sare_lease_parties_cosigns_fk" FOREIGN KEY ("business_id","environment","cosigns_for_id") REFERENCES "public"."sare_people"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_leases" ADD CONSTRAINT "sare_leases_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_leases" ADD CONSTRAINT "sare_leases_unit_fk" FOREIGN KEY ("business_id","environment","unit_id") REFERENCES "public"."sare_units"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_ledger_entries" ADD CONSTRAINT "sare_ledger_entries_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_ledger_entries" ADD CONSTRAINT "sare_ledger_entries_lease_fk" FOREIGN KEY ("business_id","environment","lease_id") REFERENCES "public"."sare_leases"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_ledger_entries" ADD CONSTRAINT "sare_ledger_entries_unit_fk" FOREIGN KEY ("business_id","environment","unit_id") REFERENCES "public"."sare_units"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_ledger_entries" ADD CONSTRAINT "sare_ledger_entries_person_fk" FOREIGN KEY ("business_id","environment","person_id") REFERENCES "public"."sare_people"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_people" ADD CONSTRAINT "sare_people_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_properties" ADD CONSTRAINT "sare_properties_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_showings" ADD CONSTRAINT "sare_showings_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_showings" ADD CONSTRAINT "sare_showings_unit_fk" FOREIGN KEY ("business_id","environment","unit_id") REFERENCES "public"."sare_units"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_unit_turns" ADD CONSTRAINT "sare_unit_turns_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_unit_turns" ADD CONSTRAINT "sare_unit_turns_unit_fk" FOREIGN KEY ("business_id","environment","unit_id") REFERENCES "public"."sare_units"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_units" ADD CONSTRAINT "sare_units_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_units" ADD CONSTRAINT "sare_units_property_fk" FOREIGN KEY ("business_id","environment","property_id") REFERENCES "public"."sare_properties"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_vendors" ADD CONSTRAINT "sare_vendors_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_work_orders" ADD CONSTRAINT "sare_work_orders_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_work_orders" ADD CONSTRAINT "sare_work_orders_property_fk" FOREIGN KEY ("business_id","environment","property_id") REFERENCES "public"."sare_properties"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_work_orders" ADD CONSTRAINT "sare_work_orders_unit_fk" FOREIGN KEY ("business_id","environment","unit_id") REFERENCES "public"."sare_units"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_work_orders" ADD CONSTRAINT "sare_work_orders_vendor_fk" FOREIGN KEY ("business_id","environment","vendor_id") REFERENCES "public"."sare_vendors"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sare_applications_scope_idx" ON "sare_applications" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_applications_af_key" ON "sare_applications" USING btree ("business_id","environment","af_key");--> statement-breakpoint
CREATE INDEX "sare_applications_status_idx" ON "sare_applications" USING btree ("business_id","environment","status");--> statement-breakpoint
CREATE INDEX "sare_deposit_deductions_scope_idx" ON "sare_deposit_deductions" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "sare_inspections_scope_idx" ON "sare_inspections" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_inspections_af_key" ON "sare_inspections" USING btree ("business_id","environment","af_key");--> statement-breakpoint
CREATE INDEX "sare_lease_parties_scope_idx" ON "sare_lease_parties" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_lease_parties_af_key" ON "sare_lease_parties" USING btree ("business_id","environment","af_key");--> statement-breakpoint
CREATE INDEX "sare_lease_parties_lease_idx" ON "sare_lease_parties" USING btree ("business_id","environment","lease_id");--> statement-breakpoint
CREATE INDEX "sare_lease_parties_person_idx" ON "sare_lease_parties" USING btree ("business_id","environment","person_id");--> statement-breakpoint
CREATE INDEX "sare_leases_scope_idx" ON "sare_leases" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_leases_af_key" ON "sare_leases" USING btree ("business_id","environment","af_key");--> statement-breakpoint
CREATE INDEX "sare_leases_unit_idx" ON "sare_leases" USING btree ("business_id","environment","unit_id");--> statement-breakpoint
CREATE INDEX "sare_leases_status_idx" ON "sare_leases" USING btree ("business_id","environment","status");--> statement-breakpoint
CREATE INDEX "sare_ledger_entries_scope_idx" ON "sare_ledger_entries" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_ledger_entries_af_key" ON "sare_ledger_entries" USING btree ("business_id","environment","af_key");--> statement-breakpoint
CREATE INDEX "sare_ledger_entries_lease_idx" ON "sare_ledger_entries" USING btree ("business_id","environment","lease_id","day");--> statement-breakpoint
CREATE INDEX "sare_ledger_entries_unit_idx" ON "sare_ledger_entries" USING btree ("business_id","environment","unit_id","day");--> statement-breakpoint
CREATE INDEX "sare_people_scope_idx" ON "sare_people" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_people_af_key" ON "sare_people" USING btree ("business_id","environment","af_key");--> statement-breakpoint
CREATE INDEX "sare_people_name_idx" ON "sare_people" USING btree ("business_id","environment","last_name");--> statement-breakpoint
CREATE INDEX "sare_properties_scope_idx" ON "sare_properties" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_properties_af_key" ON "sare_properties" USING btree ("business_id","environment","af_key");--> statement-breakpoint
CREATE INDEX "sare_showings_scope_idx" ON "sare_showings" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_showings_af_key" ON "sare_showings" USING btree ("business_id","environment","af_key");--> statement-breakpoint
CREATE INDEX "sare_unit_turns_scope_idx" ON "sare_unit_turns" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_unit_turns_af_key" ON "sare_unit_turns" USING btree ("business_id","environment","af_key");--> statement-breakpoint
CREATE INDEX "sare_units_scope_idx" ON "sare_units" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_units_af_key" ON "sare_units" USING btree ("business_id","environment","af_key");--> statement-breakpoint
CREATE INDEX "sare_units_property_idx" ON "sare_units" USING btree ("business_id","environment","property_id");--> statement-breakpoint
CREATE INDEX "sare_vendors_scope_idx" ON "sare_vendors" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_vendors_af_key" ON "sare_vendors" USING btree ("business_id","environment","af_key");--> statement-breakpoint
CREATE INDEX "sare_work_orders_scope_idx" ON "sare_work_orders" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_work_orders_af_key" ON "sare_work_orders" USING btree ("business_id","environment","af_key");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_work_orders_number" ON "sare_work_orders" USING btree ("business_id","environment","number");--> statement-breakpoint
CREATE INDEX "sare_work_orders_status_idx" ON "sare_work_orders" USING btree ("business_id","environment","status");--> statement-breakpoint
CREATE INDEX "sare_work_orders_unit_idx" ON "sare_work_orders" USING btree ("business_id","environment","unit_id");--> statement-breakpoint
CREATE POLICY "sare_applications_read" ON "sare_applications" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_applications_write" ON "sare_applications" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_deposit_deductions_read" ON "sare_deposit_deductions" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_deposit_deductions_write" ON "sare_deposit_deductions" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_inspections_read" ON "sare_inspections" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_inspections_write" ON "sare_inspections" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_lease_parties_read" ON "sare_lease_parties" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_lease_parties_write" ON "sare_lease_parties" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_leases_read" ON "sare_leases" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_leases_write" ON "sare_leases" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_ledger_entries_read" ON "sare_ledger_entries" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_ledger_entries_write" ON "sare_ledger_entries" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_people_read" ON "sare_people" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_people_write" ON "sare_people" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_properties_read" ON "sare_properties" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_properties_write" ON "sare_properties" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_showings_read" ON "sare_showings" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_showings_write" ON "sare_showings" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_unit_turns_read" ON "sare_unit_turns" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_unit_turns_write" ON "sare_unit_turns" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_units_read" ON "sare_units" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_units_write" ON "sare_units" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_vendors_read" ON "sare_vendors" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_vendors_write" ON "sare_vendors" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_work_orders_read" ON "sare_work_orders" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_work_orders_write" ON "sare_work_orders" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));