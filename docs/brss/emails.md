# BRSS customer emails

BRSS emails customers from **the brss@ mailbox** (Salesforce's org-wide address) through Microsoft 365 (Microsoft Graph),
the same way Hired Hands does (`docs/hhmc-emails.md`). **Until Jai turns customers on, every
email goes to a test inbox, marked [TEST]. No customer gets anything.**

## What managers see and do

**Emails** (the section that was "Outbox") lists every email: sent, waiting to go, held, skipped,
and the texts (saved, not sent). The banner at the top says where emails go right now.

- **Automatic emails wait before they go**: 10 minutes by default (Settings › Emails › "Automatic
  emails wait"). While an email waits, a manager can open it and **change** the address, subject,
  text or send time, **Send now**, or **Skip** it.
- **Write an email**: from Emails, or **Email the customer** on an order. It goes at once, or at a
  time you choose.
- **Send again**: a new copy of an email that went, failed or was skipped.
- **Held** means it could not go (email is not set up on the server, there is no test inbox, or
  the address is not an email address). It stays there: fix the problem and press Send now.
- **Failed** shows Microsoft's reason. "Not confirmed" means Microsoft 365 never answered: check
  the BRSS mailbox's Sent folder before sending again.
- Crew cannot see or manage emails. Every change is in the activity log.

## Where an email goes

Decided on the server at the moment it is sent (`recipientFor` in `src/modules/brss/services/outbox.ts`):

| Where | Customers switched on? | Goes to |
| --- | --- | --- |
| Live | Server switch `BRSS_MAIL_CUSTOMERS=on` (Jai) **and** Settings › "Email customers (Live)" (managers) | The customer |
| Live | Either switch off (today) | The test inbox, subject "[TEST] …", first line saying who it would have gone to |
| Test mode | Always | The test inbox, as above |
| Anywhere | No test inbox set (Settings › Emails, or `BRSS_MAIL_TEST_TO` on the server) | Nobody: held |
| Demo site | Always | Nobody: held |

Texts are never sent (no Twilio account yet): they are saved in Emails.

## The emails

Salesforce sends these from the org-wide address, the brss@ mailbox. "Here" is what this
app does now. Group = the Settings switch that turns it off.

| # | Salesforce email | When | Here | Group |
| --- | --- | --- | --- | --- |
| 1 | Confirmation: pickup | Visit confirmed | **Built**: "Your BRSS pickup is confirmed: …" | Appointment emails |
| 2 | Confirmation: delivery | Visit confirmed | **Built** (same email, delivery) | Appointment emails |
| 3 | Confirmation: supplies | Visit confirmed | **Built** (same email, supplies) | Appointment emails |
| 4 | Order Request | Order created (not while awaiting online payment) | **Built**: "We received your BRSS order …" | Appointment emails |
| 5 | Order Receipt | Order created with a total over $0 | **Built**: merged into #4, which lists the lines and total | Appointment emails |
| 6 | Calendar invites (new, updated, cancelled, .ics) | Visit booked, moved, cancelled | **Not yet** (switch kept, "not sent yet"). The booked, moved and cancelled emails go instead. | Calendar invites |
| 7 | Week-before reminder | 7 days before (pickup, delivery, supplies, packing) | **Built**: "In one week: your BRSS …" | Reminder emails |
| 8 | Day-before reminder | 1 day before (delivery, supplies, packing) | **Built**: "Tomorrow: your BRSS …" | Reminder emails |
| 9 | Same-day reminder | Booked for today | **Not built** (a rare edge case: the booking email covers it) | — |
| 10 | Pickup in 24 hours | Day before a pickup | **Built**: "Your BRSS Pickup is less than 24 hours away!" | Reminder emails |
| 11 | Storage ends: 2 weeks | 14 to 8 days before storage ends, no delivery booked | **Built**: "BRSS Reminder: 2 Weeks Left to Schedule Your Delivery" | Storage-end notices |
| 12 | Storage ends: 2 days | The last 2 days, no delivery booked | **Built**: "BRSS Reminder: 2 Days Left to Schedule Your Delivery" | Storage-end notices |
| 13 | Itemised receipt | Each payment | **Built**: "Your receipt for order …" | Itemised receipts |
| — | (new) Visit booked | Visit booked | **Built** | Appointment emails |
| — | (new) Visit moved / cancelled / missed | Reschedule, cancel, no-show (with any late fee) | **Built** | Appointment emails |
| 14–17 | Website login: code, welcome, forgot and changed password | The customer website | **Website** (part 4: bigredboxes.com keeps sending these) | — |
| 18–24 | URGENT staff alerts (late reschedule, late cancel, no-show, storage run summary, overdue charge failed, discard, 3-month hold) | To ManagerAlertEmails | **Shown in the app instead**: Issues, Home and the activity log. Not emailed yet. | — |
| 25 | Error digest | Daily | **Issues** page | — |
| 26–30 | Other workflow alerts (templates not in the repo) | — | Not built | — |
| 31 | Receipt preview | Manager | **Built**: open a receipt in Emails | — |
| 32 | Legacy rule (gated off in Salesforce) | — | Not built | — |

Reminders are queued by the scheduled task `brss.email-reminders` (every 15 minutes, once per
visit and day), to go from 9 AM New York time. A reminder is checked again when it is sent: if
the visit moved, was cancelled or is done, it is skipped. When a visit is cancelled, its other
waiting emails are skipped. Sent reminders update the visit's "Last reminder" and the Reminders
sent report. The task `brss.send-emails` sends what is due.

## What Jai needs to do

Mailbox setup, once (as for Hired Hands; about 20 minutes):

1. **Make the Entra app.** Entra admin center › App registrations › New registration: name
   **SAI BRSS Mail**, single tenant, no redirect URI. Copy its **Application (client) ID**.
2. **Give it Graph application permissions, limited to brss@ only.** Do NOT add API permissions
   in Entra (they would reach every mailbox). Instead, in Exchange Online PowerShell
   (`Connect-ExchangeOnline`), with the app's client id and its Enterprise application object id:
   ```powershell
   New-ServicePrincipal -AppId <client id> -ObjectId <enterprise app object id> -DisplayName "SAI BRSS Mail"
   New-ManagementScope -Name "SAI BRSS Mail - brss mailbox only" -RecipientRestrictionFilter "PrimarySmtpAddress -eq '<the brss@ mailbox address>'"
   New-ManagementRoleAssignment -App <client id> -Role "Application Mail.Send" -CustomResourceScope "SAI BRSS Mail - brss mailbox only"
   New-ManagementRoleAssignment -App <client id> -Role "Application Mail.Read" -CustomResourceScope "SAI BRSS Mail - brss mailbox only"
   Test-ServicePrincipalAuthorization -Identity <client id> -Resource <the brss@ mailbox address>   # InScope: True
   Test-ServicePrincipalAuthorization -Identity <client id> -Resource <any other mailbox, e.g. hiredhands@>   # InScope: False
   ```
   Mail.Read is used only to find each email's Sent copy (its Message-ID) and to check a send that
   timed out before it is sent again.
3. **Make a client secret.** App registrations › SAI BRSS Mail › Certificates & secrets › New
   client secret (24 months). Copy the **Value** (shown once).
4. **Pick the test inbox**: an address the managers read (for example a shared ops inbox). Every
   email goes there, marked [TEST], until customers are switched on.
5. **Put it on AWS**, signed in as an admin (`aws sso login --profile sai`):
   ```sh
   scripts/aws/brss-mail-setup.sh <client id> <the brss@ mailbox address> <test inbox>
   ```
   It lets the console read `sai/console/brss-mail-*`, asks for the secret without echoing it
   (Secrets Manager `sai/console/brss-mail-client-secret`), records the client id, the mailbox and the test inbox in
   `.env.aws`, and restarts the console. Emails then go to the test inbox.
6. **Check it**: in the console, Test mode › BRSS › Emails › Write an email. It arrives in the test
   inbox as "[TEST] …", from brss@, and is in brss@'s Sent folder.

When the managers have checked the emails and want customers to get them:

7. Put `BRSS_MAIL_CUSTOMERS=on` in `.env.aws` and run `scripts/aws/console-service.sh <current image tag>`.
8. A manager switches on **Settings › Email customers (Live)**. Live emails then go to customers;
   Test mode still goes to the test inbox. Switching either off stops it at once (emails already
   waiting then go to the test inbox).

Until step 5, nothing is sent anywhere: emails are kept in Emails as "Held" ("email is not set up
on this server"), and can be sent later with Send now.

## Server settings

| Setting | Meaning |
| --- | --- |
| `BRSS_MAIL_PROVIDER` | `graph` (set by console-service.sh once the secret and client id exist) or `fake` (tests: records, sends nothing). Unset: emails are held. |
| `BRSS_MAIL_CLIENT_ID`, `BRSS_MAIL_CLIENT_SECRET` | The SAI BRSS Mail app. The secret comes from Secrets Manager only. Tenant: `MICROSOFT_TENANT_ID`. |
| `BRSS_MAIL_FROM` | The brss@ mailbox's address (set by the setup script). Not in the code: unset, nothing is sent. |
| `BRSS_MAIL_TEST_TO` | The test inbox, when Settings › Emails has none. |
| `BRSS_MAIL_CUSTOMERS` | `on` lets Live emails reach customers (with the Settings switch). Jai's switch. |

Code: `src/modules/brss/services/outbox.ts` (queue, routing, sending, manager actions),
`services/reminders.ts` (reminder rules), `services/email/` (the Microsoft 365 channel),
`pages/emails.tsx`. Tests: `tests/integration/brss-emails.test.ts`,
`src/modules/brss/services/email/graph.test.ts`, and the Emails test in `tests/e2e/brss.spec.ts`.
