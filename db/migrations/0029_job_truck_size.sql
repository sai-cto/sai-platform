ALTER TABLE "hhmc_jobs" ADD COLUMN "truck_size" text DEFAULT '16' NOT NULL;--> statement-breakpoint
-- TRUCK-1: a work request whose picked trucks include a 26' truck keeps that size; the rest are 16 ft.
UPDATE "hhmc_jobs" AS j
SET "truck_size" = '26'
WHERE cardinality(j."truck_ids") > 0
  AND EXISTS (
    SELECT 1 FROM "resources" r
    WHERE r."id" = ANY (j."truck_ids") AND r."name" ~ '26\s*(''|’|′|ft|foot|feet)'
  );
