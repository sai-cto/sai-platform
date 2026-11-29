-- Custom migration (hand-written). Removes payment card details that came in from Movegistics
-- inside free-text notes (docs/DECISIONS.md PAY-10). Full card numbers and security codes are
-- never kept here: cards are entered only in Stripe's own card field.
--
-- It changes text inside EIGHT known rows (two imported jobs, their two import source rows and
-- the four activity-log entries written when they were imported). Nothing is deleted. On a
-- database that does not hold those rows (a laptop, the test database) it changes nothing.

-- 1. The redaction itself: "NNNN NNNN NNNN NNNN, M/YY [name], NNN" becomes
--    "[card number removed], [expiry removed] [name], [security code removed]".
--    Phone numbers and amounts are left alone (they are never four groups of four digits
--    followed by an expiry date and a 3 or 4 digit code).
CREATE OR REPLACE FUNCTION hhmc_redact_card_details(input text) RETURNS text AS $$
  SELECT regexp_replace(
    input,
    '(\d{4}[ -]){3}\d{4}(,? )\d{1,2}/\d{2,4}((?: [^,0-9]{0,40})?,? ?)\d{3,4}(?!\d)',
    '[card number removed]\2[expiry removed]\3[security code removed]',
    'g'
  );
$$ LANGUAGE sql IMMUTABLE;--> statement-breakpoint

-- 2. The two jobs' internal notes.
UPDATE hhmc_jobs
SET internal_notes = hhmc_redact_card_details(internal_notes)
WHERE id IN ('188a13a1-f826-4c63-a3c9-a5f63d144cc5', '82b6fc77-7ca2-4be5-a9f0-93a7a7afc3ef');--> statement-breakpoint

-- 3. The copy of the Movegistics row kept beside each job. The redaction only removes digits,
--    spaces, hyphens and a slash, so the JSON stays valid.
UPDATE hhmc_import_refs
SET source_data = hhmc_redact_card_details(source_data::text)::jsonb
WHERE id IN ('a3988979-7b84-4657-894e-43f983991d87', '8c21f9c3-485f-4068-a4c3-596cfdf99bcc');--> statement-breakpoint

-- 4. The activity log is append-only, even for the owner (migration 0001). The guard is lifted
--    for these four entries only, inside this migration's transaction, and put straight back.
--    If anything here fails, the whole migration is undone and the guard is as it was.
ALTER TABLE activity_log DISABLE TRIGGER activity_log_no_update_or_delete;--> statement-breakpoint
UPDATE activity_log
SET "after" = hhmc_redact_card_details("after"::text)::jsonb
WHERE id IN (
  'd0cfe130-76d4-48c9-aeaa-fd6e1e2b8fce',
  '025d8923-125d-442d-9f4b-c21bcf15309b',
  '8df25a84-d73b-47a7-8759-babd38acbdee',
  '8a89dacf-d8e9-484d-9cc5-991d2007655d'
);--> statement-breakpoint
ALTER TABLE activity_log ENABLE TRIGGER activity_log_no_update_or_delete;--> statement-breakpoint

-- 5. Say so in the log, on each job that was changed.
INSERT INTO activity_log (actor_name, actor_role, business_id, environment, action, entity_type, entity_id, summary)
SELECT 'System', 'system', business_id, environment, 'update', 'hhmc.job', id::text,
       'Card details removed from the notes imported from Movegistics'
FROM hhmc_jobs
WHERE id IN ('188a13a1-f826-4c63-a3c9-a5f63d144cc5', '82b6fc77-7ca2-4be5-a9f0-93a7a7afc3ef');
