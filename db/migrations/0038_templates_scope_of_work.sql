-- The estimate email shows the estimate's scope of work ({{scopeOfWork}}: "Scope of work:", the text
-- and a blank line, or nothing when the estimate has none), in Live and Test mode (Joe, Dec 2026).
--
-- Only the estimate email. A template that already has {{scopeOfWork}} is left alone; nothing is
-- deleted. Already-sent emails are never changed.
--
-- 1. At the start of the paragraph with the Terms & Conditions link (added by 0037) ...
UPDATE "hhmc_templates"
SET "body" = regexp_replace("body", E'\n\n([^\n]*\\{\\{\\s*termsUrl\\s*\\}\\})', E'\n\n{{scopeOfWork}}\\1'),
    "updated_at" = now()
WHERE "kind" = 'email'
  AND "archived_at" IS NULL
  AND "key" = 'estimate_email'
  AND "body" !~ '\{\{\s*scopeOfWork\s*\}\}'
  AND "body" ~ E'\n\n[^\n]*\\{\\{\\s*termsUrl\\s*\\}\\}';
--> statement-breakpoint
-- 2. ... otherwise right after the paragraph with the signing link.
UPDATE "hhmc_templates"
SET "body" = regexp_replace("body", E'(\\{\\{\\s*link\\s*\\}\\}[^\n]*\n\n)', E'\\1{{scopeOfWork}}'),
    "updated_at" = now()
WHERE "kind" = 'email'
  AND "archived_at" IS NULL
  AND "key" = 'estimate_email'
  AND "body" !~ '\{\{\s*scopeOfWork\s*\}\}'
  AND "body" ~ E'\\{\\{\\s*link\\s*\\}\\}[^\n]*\n\n';
