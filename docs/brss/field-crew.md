# BRSS crew app (field portal)

The crew's own app, on their phones. It is separate from the console: crew sign in at the crew
app's own page, see only the visits a manager put them on, and cannot open the console's pages.
Decisions: BRSS 79–84 (`docs/brss/decision-log.md`) and FIELD-1 to FIELD-5 (`docs/DECISIONS.md`).

## Addresses

| What | Where |
| --- | --- |
| Crew sign-in | `/field/brss/sign-in` (save this on the phone's home screen) |
| My visits (live work) | `/field/brss` |
| The same in test mode (managers, to try it) | `/field/brss/test` |

The crew app is switched on for BRSS (Business settings › portals). Switching it off makes every
address above "not found".

## Who can sign in

- Each crew member signs in as themselves. The sign-in methods are the console's: on the hosted
  site, an SAI Microsoft 365 account. There is no shared truck login and no separate password.
- A manager adds the person to BRSS as **BRSS Staff** under People and access. BRSS Staff can
  use the crew app by default (the "Crew" permission).
- The console is for managers. A crew member who opens it is sent to the crew app, and every
  console page is "not found" to them.

## What crew see

- **My visits**: today's visits (New York date) that they are on, as big cards. Each card shows
  the time, place, customer, order and the crew on it.
- **Coming up**: the visits they are on in the next two weeks, read only. A visit opens on its
  day.
- **A visit**: the same steps as before (items, locations, packing question, charges, payment,
  complete, delivered, no-show, report a problem). A card payment returns to the crew app.
- **Find item**: type an item number and set its location.

Every page and every change checks on the server that the person is on the visit and that it is
the visit's day. Any other visit is "not found". When a manager takes someone off a visit, that
person loses access to it at once.

## Putting crew on a visit (managers)

1. Open the appointment, in the console: Appointments › the visit.
2. Under **Crew on this visit**, tick the people who go. You can choose one or more, up to 8.
3. Press **Save crew**.

The list offers the business's active people who can use the crew app. The **Appointments** list
has a Crew column: "Nobody yet" shows a visit still needing people. Visits that came from
Salesforce start with nobody on them.

Managers can open any visit, in the console (Crew view) or in the crew app, where they see every
visit of the day.

## Seeing what one crew member sees (managers)

In the crew app (`/field/brss`), **See the crew app as…** lists the crew; pick a person. The
appointment page also links to each person on that visit ("See … ’s crew app"). The page,
`/field/brss/as/<person>`, shows that person's visits today and the next two weeks: exactly
their lists. It is only a look. A visit opened from there opens as the manager, and nothing is
done or logged as the crew member. Only managers can open it; for anyone else it is "not found".

A super admin can also act as the person (Platform › Users and roles › the person › Act as this
person). The crew app then shows the same "acting as" bar as the console, with **Stop acting**.

## Test mode

`/field/brss/test` is the same app on test-mode data. Only people allowed to use test mode can
open it: managers, but not BRSS Staff.
