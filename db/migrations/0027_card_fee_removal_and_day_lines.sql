ALTER TABLE "hhmc_quote_lines" ADD COLUMN "job_day_id" uuid;--> statement-breakpoint
-- No card fee (Dec 2026, DECISIONS FEE-0). Unsigned estimates and unpaid invoices that still carry
-- the old 4% card fee are re-priced without it. Nothing is deleted: every value changed here is
-- first copied into hhmc_card_fee_removal_log (read-only for the app). Signed estimates, paid
-- invoices, payments, and invoices where money already received would exceed the new total are
-- left exactly as they were (they are listed for a person to decide on refunds).
CREATE TABLE IF NOT EXISTS "hhmc_card_fee_removal_log" (
	"id" bigserial PRIMARY KEY,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" text NOT NULL,
	"status" text NOT NULL,
	"old_convenience_fee_on" boolean NOT NULL,
	"old_convenience_fee_bp" integer NOT NULL,
	"old_convenience_fee_cents" integer NOT NULL,
	"old_total_cents" integer NOT NULL,
	"new_total_cents" integer NOT NULL,
	"repriced_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
ALTER TABLE "hhmc_card_fee_removal_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "hhmc_card_fee_removal_log_read" ON "hhmc_card_fee_removal_log" AS PERMISSIVE FOR SELECT TO "sai_app" USING (current_setting('app.scope', true) = 'platform' or (business_id = nullif(current_setting('app.business_id', true), '')::uuid and environment = current_setting('app.environment', true)));--> statement-breakpoint
CREATE POLICY "hhmc_card_fee_removal_log_no_writes" ON "hhmc_card_fee_removal_log" AS RESTRICTIVE FOR ALL TO "sai_app" USING (false) WITH CHECK (false);--> statement-breakpoint
GRANT SELECT ON "hhmc_card_fee_removal_log" TO "sai_app";--> statement-breakpoint
INSERT INTO "hhmc_card_fee_removal_log" ("record_type", "record_id", "business_id", "environment", "status", "old_convenience_fee_on", "old_convenience_fee_bp", "old_convenience_fee_cents", "old_total_cents", "new_total_cents")
SELECT 'estimate', "id", "business_id", "environment"::text, "status", coalesce(("snapshot"->>'convenienceFeeOn')::boolean, false), coalesce(("snapshot"->>'convenienceFeeBp')::integer, 0), "convenience_fee_cents", "total_cents", "subtotal_cents" + "service_tax_cents"
FROM "hhmc_estimates"
WHERE "status" IN ('draft', 'sent', 'viewed') AND "deposit_paid_cents" = 0
  AND ("convenience_fee_cents" <> 0 OR coalesce(("snapshot"->>'convenienceFeeOn')::boolean, false));--> statement-breakpoint
UPDATE "hhmc_estimates" SET
  "snapshot" = jsonb_set(jsonb_set("snapshot", '{convenienceFeeOn}', 'false'::jsonb), '{convenienceFeeBp}', '0'::jsonb),
  "convenience_fee_cents" = 0,
  "total_cents" = "subtotal_cents" + "service_tax_cents",
  "updated_at" = now()
WHERE "status" IN ('draft', 'sent', 'viewed') AND "deposit_paid_cents" = 0
  AND ("convenience_fee_cents" <> 0 OR coalesce(("snapshot"->>'convenienceFeeOn')::boolean, false));--> statement-breakpoint
INSERT INTO "hhmc_card_fee_removal_log" ("record_type", "record_id", "business_id", "environment", "status", "old_convenience_fee_on", "old_convenience_fee_bp", "old_convenience_fee_cents", "old_total_cents", "new_total_cents")
SELECT 'invoice', "id", "business_id", "environment"::text, "status", "convenience_fee_on", "convenience_fee_bp", "convenience_fee_cents", "total_cents", "subtotal_cents" + "service_tax_cents"
FROM "hhmc_invoices"
WHERE "status" IN ('draft', 'sent', 'partially_paid') AND ("convenience_fee_cents" <> 0 OR "convenience_fee_on")
  AND "deposit_received_cents" + "paid_cents" - "refunded_cents" <= "subtotal_cents" + "service_tax_cents";--> statement-breakpoint
UPDATE "hhmc_invoices" SET
  "convenience_fee_on" = false,
  "convenience_fee_bp" = 0,
  "convenience_fee_cents" = 0,
  "total_cents" = "subtotal_cents" + "service_tax_cents",
  "updated_at" = now()
WHERE "status" IN ('draft', 'sent', 'partially_paid') AND ("convenience_fee_cents" <> 0 OR "convenience_fee_on")
  AND "deposit_received_cents" + "paid_cents" - "refunded_cents" <= "subtotal_cents" + "service_tax_cents";--> statement-breakpoint
-- Quotes are the editable working copy: the old "card fee" switch is turned off on every open one.
UPDATE "hhmc_quotes" q SET "convenience_fee_on" = false, "updated_at" = now()
WHERE q."convenience_fee_on" AND NOT EXISTS (
  SELECT 1 FROM "hhmc_estimates" e WHERE e."job_id" = q."job_id" AND e."business_id" = q."business_id" AND e."environment" = q."environment" AND e."status" = 'signed'
);
