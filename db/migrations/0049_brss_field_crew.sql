ALTER TABLE "brss_appointments" ADD COLUMN "crew_user_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
CREATE INDEX "brss_appointments_crew_idx" ON "brss_appointments" USING gin ("crew_user_ids");--> statement-breakpoint
-- The BRSS crew pages move from the staff app to the field portal (/field/brss), so it is on.
UPDATE "business_modules" SET "field_portal_enabled" = true WHERE "module_key" = 'brss';
