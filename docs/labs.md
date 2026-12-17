# SAI Labs

SAI Labs builds and runs websites for outside clients, sets organisations up properly (domains,
email, password managers, 2FA, security checkups, AI automation), and licenses software it keeps,
Console modules for other student companies included. The `labs` module is where the CTO and the
tech team run all of it. The code and its tabs: `src/modules/labs/README.md`.

## No secrets, ever

Passwords, API keys, tokens and private keys stay in SAI's Dashlane. The console holds pointers:
a Vault entry is the Dashlane item's name, its collection, who holds and shares it, and when it was
last rotated. There is no column anywhere in this module for a secret.

The secret blocker checks every text before it is saved (names, READMEs, notes, contacts,
hostnames, monitor settings, Dashlane references, invoices). It refuses:

- known key formats (cloud, payment, code hosting, chat, AI and email providers, private keys,
  signed tokens, logins and tokens inside links);
- a value typed after a label such as `password:` or `API key =` (a pointer such as
  `password: in Dashlane` is fine);
- a long random string with mixed characters (off for expected DNS values, which are public).

The refusal names what it looked like and never repeats it. It is a net, not a guarantee, so the
rule still applies to people. Refusing before the save matters because the activity log cannot be
edited: a secret that got in once could not be taken out.

## Monitors

Every 15 minutes, in live mode only, the scheduler runs each enabled check (domain expiry once a
day). Checks are read only: they open pages over https and look up public DNS and registry (RDAP)
records through public services. They never log in, change anything or email anyone. Only public
addresses are reached (private, loopback, link-local and cloud metadata addresses are refused,
also after a redirect), on ports 80 and 443, with short timeouts and a cap on what is read.

A failed check is a warning first; after `failuresBeforeDown` failures in a row (Settings, 2 by
default) it is down and an incident opens; it closes when the check passes again. A monitor's row
and the activity log change only when its state, detail or expiry changes (and once a day for "last
checked"), so a healthy estate writes almost nothing. A run row is stored when something changed,
or at least once an hour, for the response-time lines. Today warns when the runs have stopped for
90 minutes. Test mode never reaches the internet: its states come from the demo data.

## Money

Engagements say what a client buys: a site build, a care plan, a consulting package, hourly work,
a retainer or a software licence, with one-time and recurring prices. MRR counts active recurring
plans (a yearly plan as a twelfth a month). Margin is MRR minus what the accounts SAI pays for cost
each month. "Draft this month's invoices" adds one draft per plan due that month and is safe to
press twice. Invoices are records: sending, collecting and paying happen in the billing tool; the
console remembers the reference, the payments and the dates. Paid invoices count towards SAI Labs'
revenue on the executive dashboard on the day they were paid in full.

## Adding it to a database that already exists

The hosted demo and pilot seed an empty database once. On every start they now also add a business
that is new in the code (`seedNewBusinesses` in `src/seed/run.ts`), with its module row and, on the
pilot, made-up data in test mode only. Businesses that exist are not touched. Platform roles (CTO,
tech team, executives) see SAI Labs straight away; Labs staff are added in People and access.

## Later slices

From the agreed concept, not built yet: projects and change requests, licences and seats for
software we sell (including Console modules for other student companies), time against retainers
and hourly work, handover checklists for each year's new team, and a client-facing status page.
