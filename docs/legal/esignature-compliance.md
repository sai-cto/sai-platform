# E-signature compliance: HHMC estimates signed online

For: Hired Hands Moving Company (HHMC) managers, and the lawyer reviewing the flow.
Date: 2026-12-01, updated 2026-12-08 for the one-signature flow on NY moves (SIGN-1). Covers the
code as of this date.

> **Not legal advice.** This document was written by the engineering team from public sources.
> It has **not** been reviewed by a lawyer. Where we say "we believe" or "designed to", we mean
> exactly that. Nothing here says the flow complies with any law. The items marked
> "Lawyer to confirm" need a lawyer's answer before we rely on them.

## 1. Summary in plain English

**What the customer does.** We email the customer a private link to one page in SAI Console.
Since SIGN-1 (Dec 2026) there are two ways to sign, chosen by the service type frozen in the estimate.
HHMC's manager asked for one signature that covers all the terms, because many customers are elderly.

*Moves within New York (Local and Intrastate): one signature.*

1. Read the estimate (move details, line items, prices, deposit) and the Terms & Conditions.
2. Read the Consumer information links. There is nothing to initial. The "About signing
   electronically" disclosure is still there to open. Since Dec 2026 (Joe's feedback) the valuation
   (Basic Coverage) is no longer repeated in the signing box: its wording is unchanged in the estimate
   paperwork (the estimate PDF and printed estimate, and the signed copy) and in the moving contract,
   and the signature record still stores it ("Valuation agreed to").
3. Tick **one** box: "I have read and agree to the Terms & Conditions and agree to sign
   electronically." The words "Terms & Conditions" link to HHMC's Terms & Conditions page and open in a new
   tab. The link is a setting (Settings › "Terms & Conditions link", default
   `https://hiredhandsmoving.com/pages/t-c` since Dec 16, 2026; from Dec 8 to then the default was
   `/moving-contract`, which is a 404 on that domain).
4. Read the statement that typing their name is their signature, type their full name, and press
   **Sign**.
5. Pay the 20% deposit in a second step (unchanged).

*Interstate moves: unchanged.* Tick the consent box, initial the three sections (Valuation, Terms &
Conditions, Consumer information), type the full name, press Sign, then pay the deposit.

There is no card fee any more (FEE-0); section 6 is kept as background.

**What we store.** One permanent "signature record" per estimate: the consent wording and
its version, each section shown with a fingerprint (SHA-256 hash) of its text (and the initials,
on an interstate move), and, since SIGN-1, which way it was signed, the tick box's exact words and
that it was ticked, the valuation text agreed to, and the Terms & Conditions link in effect. Also
the typed name, the signing statement, time, IP address, browser, estimate number and
version, T&C version and PDF fingerprint, a fingerprint of the whole signed estimate, and a
fingerprint of the record itself linked to the previous record. We also store a signed copy
(an HTML page) with this record printed at the end.

### 1.1 Why each remaining step exists (SIGN-1)

| Step | NY moves | Interstate | Why it is there |
|---|---|---|---|
| E-sign disclosure ("About signing electronically") | Shown | Shown | E-SIGN §7001(c): the consumer gets the disclosures before consenting (R3, R4). |
| One tick box: agree to T&C and to sign electronically | Yes | — | E-SIGN §7001(c) consent, and ESRA §302 intent to be bound by the T&C. One box replaces the separate consent box and the T&C initials. |
| Consent box (sign electronically) | — | Yes | Unchanged. Proof of consent is part of the record (49 CFR §390.32(d), R6). |
| Valuation | In the estimate paperwork only (PDF, signed copy), not in the signing box; no initials | Shown in the signing step (step 1, not the payment step), initialed | NY: Transportation Law §199 / 17 NYCRR 829.2 need the released value to be declared or agreed to *in writing*; we believe the signature on the estimate whose paperwork contains the valuation text meets this, but since Dec 2026 the customer is not shown it on the signing page itself. **Lawyer to confirm** (see 7.3). Interstate: 49 U.S.C. §14706(f) needs initials *and* signature for a released-value waiver, so the initials stay. |
| T&C initials | — | Yes | Interstate unchanged. NY: covered by the tick box. |
| Consumer information links | Shown, no initials | Initialed | NY: 814.1(e) delivery is by the link on the page; the initialed receipt was removed at the manager's request. **Lawyer to confirm** (see 7.5). Interstate: §375.213(f) needs a signed receipt when booklets are sent by link, so the initials stay. |
| Typed full name under the intent statement | Yes | Yes | ESRA §302 / E-SIGN §7006: a symbol adopted with intent to sign (R1). |

