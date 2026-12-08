ALTER TABLE "hhmc_signature_records" ADD COLUMN "signing_flow" text;--> statement-breakpoint
ALTER TABLE "hhmc_signature_records" ADD COLUMN "consent_checkbox" jsonb;--> statement-breakpoint
ALTER TABLE "hhmc_signature_records" ADD COLUMN "valuation" jsonb;--> statement-breakpoint
ALTER TABLE "hhmc_signature_records" ADD COLUMN "terms_url" text;