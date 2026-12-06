# Student Agencies Real Estate (`sare`)

Leasing and management of SAI's owned and affiliated properties: apartments, commercial spaces, eHub.
Replaces AppFolio.

**Status:** in development. A first build made from AppFolio's own data, before the managers' requirements
were gathered. What is unconfirmed is listed in the manifest's `plannedScope` and in
`docs/real-estate/QUESTIONS_FOR_MANAGERS.md`.

## Where things are

| | |
|---|---|
| `docs/real-estate/SPEC.md` | What the module is for, its screens, tables, roles and the AppFolio → SAI field mapping |
| `docs/real-estate/FEATURE_PARITY.md` | Every AppFolio feature: built, planned or dropped, and why |
| `docs/real-estate/DECISIONS.md` | The judgment calls made while building it |
| `docs/real-estate/DEMO.md` | How to run it locally and a click-by-click demo |
| `research/appfolio/FEATURE_MAP.md` | What AppFolio does today, section by section |
| `rules.ts` | The lease year (June → May) and what "leased for next year" means |
| `services/portfolio.ts` | Every unit with its lease now and its lease next year: the one answer all screens share |
| `scripts/sare-import/` | Loads AppFolio's report exports into the local database (`npm run sare:import`) and checks the app's numbers against AppFolio's totals (`npm run sare:verify`) |

## Who can do what

Real Estate Admin (console role "business admin") holds every permission in `permissions.ts`. Real
Estate Staff (console role "business staff") by default see properties, units, residents and leases
without money, and work the maintenance queue. A manager can switch on more for a person.

## Real data

AppFolio exports hold real tenants' personal details. They live in `data/appfolio-raw/`, which git
ignores, and are loaded only into a database on this machine. Never commit them, paste them into an
issue, or put names in a log. The importer prints counts only.
