-- SIGN-1: the customer emails about the estimate link the Terms & Conditions ({{termsUrl}}, the
-- "Terms & Conditions link" setting), in Live and Test mode.
--
-- Templates: the estimate email, the signed-estimate copy, the four estimate reminders (drips) and
-- the booking confirmation. Other emails (leads, receipts, invoices, reviews) are not about the
-- contract and are left alone. A template that already has {{termsUrl}} is left alone; nothing is
-- deleted. Already-sent emails and signed estimates are never changed.
--
-- 1. Where the text says the Terms & Conditions "are attached too", the link follows that sentence.
UPDATE "hhmc_templates"
SET "body" = regexp_replace("body", 'Terms & Conditions are attached too\.[ \t]*', E'Terms & Conditions are attached too. Read them online: {{termsUrl}}\n\n'),
    "updated_at" = now()
WHERE "kind" = 'email'
  AND "archived_at" IS NULL
  AND "key" IN ('estimate_email', 'estimate_signed', 'drip_same_day', 'drip_day2', 'drip_day3', 'drip_day7', 'booked')
  AND "body" !~ '\{\{\s*termsUrl\s*\}\}'
  AND "body" ~ 'Terms & Conditions are attached too\.';
--> statement-breakpoint
-- 2. Otherwise a line goes right before the sign-off ("Best," and similar) ...
UPDATE "hhmc_templates"
SET "body" = regexp_replace("body", E'\n\n(Best|Thanks|Thank you|Sincerely|Cheers|Regards|Kind regards|Warm regards|Warmly),', E'\n\nOur Terms & Conditions: {{termsUrl}}\n\n\\1,'),
    "updated_at" = now()
WHERE "kind" = 'email'
  AND "archived_at" IS NULL
  AND "key" IN ('estimate_email', 'estimate_signed', 'drip_same_day', 'drip_day2', 'drip_day3', 'drip_day7', 'booked')
  AND "body" !~ '\{\{\s*termsUrl\s*\}\}'
  AND "body" ~ E'\n\n(Best|Thanks|Thank you|Sincerely|Cheers|Regards|Kind regards|Warm regards|Warmly),';
--> statement-breakpoint
-- 3. ... or, with no sign-off, at the end.
UPDATE "hhmc_templates"
SET "body" = rtrim("body", E' \n') || E'\n\nOur Terms & Conditions: {{termsUrl}}',
    "updated_at" = now()
WHERE "kind" = 'email'
  AND "archived_at" IS NULL
  AND "key" IN ('estimate_email', 'estimate_signed', 'drip_same_day', 'drip_day2', 'drip_day3', 'drip_day7', 'booked')
  AND "body" !~ '\{\{\s*termsUrl\s*\}\}';
