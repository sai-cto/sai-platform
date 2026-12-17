CREATE TABLE "sare_announcements" (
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
	"body" text NOT NULL,
	"kind" text DEFAULT 'general' NOT NULL,
	"property_id" uuid,
	"published_at" timestamp with time zone NOT NULL,
	"show_until" date,
	CONSTRAINT "sare_announcements_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_announcements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_autopays" (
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
	"person_id" uuid NOT NULL,
	"lease_id" uuid NOT NULL,
	"method_id" uuid NOT NULL,
	"day_of_month" integer DEFAULT 1 NOT NULL,
	"max_cents" integer,
	"status" text DEFAULT 'active' NOT NULL,
	"paused_reason" text,
	"authorized_at" timestamp with time zone NOT NULL,
	CONSTRAINT "sare_autopays_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_autopays" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"person_id" uuid NOT NULL,
	"work_order_id" uuid,
	"subject" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"last_message_at" timestamp with time zone NOT NULL,
	"resident_read_at" timestamp with time zone,
	"staff_read_at" timestamp with time zone,
	CONSTRAINT "sare_conversations_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_conversations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_documents" (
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
	"kind" text NOT NULL,
	"file_id" uuid NOT NULL,
	"lease_id" uuid,
	"property_id" uuid,
	CONSTRAINT "sare_documents_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_emergency_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"person_id" uuid NOT NULL,
	"name" text NOT NULL,
	"relationship" text NOT NULL,
	"phone" text NOT NULL,
	"email" text,
	CONSTRAINT "sare_emergency_contacts_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_emergency_contacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"conversation_id" uuid NOT NULL,
	"author" text NOT NULL,
	"author_name" text NOT NULL,
	"body" text NOT NULL,
	CONSTRAINT "sare_messages_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_payment_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"payment_entry_id" uuid NOT NULL,
	"charge_entry_id" uuid NOT NULL,
	"amount_cents" integer NOT NULL,
	CONSTRAINT "sare_payment_allocations_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_payment_allocations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_payment_methods" (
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
	"kind" text NOT NULL,
	"provider" text NOT NULL,
	"method_ref" text NOT NULL,
	"label" text NOT NULL,
	"last4" text NOT NULL,
	"exp_month" integer,
	"exp_year" integer,
	"is_default" boolean DEFAULT false NOT NULL,
	"authorized_at" timestamp with time zone NOT NULL,
	CONSTRAINT "sare_payment_methods_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_payment_methods" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_portal_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"email" text NOT NULL,
	"password_hash" text,
	"disabled_at" timestamp with time zone,
	"last_sign_in_at" timestamp with time zone,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"email_rent" boolean DEFAULT true NOT NULL,
	"email_maintenance" boolean DEFAULT true NOT NULL,
	"email_messages" boolean DEFAULT true NOT NULL,
	"email_announcements" boolean DEFAULT true NOT NULL,
	"provider_customer_ref" text,
	CONSTRAINT "sare_portal_accounts_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_portal_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_portal_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"email" text NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "sare_portal_codes_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_portal_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_portal_sessions" (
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
	"device" text,
	CONSTRAINT "sare_portal_sessions_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_portal_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_provider_events" (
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
	CONSTRAINT "sare_provider_events_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_provider_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_renewal_offers" (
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
	"unit_id" uuid NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"rent_cents" integer NOT NULL,
	"respond_by" date NOT NULL,
	"note" text,
	"answer" text,
	"answered_at" timestamp with time zone,
	"answered_by_id" uuid,
	CONSTRAINT "sare_renewal_offers_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_renewal_offers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_rent_payments" (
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
	"lease_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"method_id" uuid NOT NULL,
	"method_kind" text NOT NULL,
	"method_label" text NOT NULL,
	"source" text DEFAULT 'one_time' NOT NULL,
	"amount_cents" integer NOT NULL,
	"fee_cents" integer DEFAULT 0 NOT NULL,
	"refunded_cents" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'created' NOT NULL,
	"failure_reason" text,
	"provider" text NOT NULL,
	"provider_ref" text,
	"idempotency_key" text NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "sare_rent_payments_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_rent_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sare_resident_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "environment" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"person_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"path" text DEFAULT '' NOT NULL,
	"read_at" timestamp with time zone,
	"dedupe_key" text,
	CONSTRAINT "sare_resident_notices_tenant_id" UNIQUE("business_id","environment","id")
);
--> statement-breakpoint
ALTER TABLE "sare_resident_notices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sare_work_orders" ADD COLUMN "resident_id" uuid;--> statement-breakpoint
ALTER TABLE "sare_work_orders" ADD COLUMN "lease_id" uuid;--> statement-breakpoint
ALTER TABLE "sare_work_orders" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "sare_work_orders" ADD COLUMN "entry_permission" text;--> statement-breakpoint
ALTER TABLE "sare_work_orders" ADD COLUMN "entry_notes" text;--> statement-breakpoint
ALTER TABLE "sare_work_orders" ADD COLUMN "shared_with_lease" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sare_announcements" ADD CONSTRAINT "sare_announcements_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_announcements" ADD CONSTRAINT "sare_announcements_property_fk" FOREIGN KEY ("business_id","environment","property_id") REFERENCES "public"."sare_properties"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_autopays" ADD CONSTRAINT "sare_autopays_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_autopays" ADD CONSTRAINT "sare_autopays_account_fk" FOREIGN KEY ("business_id","environment","account_id") REFERENCES "public"."sare_portal_accounts"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_autopays" ADD CONSTRAINT "sare_autopays_person_fk" FOREIGN KEY ("business_id","environment","person_id") REFERENCES "public"."sare_people"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_autopays" ADD CONSTRAINT "sare_autopays_lease_fk" FOREIGN KEY ("business_id","environment","lease_id") REFERENCES "public"."sare_leases"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_autopays" ADD CONSTRAINT "sare_autopays_method_fk" FOREIGN KEY ("business_id","environment","method_id") REFERENCES "public"."sare_payment_methods"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_conversations" ADD CONSTRAINT "sare_conversations_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_conversations" ADD CONSTRAINT "sare_conversations_person_fk" FOREIGN KEY ("business_id","environment","person_id") REFERENCES "public"."sare_people"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_conversations" ADD CONSTRAINT "sare_conversations_work_order_fk" FOREIGN KEY ("business_id","environment","work_order_id") REFERENCES "public"."sare_work_orders"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_documents" ADD CONSTRAINT "sare_documents_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_documents" ADD CONSTRAINT "sare_documents_file_fk" FOREIGN KEY ("business_id","environment","file_id") REFERENCES "public"."files"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_documents" ADD CONSTRAINT "sare_documents_lease_fk" FOREIGN KEY ("business_id","environment","lease_id") REFERENCES "public"."sare_leases"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_documents" ADD CONSTRAINT "sare_documents_property_fk" FOREIGN KEY ("business_id","environment","property_id") REFERENCES "public"."sare_properties"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_emergency_contacts" ADD CONSTRAINT "sare_emergency_contacts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_emergency_contacts" ADD CONSTRAINT "sare_emergency_contacts_person_fk" FOREIGN KEY ("business_id","environment","person_id") REFERENCES "public"."sare_people"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_messages" ADD CONSTRAINT "sare_messages_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_messages" ADD CONSTRAINT "sare_messages_conversation_fk" FOREIGN KEY ("business_id","environment","conversation_id") REFERENCES "public"."sare_conversations"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_payment_allocations" ADD CONSTRAINT "sare_payment_allocations_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_payment_allocations" ADD CONSTRAINT "sare_payment_allocations_payment_fk" FOREIGN KEY ("business_id","environment","payment_entry_id") REFERENCES "public"."sare_ledger_entries"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_payment_allocations" ADD CONSTRAINT "sare_payment_allocations_charge_fk" FOREIGN KEY ("business_id","environment","charge_entry_id") REFERENCES "public"."sare_ledger_entries"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_payment_methods" ADD CONSTRAINT "sare_payment_methods_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_payment_methods" ADD CONSTRAINT "sare_payment_methods_account_fk" FOREIGN KEY ("business_id","environment","account_id") REFERENCES "public"."sare_portal_accounts"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_portal_accounts" ADD CONSTRAINT "sare_portal_accounts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_portal_codes" ADD CONSTRAINT "sare_portal_codes_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_portal_sessions" ADD CONSTRAINT "sare_portal_sessions_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_portal_sessions" ADD CONSTRAINT "sare_portal_sessions_account_fk" FOREIGN KEY ("business_id","environment","account_id") REFERENCES "public"."sare_portal_accounts"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_provider_events" ADD CONSTRAINT "sare_provider_events_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_renewal_offers" ADD CONSTRAINT "sare_renewal_offers_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_renewal_offers" ADD CONSTRAINT "sare_renewal_offers_lease_fk" FOREIGN KEY ("business_id","environment","lease_id") REFERENCES "public"."sare_leases"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_renewal_offers" ADD CONSTRAINT "sare_renewal_offers_unit_fk" FOREIGN KEY ("business_id","environment","unit_id") REFERENCES "public"."sare_units"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_renewal_offers" ADD CONSTRAINT "sare_renewal_offers_person_fk" FOREIGN KEY ("business_id","environment","answered_by_id") REFERENCES "public"."sare_people"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_rent_payments" ADD CONSTRAINT "sare_rent_payments_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_rent_payments" ADD CONSTRAINT "sare_rent_payments_lease_fk" FOREIGN KEY ("business_id","environment","lease_id") REFERENCES "public"."sare_leases"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_rent_payments" ADD CONSTRAINT "sare_rent_payments_person_fk" FOREIGN KEY ("business_id","environment","person_id") REFERENCES "public"."sare_people"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_rent_payments" ADD CONSTRAINT "sare_rent_payments_account_fk" FOREIGN KEY ("business_id","environment","account_id") REFERENCES "public"."sare_portal_accounts"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_rent_payments" ADD CONSTRAINT "sare_rent_payments_method_fk" FOREIGN KEY ("business_id","environment","method_id") REFERENCES "public"."sare_payment_methods"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_resident_notices" ADD CONSTRAINT "sare_resident_notices_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_resident_notices" ADD CONSTRAINT "sare_resident_notices_person_fk" FOREIGN KEY ("business_id","environment","person_id") REFERENCES "public"."sare_people"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sare_announcements_scope_idx" ON "sare_announcements" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "sare_announcements_published_idx" ON "sare_announcements" USING btree ("business_id","environment","published_at");--> statement-breakpoint
CREATE INDEX "sare_autopays_scope_idx" ON "sare_autopays" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "sare_autopays_lease_idx" ON "sare_autopays" USING btree ("business_id","environment","lease_id");--> statement-breakpoint
CREATE INDEX "sare_conversations_scope_idx" ON "sare_conversations" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_conversations_work_order" ON "sare_conversations" USING btree ("business_id","environment","work_order_id","person_id");--> statement-breakpoint
CREATE INDEX "sare_conversations_person_idx" ON "sare_conversations" USING btree ("business_id","environment","person_id","last_message_at");--> statement-breakpoint
CREATE INDEX "sare_documents_scope_idx" ON "sare_documents" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "sare_documents_lease_idx" ON "sare_documents" USING btree ("business_id","environment","lease_id");--> statement-breakpoint
CREATE INDEX "sare_emergency_contacts_scope_idx" ON "sare_emergency_contacts" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "sare_emergency_contacts_person_idx" ON "sare_emergency_contacts" USING btree ("business_id","environment","person_id");--> statement-breakpoint
CREATE INDEX "sare_messages_scope_idx" ON "sare_messages" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "sare_messages_conversation_idx" ON "sare_messages" USING btree ("business_id","environment","conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "sare_payment_allocations_scope_idx" ON "sare_payment_allocations" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "sare_payment_allocations_payment_idx" ON "sare_payment_allocations" USING btree ("business_id","environment","payment_entry_id");--> statement-breakpoint
CREATE INDEX "sare_payment_allocations_charge_idx" ON "sare_payment_allocations" USING btree ("business_id","environment","charge_entry_id");--> statement-breakpoint
CREATE INDEX "sare_payment_methods_scope_idx" ON "sare_payment_methods" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_payment_methods_ref" ON "sare_payment_methods" USING btree ("business_id","environment","provider","method_ref");--> statement-breakpoint
CREATE INDEX "sare_portal_accounts_scope_idx" ON "sare_portal_accounts" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_portal_accounts_email" ON "sare_portal_accounts" USING btree ("business_id","environment","email");--> statement-breakpoint
CREATE INDEX "sare_portal_codes_scope_idx" ON "sare_portal_codes" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "sare_portal_codes_email_idx" ON "sare_portal_codes" USING btree ("business_id","environment","email","created_at");--> statement-breakpoint
CREATE INDEX "sare_portal_sessions_scope_idx" ON "sare_portal_sessions" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_portal_sessions_token" ON "sare_portal_sessions" USING btree ("business_id","environment","token_hash");--> statement-breakpoint
CREATE INDEX "sare_provider_events_scope_idx" ON "sare_provider_events" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_provider_events_event" ON "sare_provider_events" USING btree ("business_id","environment","event_id");--> statement-breakpoint
CREATE INDEX "sare_renewal_offers_scope_idx" ON "sare_renewal_offers" USING btree ("business_id","environment");--> statement-breakpoint
CREATE INDEX "sare_renewal_offers_lease_idx" ON "sare_renewal_offers" USING btree ("business_id","environment","lease_id");--> statement-breakpoint
CREATE INDEX "sare_rent_payments_scope_idx" ON "sare_rent_payments" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_rent_payments_key" ON "sare_rent_payments" USING btree ("business_id","environment","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_rent_payments_number" ON "sare_rent_payments" USING btree ("business_id","environment","number");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_rent_payments_provider_ref" ON "sare_rent_payments" USING btree ("business_id","environment","provider","provider_ref");--> statement-breakpoint
CREATE INDEX "sare_rent_payments_lease_idx" ON "sare_rent_payments" USING btree ("business_id","environment","lease_id","submitted_at");--> statement-breakpoint
CREATE INDEX "sare_rent_payments_status_idx" ON "sare_rent_payments" USING btree ("business_id","environment","status");--> statement-breakpoint
CREATE INDEX "sare_resident_notices_scope_idx" ON "sare_resident_notices" USING btree ("business_id","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "sare_resident_notices_dedupe" ON "sare_resident_notices" USING btree ("business_id","environment","person_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "sare_resident_notices_person_idx" ON "sare_resident_notices" USING btree ("business_id","environment","person_id","created_at");--> statement-breakpoint
ALTER TABLE "sare_work_orders" ADD CONSTRAINT "sare_work_orders_resident_fk" FOREIGN KEY ("business_id","environment","resident_id") REFERENCES "public"."sare_people"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sare_work_orders" ADD CONSTRAINT "sare_work_orders_lease_fk" FOREIGN KEY ("business_id","environment","lease_id") REFERENCES "public"."sare_leases"("business_id","environment","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sare_work_orders_resident_idx" ON "sare_work_orders" USING btree ("business_id","environment","resident_id");--> statement-breakpoint
CREATE POLICY "sare_announcements_read" ON "sare_announcements" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_announcements_write" ON "sare_announcements" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_autopays_read" ON "sare_autopays" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_autopays_write" ON "sare_autopays" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_conversations_read" ON "sare_conversations" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_conversations_write" ON "sare_conversations" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_documents_read" ON "sare_documents" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_documents_write" ON "sare_documents" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_emergency_contacts_read" ON "sare_emergency_contacts" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_emergency_contacts_write" ON "sare_emergency_contacts" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_messages_read" ON "sare_messages" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_messages_write" ON "sare_messages" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_payment_allocations_read" ON "sare_payment_allocations" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_payment_allocations_write" ON "sare_payment_allocations" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_payment_methods_read" ON "sare_payment_methods" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_payment_methods_write" ON "sare_payment_methods" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_portal_accounts_read" ON "sare_portal_accounts" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_portal_accounts_write" ON "sare_portal_accounts" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_portal_codes_read" ON "sare_portal_codes" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_portal_codes_write" ON "sare_portal_codes" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_portal_sessions_read" ON "sare_portal_sessions" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_portal_sessions_write" ON "sare_portal_sessions" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_provider_events_read" ON "sare_provider_events" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_provider_events_write" ON "sare_provider_events" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_renewal_offers_read" ON "sare_renewal_offers" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_renewal_offers_write" ON "sare_renewal_offers" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_rent_payments_read" ON "sare_rent_payments" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_rent_payments_write" ON "sare_rent_payments" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));--> statement-breakpoint
CREATE POLICY "sare_resident_notices_read" ON "sare_resident_notices" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "sare_resident_notices_write" ON "sare_resident_notices" AS PERMISSIVE FOR ALL TO "sai_app" USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true)) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment::text = current_setting('app.environment', true));