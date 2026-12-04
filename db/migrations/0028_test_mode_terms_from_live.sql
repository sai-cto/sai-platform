-- Test mode shows the real Terms & Conditions and Valuation text (managers, Dec 2026: "even if our
-- terms are poor, get them in there; legal will fix them soon").
--
-- Copies each Live terms template (the real Hired Hands moving contract and valuation text, entered
-- by the managers) into the Test-mode template with the same key, ONLY where the Test-mode one
-- still holds the shipped placeholder. Live is never changed; nothing is deleted; a Test-mode
-- template a manager already edited is left alone. Where Live has no real text (a fresh database),
-- nothing happens.
UPDATE "hhmc_templates" AS sb
SET "name" = lv."name",
    "body" = lv."body",
    "updated_at" = now()
FROM "hhmc_templates" AS lv
WHERE sb."environment" = 'sandbox'
  AND lv."environment" = 'live'
  AND sb."business_id" = lv."business_id"
  AND sb."key" = lv."key"
  AND sb."kind" = 'terms'
  AND lv."kind" = 'terms'
  AND sb."archived_at" IS NULL
  AND lv."archived_at" IS NULL
  AND sb."body" LIKE 'PLACEHOLDER%'
  AND lv."body" NOT LIKE 'PLACEHOLDER%'
  AND lv."body" NOT LIKE 'FAKE TEST WORDING%';
