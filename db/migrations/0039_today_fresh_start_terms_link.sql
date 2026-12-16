-- Hired Hands before full-time use (CTO, Dec 16, 2026). Settings only; no record is changed.
--
-- 1. Live's Today page starts fresh: new leads and to-dos from before this date are not listed
--    there (they stay under Leads and Work Requests). A date someone already set is left alone.
UPDATE "business_modules"
SET "settings" = "settings" || '{"todayStartDate": "2026-12-16"}'::jsonb,
    "updated_at" = now()
WHERE "module_key" = 'hhmc'
  AND COALESCE("settings"->>'todayStartDate', '') = '';
--> statement-breakpoint
-- 2. The Terms & Conditions link, when the old default was saved with the settings: that page is a
--    404 on hiredhandsmoving.com. Any other address a manager chose is left alone.
UPDATE "business_modules"
SET "settings" = "settings" || '{"termsUrl": "https://hiredhandsmoving.com/pages/t-c"}'::jsonb,
    "updated_at" = now()
WHERE "module_key" = 'hhmc'
  AND "settings"->>'termsUrl' = 'https://hiredhandsmoving.com/moving-contract';