New on-page words (for review): the tick box label above (written by HHMC's manager), "Tick the
box, type your full name, then press SIGN.", "Still needed: tick the box.", the Settings label
"Terms & Conditions link", "Read them online:" in the estimate email, "Our Terms & Conditions:"
in the signed-copy, reminder and booking emails (migration 0037 adds the link to those templates), "Full Terms & Conditions:"
in the estimate PDF, and the signature-record rows "How it was signed", "Valuation agreed to",
"Tick box", "Terms & Conditions link" and "Shown: <section>". Dec 2026 (Joe's feedback): "Scope of
work (optional)" with its help text and "Save scope of work" on the work request, and "Scope of
work:" in the estimate email (migration 0038 adds `{{scopeOfWork}}` to that template). None of these
is legal text.

**Where the copy is.** The customer clicks "Download your signed copy" on the same link.
The copy is not emailed unless "automatic customer emails" is turned on (it is off by default).

## 2. The laws we looked at

Sources are listed in section 9. Research notes paraphrase official text; some official copies
could not be reached (noted below).

### 2.1 NY Electronic Signatures and Records Act (ESRA), State Technology Law art. 3, §§301-309

- §302: an electronic signature is a sound, symbol or process attached to or logically
  associated with an electronic record, adopted "with the intent to sign the record".
- §304: an e-signature has the same validity as a handwritten one, unless another law says
  otherwise.
- §306: e-records and e-signatures may be admitted as evidence.
- §307: exceptions (wills, trusts, certain documents of title). We believe none covers a
  moving estimate. A straight (non-negotiable) bill of lading is probably not excluded; to confirm.
- §309: use is voluntary. Nobody can be forced to sign electronically, so a paper path is needed.
- ESRA sets no technical standard for private businesses. Validity turns on the §302 definition.

### 2.2 9 NYCRR Part 540 (ESRA regulation, NY ITS)

- The research used ITS's posted copy, which ITS labels unofficial. The official NYCRR site
  could not be fetched.
- Most duties (risk assessment, certification authorities, record procedures) are written for
  government entities. We believe the part that reaches private parties is 540.4(b): the
  signature must stay linked to the record "during transmission and storage".
- We treat 540.5 (integrity, security, stable format) as good practice, not a legal duty.

### 2.3 Federal E-SIGN Act, 15 U.S.C. §7001 et seq.

- §7001(a): a signature or contract cannot be denied effect only because it is electronic.
- §7001(c) applies when another law requires information to be given to a consumer in writing.
  NY 17 NYCRR 814.3 (copy of the estimate/order for service) is such a law. Before the consumer
  consents, they must get a clear and conspicuous statement of:
  - the right to paper, the right to withdraw consent, and any fees or consequences of withdrawing;
  - whether consent covers one transaction or a category of records;
  - how to withdraw and how to update contact details;
  - how to get a paper copy, and any fee;
  - the hardware and software needed to access and keep the records.
  The consumer must consent in a way that "reasonably demonstrates" they can access the records.
  If the requirements change materially, we must re-notify and get consent again.
- §7001(d): where a law requires records to be kept, the electronic record must stay accurate
  and accessible to everyone entitled to it, for the required period.
- §7001(e): the record must be capable of being kept and accurately reproduced by the customer.
- §7002: NY has not enacted UETA, so the research suggests treating E-SIGN's consent rules as
  applying to all HHMC moves, including purely intrastate ones. To be confirmed.

### 2.4 NY DOT household-goods rules (17 NYCRR Part 814; Transportation Law §196)

The research used NYSDOT's posted PDF of Part 814 (file dated 2016). The official text needs
to be confirmed. Points that touch this flow:

- 814.1(e): every prospective shipper gets NYSDOT's "Summary of Information for Shippers of
  Household Goods". With no face-to-face meeting and pickup more than 24 hours away, it may be
  delivered "in person or electronically". A note that it was given goes on the bill of lading.
- 814.2(d): no discounts and no rates based on prepayment.
- 814.2(e): at booking, full disclosure of rates, charges, payment method and the carrier's
  liability limits.
- 814.3(a): the non-binding estimate and order for service must be in writing, signed by the
  shipper **and the carrier**, with a dated copy to the shipper. The carrier keeps a copy.
- 814.3(e): the order for service has minimum contents (names, addresses, dates, services,
  charges, payment method, how the shipper wants notices).
- Transportation Law §196(10): non-sample estimate forms need a bold statement that the tariff
  in effect at the time of the shipment governs final charges.
- Valuation: Part 814 (as posted) has no prescribed valuation form. Valuation terms come from
  the carrier's tariff and the bill of lading.
- Nothing found in Part 814 requires wet ink. It mentions electronic delivery and notice.

### 2.5 FMCSA, 49 CFR Part 375 (interstate moves only)

- Part 375 applies only to interstate moves for individual shippers (§375.101). **HHMC's moves
  within New York State are not covered by Part 375.** They are covered by NY DOT rules.
- If HHMC does interstate moves, these apply:
  - §390.32(d): electronic records must include proof of E-SIGN §7001(c) consent.
  - §375.213(a), (f): give "Ready to Move?" and "Your Rights and Responsibilities When You Move"
    with the estimate, as a copy or a hyperlink. If by hyperlink, get a signed, dated receipt,
    and keep it 1 year.
  - §375.401: the estimate must be signed by both the mover and the shipper; dated copy given.
  - §375.505(h): the bill of lading must be signed at least 3 days before loading, with a 3-day
    right to rescind. Our flow does not produce a bill of lading.
  - Valuation (49 U.S.C. §14706(f), §375.201, STB RR 999): Full Value Protection is the default;
    a waiver needs the customer's initials and signature, using the STB wording.
  - Part 379: estimates, orders for service and bills of lading kept at least 1 year.

## 3. What we built (code map)

| Piece | Where |
|---|---|
| Consent wording and version `esign-consent-v1-2026-12` | `src/modules/hhmc/services/esign.ts`: `ESIGN_CONSENT_TEXT`, `ESIGN_CONSENT_VERSION` |
| Signing statement above the name box | `esign.ts`: `SIGNATURE_INTENT` |
| Which flow a move gets (NY one signature, interstate initials) | `esign.ts`: `signingFlowFor` (from `snapshot.serviceType`) |
| Tick box words | `esign.ts`: `SINGLE_CONSENT_LABEL` (NY), `INITIALS_CONSENT_LABEL` (interstate) |
| Clauses shown or initialed (valuation, terms, booklets) | `esign.ts`: `clausesFor`, `BOOKLETS` |
| Checks on consent, initials and name | `esign.ts`: `validateEsign` |
| Terms & Conditions link (one setting) | `src/modules/hhmc/settings.ts`: `termsUrl`, `termsUrlOf`, `DEFAULT_TERMS_URL` |
| New record columns (flow, tick box, valuation, T&C link) | `db/migrations/0036_signature_record_sign1.sql` (adds columns only) |
| Fingerprint of the signed estimate | `esign.ts`: `documentSha256` |
| Signature record, chain, signed copy | `esign.ts`: `recordSignature`, `certificateHtml`, `verifyRecord` |
| Signing on the link | `src/modules/hhmc/services/estimates.ts`: `signEstimateByLink` |
| Signed copy download | `estimates.ts`: `signedCopyByLink`; `esign.ts`: `signedCopy` |
| Page UI (consent box, initials, name, card, one button) | `src/modules/hhmc/pages/sign-and-pay.tsx`: `SignAndPay` |
| One-page link and copy link | `src/modules/hhmc/pages/customer-page.tsx`: `EstimateReview`, `SignedCopyLink` |
| Append-only table and trigger | `db/migrations/0023_authorizenet_esign.sql` |
| 4% credit card fee setting | `src/modules/hhmc/settings.ts`: `convenienceFeePercent` (default 4), `cardFeeOnByDefault` (true) |

## 4. Requirements table

R-numbers follow the research notes. Status is our own view, not a legal opinion.
"Lawyer to confirm" means the answer depends on a legal question, or the item is outside this
flow and we need to know whether it applies.

| ID | Requirement | Source | How we meet it | Status |
|---|---|---|---|---|
| R1 | Signature is logically linked to the record and adopted with intent to sign | [STT §302](https://www.nysenate.gov/legislation/laws/STT/302), [§304](https://www.nysenate.gov/legislation/laws/STT/304), [§7006](https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap96-subchapI-sec7006.htm) | `SIGNATURE_INTENT` shown above the name box; deliberate typed name and button press; record holds `documentSha256` of the exact estimate version (`recordSignature`). NY moves also record the tick box words, the valuation text and the T&C link (SIGN-1). | Met |
| R2 | E-signing is voluntary; a paper path exists | [STT §309](https://www.nysenate.gov/legislation/laws/STT/309) | `ESIGN_CONSENT_TEXT` says paper is available free by email or phone and the price does not change. No paper button in the app; staff handle it by hand. | Partly met |
| R3 | Consent after clear disclosures (paper right, withdrawal, scope, how to withdraw and update contacts, paper fee) | [15 U.S.C. §7001](https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap96-subchapI-sec7001.htm) (c)(1)(A)-(B) | All topics are in `ESIGN_CONSENT_TEXT`; text, version and time saved in the record. The text sits in a collapsed "About signing electronically" panel, which may not be "conspicuous" enough. | Partly met |
| R4 | Hardware/software statement and demonstrated ability to access | §7001(c)(1)(C) | Consent text states the needs (browser, email; copy is HTML). Ticking the box confirms the customer can read this page, which is the same format as the copy. No separate test-file step. | Lawyer to confirm |
| R5 | Re-consent on material tech change; withdrawal is prospective | §7001(c)(1)(D), (c)(4) | Consent version stored per record. Withdrawal is by email to staff; no in-app withdrawal or re-consent flow. | Partly met |
| R6 | Proof of consent is part of the e-record (interstate) | [49 CFR §390.32](https://www.ecfr.gov/current/title-49/subtitle-B/chapter-III/subchapter-B/part-390/subpart-A/section-390.32)(d) | Consent text, version and time are inside the signature record and printed on the signed copy (`certificateHtml`). | Met |
| R7 | Records accurate, retainable and reproducible by the customer for the required period | §7001(d)-(e); [49 CFR Part 379](https://www.ecfr.gov/current/title-49/subtitle-B/chapter-III/subchapter-B/part-379) | Signed HTML copy downloadable from the link (`signedCopyByLink`) and printable. **Gaps:** the link stops working after the estimate expiry or 90 days after signing, whichever is later (`estimateLink` in `services/common.ts`), yet the consent text says "at any time"; the copy is emailed only if automatic emails are on; HTML, not PDF. | Partly met |
| R8 | Integrity and tamper protection | [49 CFR Part 379](https://www.ecfr.gov/current/title-49/subtitle-B/chapter-III/subchapter-B/part-379) (§379.5); 9 NYCRR 540.4(b) | Append-only table and trigger (migration 0023); record hash chained to the previous record; `verifyRecord` recomputes it. `verifyRecord` is not run on a schedule, so there is no automatic alert. | Partly met |
| R9 | Interstate estimate signed by shipper **and** mover; dated copy; binding or non-binding stated | [49 CFR Part 375](https://www.ecfr.gov/current/title-49/subtitle-B/chapter-III/subchapter-B/part-375) §375.401-.405 | Customer signs and the copy is dated. **No carrier countersignature step is built.** | Partly met |
| R10 | FMCSA booklets with the estimate; signed, dated receipt if by hyperlink; keep 1 year | §375.213(a), (e), (f) | `BOOKLETS` links shown in the "Consumer information" clause; customer initials it with a timestamp; text fingerprint stored. The "Rights and Responsibilities" link points to the FMCSA hub page, not the handbook PDF. | Partly met |
| R11 | Pre-bill-of-lading disclosures (tariff, arbitration, complaints) | §375.213(b) | Not in this flow. Applies only to interstate moves. | Lawyer to confirm |
| R12 | Interstate bill of lading signed 3 days before loading, 3-day rescission | §375.505(h) | Not in this flow. Applies only to interstate moves. | Lawyer to confirm |
| R13 | STB "WARNING" notice on interstate estimates (12-point equivalent) | [STB RR 999 Amdt 5](https://prod.stb.gov/wp-content/uploads/files/docs/householdGoodsMoving/41845.pdf) | Depends on the valuation text HHMC puts in the estimate (`snapshot.valuation`). Not checked by code. | Lawyer to confirm |
| R14 | Valuation choice: full value (declared value + signature) or waiver (initials + signature); no pre-selected waiver | [49 U.S.C. §14706](https://www.govinfo.gov/content/pkg/USCODE-2023-title49/html/USCODE-2023-title49-subtitleIV-partB-chap147-sec14706.htm)(f); §375.201 | Interstate: customer initials the valuation text (`clausesFor`, key `valuation`) and signs. NY: the valuation text is shown and covered by the one signature; the text and its fingerprint are stored (`valuation` column). There is still no option choice and no declared-value field: only Basic Coverage wording exists, and it is still placeholder text. | Partly met |
| R15 | Changes need a new signed estimate linked to the original | §375.403, §375.405 | Estimate content fields are immutable (`immutableFields` in `entities.ts`); each version has its own number, version and fingerprint, and one signature record per estimate. Day-of change orders are not part of this flow. | Partly met |
| R16 | Physical-survey waiver signed before loading (interstate) | §375.401(a) | Not in this flow. | Lawyer to confirm |
| R17 | Keep estimate and order for service at least 1 year (federal); NY period unknown | Part 379 App. A; 17 NYCRR 814.3(a) | Live records cannot be deleted (trigger). No deletion schedule exists, so records are kept indefinitely. See section 5. | Partly met |
| R18 | NY: give NYSDOT "Summary of Information" (electronically allowed in some cases); note on bill of lading | [17 NYCRR 814.1(e)](https://www.dot.ny.gov/divisions/operating/osss/repository/17%20NYCRR%20Part%20814.pdf) | Booklet link in the "Consumer information" section, shown with a timestamp and text fingerprint. Since SIGN-1, NY moves no longer initial it. No notation on the bill of lading (not built). | Lawyer to confirm |
| R19 | NY: full disclosure of rates, charges, payment method and liability limits at booking | 814.2(e) | Estimate shows lines, rates, totals and deposit; T&C text shown in full; valuation text in full in the estimate PDF and signed copy (since Dec 2026 not repeated on the NY signing page). Whether every listed charge type is covered depends on HHMC's templates. | Lawyer to confirm |
| R20 | NY: estimate/order for service signed by shipper **and carrier**; dated copy; required contents | 814.3(a), (e) | Customer signature and dated copy are built. **No carrier countersignature.** No check that all 814.3(e) fields are filled before sending. | Partly met |
| R21 | NY: bold "tariff in effect ... shall govern the final charges" on non-sample estimates | [TRA §196](https://www.nysenate.gov/legislation/laws/TRA/196)(10) | Not found in the estimate template. Could be added to HHMC's T&C or estimate text. | Lawyer to confirm |
| R22 | NY: bill of lading issued at pickup; shipper initials start and finish times | 814.4 | Day-of document; not part of this flow. | Lawyer to confirm |
| R23 | No release-of-liability language on delivery receipts | 814.7; §375.701 | Not part of this flow. | Lawyer to confirm |
| R24 | NY: no discounts or prepayment pricing; card fee only as tariff-filed card/cash rates, capped at actual cost | 814.2(d); [GBL §518](https://www.nysenate.gov/legislation/laws/GBS/518); [NYSDOT Case 30181](https://www.dot.ny.gov/divisions/operating/osss/repository/Credit%20Card%20Surcharge%20Law%20Implementation%20(2%2027%2024).pdf) | App adds a separate 4% fee to credit cards. See section 6. **Likely conflict.** | Lawyer to confirm |
| R25 | Interstate: card acceptance in the tariff; payment form fixed unless shipper agrees in writing | §375.217, §375.221 | Card type (credit or debit) is chosen and stored at payment. Tariff is outside the app. | Lawyer to confirm |

**Counts:** 25 requirements. Met: 2. Partly met: 11. Lawyer to confirm: 12.

**One more gap found in the code (affects R1, R8, R10).** The clause text the customer sees on
the page (`customer-page.tsx`, `EstimateReview`) is worded slightly differently from the clause
text we fingerprint (`clausesFor` in `esign.ts`) for the "terms" and "booklets" clauses. The
valuation clause matches. The fingerprint therefore proves the server's version of the clause,
not the exact on-screen sentence. We recommend making both use `clausesFor`.

## 5. Retention

**What is stored** (table `hhmc_signature_records`, written by `recordSignature`):

- Consent: text, version (`esign-consent-v1-2026-12`) and time.
- For each clause shown (interstate: valuation, terms, booklets; NY: booklets, or valuation and booklets for NY records signed before the Dec 2026 change): title,
  time, SHA-256 of the clause text, and the initials on an interstate move.
- Since SIGN-1: `signing_flow` (`single` or `initials`), `consent_checkbox` (the tick box words and
  that it was ticked), `valuation` (the valuation text agreed to and its SHA-256) and `terms_url`
  (the Terms & Conditions link in Settings at the moment of signing). All are covered by
  `recordSha256`. Records signed before SIGN-1 have these as empty, and `verifyRecord` leaves empty
  ones out, so their fingerprints still match and their signed copies are unchanged.
- Typed full name, and the signing statement (`SIGNATURE_INTENT`).
- IP address and browser (user agent), and the signing time.
- Estimate number and version; T&C version and the T&C PDF's SHA-256 (when there is a PDF).
- `documentSha256`: fingerprint of the frozen estimate, its totals and the T&C PDF fingerprint.
- `recordSha256`: fingerprint of the whole record, including `previousRecordSha256`, so each
  record is chained to the one before it.
- A signed HTML copy (the estimate plus the "Electronic signature record" block), stored as a
  file and linked by `signed_file_id`. A separate "signed" copy of the estimate is also stored
  (`storeDocument`).

**How long.** The code has **no deletion schedule**. Live signature records are kept
indefinitely. Research points to these periods, all to be confirmed by a lawyer:

- Federal (interstate): estimate, order for service, bill of lading, inventory, booklet
  receipt: at least 1 year (49 CFR Part 379 App. A; §375.213(f)).
- NY: 814.3(a) says the carrier keeps a copy but states no period. The period may be in
  17 NYCRR Part 841, which the research could not access.
- Research suggests 6 years to match the NY contract limitations period (CPLR 213). To confirm.

**Cannot be changed or deleted.** Migration `0023_authorizenet_esign.sql`:

- The app's database role has UPDATE and TRUNCATE revoked on the table.
- A trigger refuses every UPDATE and TRUNCATE, even by the owner role.
- A trigger refuses DELETE of live records. Only test-mode records (`environment = 'sandbox'`)
  can be deleted, so "Reset test data" works.
- The signed copy file is protected by a foreign key from the record (the file row cannot be
  removed while the record points to it). The record does not hold a hash of the HTML file
  itself; it holds the hash of the estimate content. Engineering to confirm how the stored file
  bytes are protected.

**Customer access.** The customer's download link expires (see R7). After that, they need to
ask HHMC for a copy. E-SIGN §7001(d) asks that records remain accessible to everyone entitled
to them for the required period. This is a gap to fix or confirm.

## 6. Card fee

**What the app does.** On card payments the app adds a fee to **credit cards only** (setting
"Credit card fee (%)", default 4%, on by default for new quotes). Debit and prepaid cards, cash
and checks pay no fee. The page shows both totals (credit with fee, debit without) before the
customer presses the button. The business asked for this fee.

**What the research found.**

- **NYSDOT policy, Case 30181, adopted Feb 27, 2024.** Because 17 NYCRR 814.2 bars discounts,
  NYSDOT treats any tariff provision applying a credit-card surcharge as "deemed unlawful" for
  NY household-goods movers. Movers may instead: publish separate cash and card rates (card rate
  including fees) in the tariff; charge one price for both; or publish card prices with a cash
  discount no larger than the card fee. Rates must be fully disclosed on the Non-Binding
  Estimate and Order for Service.
- **NY GBL §518** (amended effective Feb 11, 2024). A card surcharge may not exceed what the
  card company charges the business, and the card price must be posted clearly. Penalty up to
  $500 per violation.

**Our view.** The 4% credit-card fee, shown as a separate line, **likely conflicts** with the
NYSDOT policy for NY intrastate moves. It may also exceed actual processing cost under GBL §518.
We are not certain it is unlawful; that is for the lawyer. **This is the top lawyer item.**
Options to discuss: turn the fee off for NY intrastate moves (`cardFeeOnByDefault` and the
per-quote switch already exist); or restructure as tariff-filed card and cash rates, capped at
the real processing cost.

## 7. Lawyer to confirm

1. **Card fee.** Is a separate 4% credit-card fee allowed for NY intrastate moves? Why: NYSDOT's
   2024 policy (Case 30181) treats card surcharges in movers' tariffs as unlawful, and GBL §518
   caps any surcharge at actual cost.
2. **E-SIGN consent disclosure.** Does `ESIGN_CONSENT_TEXT` satisfy §7001(c), including the
   hardware/software statement, paper-copy right and withdrawal? Why: the text is in a collapsed
   panel and the "ability to access" check is a single checkbox, not a test file.
3. **One signature for NY moves.** Is one tick box (T&C and e-sign consent) plus a typed full name
   a valid signature under ESRA §302 and §304, and does it meet the "in writing" requirement for the
   released valuation (Transportation Law §199 / 17 NYCRR 829.2) without separate initials, and with
   the valuation in the estimate PDF and signed copy but no longer on the signing page? Why: we
   removed the initials on NY moves at the manager's request (SIGN-1), and then the valuation card on
   the signing page (Dec 2026); we have no drawn signature and no identity check beyond the emailed link.
4. **E-SIGN for intrastate moves.** Should we apply §7001(c) to all NY moves? Why: NY has not
   enacted UETA and the §7002 preemption question is open.
5. **Electronic booklet delivery.** Does NYSDOT accept delivery of the "Summary of Information"
   by a link on the signing page, now without initials (SIGN-1)? Why: 814.1(e) allows electronic delivery only in some cases (no
   face-to-face meeting, pickup more than 24 hours away), and we do not check those conditions.
6. **Carrier signature.** Must HHMC countersign each estimate/order for service? Why: 814.3(a)
   and §375.401 call for both parties' signatures; we only capture the customer's.
7. **NY valuation.** What valuation wording, options and default does NY require, and are initials
   enough? Why: Part 814 has no form; it depends on HHMC's tariff, and we offer no option choice.
8. **Retention period.** How long must estimates, signature records and copies be kept? Why: the
   code keeps them forever; Part 841 was not checked and CPLR 213 (6 years) is only a suggestion.
9. **Customer access period.** Is it acceptable that the customer's download link expires? Why:
   §7001(d) asks that records stay accessible, and our consent text says "at any time".
10. **Test-mode deletion.** Is it acceptable that test-mode (sandbox) signature records can be
    deleted? Why: they are practice data, but an auditor may ask why any record is deletable.
11. **Official Part 814 text.** Is the 2016 NYSDOT PDF current, including the combined estimate
    and order for service and the claim deadlines? Why: the official NYCRR could not be reached.
12. **Tariff statement.** Must our estimates carry the bold "tariff ... shall govern the final
    charges" sentence? Why: Transportation Law §196(10) requires it on non-sample forms, and we
    did not find it in our template.
13. **Deposit.** Is a 20% deposit taken at signing allowed, and must it be in the tariff? Why:
    814.2(d) bars prepayment-based rates, and neither Part 814 nor Part 375 sets deposit rules.
14. **Terms & Conditions link.** Is `/pages/t-c` the right document for the NY tick box? Why: the CTO
    named it as HHMC's Terms & Conditions (Dec 16, 2026), but its text covers use of the *website* and
    does not mention valuation, claims or payment. The moving contract page (`/moving-contract`) is only
    on the rebuilt website, so it was a 404 on the domain while it was the default (Dec 8 to the release of
    this change): does that affect estimates signed in between? The T&C text frozen in the estimate is
    still what the document fingerprint covers.
15. **Interstate moves.** Does HHMC do interstate moves? Why: if yes, Part 375 adds a carrier
    signature, the STB notice, a 3-day bill-of-lading rule and pre-BOL disclosures we do not have.

## 8. What we suggest engineering does next (no legal judgment)

- Use `clausesFor` for the on-screen clause text so the fingerprint matches what was shown.
- Keep the signed-copy link working for the retention period, or email the copy by default.
- Run `verifyRecord` across the chain on a schedule and alert on a mismatch.
- Store the SHA-256 of the signed HTML file in the record.
- Make the consent text visible without opening a panel.

## 9. Source links

NY ESRA and regulation:
- https://www.nysenate.gov/legislation/laws/STT/A3
- https://www.nysenate.gov/legislation/laws/STT/302
- https://www.nysenate.gov/legislation/laws/STT/304
- https://www.nysenate.gov/legislation/laws/STT/306
- https://www.nysenate.gov/legislation/laws/STT/307
- https://www.nysenate.gov/legislation/laws/STT/309
- https://its.ny.gov/electronic-signatures-and-records-act-esra-regulation (ITS's unofficial copy of 9 NYCRR Part 540)

Federal E-SIGN:
- https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap96-subchapI-sec7001.htm
- https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap96-subchapI-sec7002.htm
- https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap96-subchapI-sec7006.htm

NY DOT and NY law:
- https://www.dot.ny.gov/divisions/operating/osss/truck/regulations
- https://www.dot.ny.gov/divisions/operating/osss/repository/17%20NYCRR%20Part%20814.pdf
- https://www.dot.ny.gov/divisions/operating/osss/repository/Summary%20of%20Information%20Booklet%20Revised%2011%2025.pdf
- https://www.nysenate.gov/legislation/laws/TRA/196
- https://www.nysenate.gov/legislation/laws/GBS/518
- https://www.dot.ny.gov/divisions/operating/osss/repository/Credit%20Card%20Surcharge%20Law%20Implementation%20(2%2027%2024).pdf

FMCSA and STB (interstate):
- https://www.ecfr.gov/current/title-49/subtitle-B/chapter-III/subchapter-B/part-375
- https://www.ecfr.gov/current/title-49/subtitle-B/chapter-III/subchapter-B/part-379
- https://www.ecfr.gov/current/title-49/subtitle-B/chapter-III/subchapter-B/part-390/subpart-A/section-390.32
- https://www.fmcsa.dot.gov/protect-your-move
- https://www.fmcsa.dot.gov/sites/fmcsa.dot.gov/files/ReadytoMoveBrochure_2022Update.pdf
- https://www.fmcsa.dot.gov/sites/fmcsa.dot.gov/files/2023-10/FMCSA_R%26R_Handbook_Web_v1.pdf
- https://www.govinfo.gov/content/pkg/USCODE-2023-title49/html/USCODE-2023-title49-subtitleIV-partB-chap147-sec14706.htm
- https://prod.stb.gov/wp-content/uploads/files/docs/householdGoodsMoving/41845.pdf

All links above are from the research notes. We did not fetch them again for this document.
