# SAI Labs (`labs`)

Mission control for SAI Labs: custom websites (a build, then a monthly care plan), tech consulting
(packages or hourly) and subscription software we keep and license. Used by the CTO and the tech
team. More detail, and what is left for later slices: `docs/labs.md`. Decisions: `docs/DECISIONS.md`,
LABS-1 to LABS-10.

**The one hard rule: no passwords, API keys or secrets are stored here.** Logins live in SAI's
Dashlane; the Vault says which Dashlane item holds each one. Every text typed into this module
passes the secret blocker (`secrets.ts`) before it is saved, because the activity log keeps every
change forever and cannot be edited.

## The tabs

| Tab | What it is for |
| --- | --- |
| Today | What is broken, expiring, renewing, overdue or unowned; logins due for rotation; officers whose term ends; quiet clients |
| Clients | Every client: owner and backup, service lines, health, MRR and what they owe. One client's page has people, engagements, estate, Dashlane references, invoices, timeline and README |
| Estate | Every site, domain, DNS zone, mailbox, host, repo, app and account; provider exposure ("who is hit if this provider has a bad day") |
| Monitors | Read-only checks every 15 minutes: site answers, certificate, DNS records, email security (SPF, DMARC, DKIM), domain expiry; incidents and 30-day uptime |
| Money | MRR by service line, costs of the accounts SAI pays for, margin per client, collected per month, invoices (recorded, never charged) |
| Vault | Where each login lives in Dashlane, who holds it, and when it is due to be rotated |
| Data, Activity log, Settings | The console's shared pages inside the app; Settings also says what the monitors do and the thresholds in force |

## The code

| File | What is in it |
| --- | --- |
| `types.ts`, `rules.ts` | The words, and the pure rules: money, renewals, hostnames, monitor verdicts and states, uptime |
| `secrets.ts` | The secret blocker |
| `net.ts` | The monitors' network checks; public addresses only, ports 80 and 443 |
| `services/monitors.ts` | Running the checks; a state is saved only when it changes |
| `services/clients.ts`, `estate.ts`, `money.ts`, `today.ts`, `search.ts` | Everything else, each checking permissions and secrets on every save |
| `seed.ts` | Test mode's made-up clients, estate and invoices |

## Who can do what

The tech team (platform role) and Labs admins do everything except delete for good. Labs staff
see and change clients, the estate, monitors and the Vault; money is off until it is granted.
Executives read everything and change nothing.
