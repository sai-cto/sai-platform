# HHMC automatic emails

Every email Hired Hands Moving Company (HHMC) sent automatically from Movegistics, and what SAI
does instead. Movegistics' settings were read on 2026-11-20, without changing anything. The
wording is HHMC's own, copied into SAI by the Movegistics importer (`scripts/hhmc-import/settings-docs.ts`,
`settings-pricing.ts`). Merge fields are mapped to SAI's (for example `{{contact.firstName}}` becomes `{{firstName}}`).
Managers can change any template or rule in **Settings › Templates / Automations**, and the importer
never overwrites their changes.

## How customers are emailed now (Nov 2026)

**No email goes to a customer by itself.** The only way is a manager pressing **Send** in a preview:

| Where | Button | Attachments | Link in the body |
| --- | --- | --- | --- |
| Work request › Estimates (and the page header) | **Email estimate to customer** | The estimate PDF, and the Terms & Conditions PDF | Review, sign and pay the deposit |
| Work request › Invoices, and the Invoice page | **Email invoice to customer** | The invoice PDF | Pay by card (Authorize.net), while a balance is due |
| Work request (a confirmed move) | **Email booking confirmation + calendar invite** | The signed estimate PDF | Their signed estimate and deposit |

- The preview has To (the customer's email, editable), an optional CC, and the subject and body from
  the template (**Settings › Emails › Estimate and invoice emails**), all editable. Each attachment
  opens as a PDF from the preview. **Send…** then asks for a confirmation that names the recipients.
- Sending a draft invoice also marks it as sent. "Make estimate" freezes the quote as the estimate
  and emails nothing; "Mark as sent (no email)" does the same for an invoice.
- **Email history** (every work request and contact): date and time (Eastern), who sent it, to,
  subject, type and status: Sent, Bounced (Microsoft 365 reported it undeliverable), Failed: not
  sent (with the provider's error), or Not confirmed (the send was cut off: check the Sent folder).
  **View email** shows exactly what went out, with the stored PDFs; **Resend** reopens the preview.
- **Sending:** Microsoft 365 (Microsoft Graph `sendMail`) as **hiredhands@studentagencies.com**, so each
  email is in that mailbox's Sent folder and replies go to it. The "SAI HHMC Mail" Entra app has the
  Graph application permissions Mail.Send and Mail.Read, and Exchange limits it to that one mailbox
  (RBAC for Applications: management scope "SAI HHMC Mail - hiredhands mailbox only", roles
  "Application Mail.Send" and "Application Mail.Read"; the app has NO Entra API permissions, which
  would reach every mailbox). App (client) id `f8bf5b47-00e3-4517-846f-ba82b10a0def`, set up
  2026-11-30; `Test-ServicePrincipalAuthorization` shows it in scope for hiredhands@ only. Mail.Read is used only to find the Sent
  copy and bounce notices. Graph does not report delivery, so an accepted email stays "Sent" unless
  it bounces. Bounces are checked every 15 minutes (scheduled task `hhmc.email-status`) and with
  **Check status**. Code: `src/modules/hhmc/services/email/`.
- **Calendar invites** (booking confirmation): one event per job day on the **hiredhands@ calendar**
  with the customer invited, so Exchange sends the invitation from hiredhands@ (it works in Google
  Calendar, Outlook and Apple Calendar) and the move shows on hiredhands@'s own calendar. Resending
  the confirmation never invites twice. When the days change (reschedule, a day added or removed),
  the Job days card says what changed and offers **Send updated calendar invite**; when the booking
  is released or the job cancelled, **Send calendar cancellation**. Nothing is sent by the change
  itself. Both are logged in the history as "calendar invite". Exchange role "Application
  Calendars.ReadWrite", in the same hiredhands@-only scope. Code: `services/email/booking-invites.ts`.
- **Where it goes (Dec 2026, DECISIONS MAIL-1):** to the addresses in To and CC, in Live and in
  Test mode alike, and only after a manager presses Send and confirms. Test mode puts "[TEST]" in
  the subject and a "practice only" line at the top. Live sends while Settings › "Email customers
  from Live" is on (the default; off stops every Live send). `EMAIL_ALLOWED_RECIPIENTS` limits only
  the platform's automatic emails, not these. The AWS (pilot) site sends like everywhere else;
  the demo site never sends. `HHMC_TEST_EMAIL_TO` is no longer used.
- **Server settings:** `HHMC_MAIL_PROVIDER=graph`, `HHMC_MAIL_CLIENT_ID`, `HHMC_MAIL_FROM`
  (default hiredhands@studentagencies.com), the tenant from `MICROSOFT_TENANT_ID`, and the secret
  `HHMC_MAIL_CLIENT_SECRET` from Secrets Manager `sai/console/hhmc-mail-client-secret`
  (`scripts/aws/hhmc-mail-setup.sh`). Without them, Send explains that email is not set up.
  `HHMC_MAIL_PROVIDER=fake` records emails in memory (tests, e2e).
- **The automatic emails below are kept but switched off** (Settings › "Automatic customer emails",
  off by default): nothing is queued, and anything already queued is cancelled when it comes due.

## Automatic emails (rules)

Delays count from the trigger. Each email is queued once per job (or lead) and sent once, even
if its event happens again or two schedulers run at the same moment (`hhmc_queue_dedupe`, and the
row lock in `processRow`). The scheduler runs every 15 minutes.

| Email (template) | Subject | Trigger in SAI | When | Opt-in | Status |
| --- | --- | --- | --- | --- | --- |
| Sorry we missed you (`lead_sorry`) | Sorry we missed you, {{firstName}}! | Staff press **Couldn't reach** on a lead. In Movegistics, staff added the tag "Awaiting Response". | At once | No | Copied |
| Didn't Connect Yet (`lead_didnt_connect`) | Still hoping to help, {{firstName}} | Same. In Movegistics, the tag "Over 24hrs". | 24 hours | No | Copied |
| Last check-in on your move (`lead_last_checkin`) | Last check-in on your move, {{firstName}} | Same. In Movegistics, the tag "Over 3 days". | 2 days | No | Copied |
| Same Day (`drip_same_day`) | {{firstName}}, Your Hired Hands Estimate is Ready | Estimate sent | 2 hours | Yes | Copied |
| Is the price giving you pause? – Day 2 (`drip_day2`) | Is the price giving you pause? | Estimate sent | 1 day | Yes | Copied |
| Quick note on your move date – Day 3 (`drip_day3`) | Quick note on your move date | Estimate sent | 3 days | Yes | Copied |
| Still thinking it over? – Day 7 (`drip_day7`) | Still thinking it over? | Estimate sent | 7 days | Yes | Copied |
| Payment Receipt (`payment_receipt`) | Payment Receipt | Payment received (online or recorded) | At once | No | Copied |
| Past due invoice (`past_due`) | Invoice reminder - Hired Hands Moving | Invoice sent | 8 days (only if the invoice is past its due date by then) | No | Copied |
| How did your move go? (`review_request`) | How did your move go, {{firstName}}? | Invoice paid in full | At once | Yes | Copied |
| You're Booked! (`booked`) | You're Booked! Here's what to expect, {{firstName}} | Move booked (confirmed) | At once | No | **New in SAI.** This is HHMC's own template, which Movegistics had but never sent automatically. |
| Move reminder (`move_reminder`) | Your move is coming up, {{firstName}} | Move booked | 2 days before the first move day's start time | No | **New in SAI.** Movegistics had no reminder; the wording is SAI's, in HHMC's style. |

The **drip** emails stop when the job leaves Estimate Sent, the estimate expires, or the job's
"automation opt-in" is switched off. The **lead** emails stop when the lead is converted or
disqualified.

**Booking changes:**
- **Rescheduling** a move cancels its queued reminders and queues them again for the new date.
- **Unconfirming or releasing** a booking cancels the booking email and the reminders.
- **Cancelling a job** cancels every queued email of that job.

## Emails sent at once by an action (no rule)

| Email (template) | Subject | Sent when | Status |
| --- | --- | --- | --- |
| Sent Estimate Template (`estimate_email`) | Please Review: {{estimateTitle}} | Staff send an estimate | Copied (Movegistics' system template; the "Powered by Movegistics" footer is removed) |
| Post-Signature Estimate Template (`estimate_signed`) | Estimate #{{estimateNumber}} has been signed by you. | The customer signs | Copied. The "attached final copy" line is removed, because the link shows the signed estimate. |
| ACTIVE Invoice Send (`invoice_email`) | Your Invoice: {{invoiceNumber}} from {{businessName}} | Staff send an invoice | Copied |

## Not copied, and why

- **Lead Nurturing: Welcome New Lead:** switched **off** in Movegistics, and it never sent (fired 0 times).
  - Its wording, "Welcome {{firstName}}! Here's What to Expect for Your Move", is kept in the export for when HHMC wants it.
- **Staff notices** go to HHMC staff, not customers:
  - estimate viewed, signed, and acknowledgement to the owner;
  - invoice copy to the owner;
  - crew assignment and availability;
  - claims;
  - task assigned.

  SAI shows these events in the app instead.
- **Crew App ETA, bill of lading, surveys and on-site/virtual appointment emails:** these belong to Movegistics features SAI does not use, such as the crew app, surveys and LiveSwitch.
- **Invoice Reminder** (Movegistics template): no automation sends it. Past due invoice covers the same need.
- **Text messages:** Movegistics' 43 SMS templates were never sent, because no texting number was set up.
- **Tag automations** (Estimate Provided, Closed, Lead Qualified): these add tags and send nothing.

## Sending

Email goes through **Amazon SES** (us-east-1) from `Hired Hands Moving <hiredhands@studentagencies.com>`.
The console service has these settings (see docs/aws.md):
- `EMAIL_PROVIDER=ses`
- `EMAIL_FROM`
- `EMAIL_ALLOWED_RECIPIENTS`

The task role may send only from that address.

**Until the owner approves emailing customers,** `EMAIL_ALLOWED_RECIPIENTS` lists the only
addresses that get real email: only the owner's own test address.
- Every other email is **held**: it is written to the log and not sent, in Live and Test mode alike.
- Each job's **Emails** card lists every email with its recipient and whether it was emailed, held or failed.
- To go live, remove `EMAIL_ALLOWED_RECIPIENTS` from `.env.aws`, run `scripts/aws/console-service.sh`, and switch on **Settings › Send due automatic emails on a schedule** for HHMC Live.

### DNS records (studentagencies.com, hosted at NS1)

Add these records, then SES verifies the domain by itself within about an hour.

| Type | Name | Value | Why |
| --- | --- | --- | --- |
| CNAME | `xr6liavutwzn3s2gu3xcbyii2hc5zhok._domainkey.studentagencies.com` | `xr6liavutwzn3s2gu3xcbyii2hc5zhok.dkim.amazonses.com` | DKIM signature |
| CNAME | `ygm4kxbbf27l3pfummxqky2uonsrqi7z._domainkey.studentagencies.com` | `ygm4kxbbf27l3pfummxqky2uonsrqi7z.dkim.amazonses.com` | DKIM signature |
| CNAME | `xxzz6sajkprra3ju3s3aveozuw54tla4._domainkey.studentagencies.com` | `xxzz6sajkprra3ju3s3aveozuw54tla4.dkim.amazonses.com` | DKIM signature |
| MX | `ses.studentagencies.com` | `10 feedback-smtp.us-east-1.amazonses.com` | Bounces (custom MAIL FROM) |
| TXT | `ses.studentagencies.com` | `"v=spf1 include:amazonses.com ~all"` | SPF for the MAIL FROM domain |

The existing SPF record on `studentagencies.com` (Outlook, Brevo, Zoho, Salesforce) and DMARC
stay as they are: SES mail passes DMARC through DKIM.

**Production access:** requested on 2026-11-20 for transactional email. While SES is in its
sandbox, it delivers only to verified addresses (the owner's test address, once its verification
link has been clicked).
