# Real Estate module: demo script for Monday (10 minutes)

The demo runs on this laptop, on the real AppFolio data loaded into a local database. Nothing in it
touches AppFolio or production. The screens show real tenant names: present it to the Real Estate
managers and SAI staff only, and do not record or screenshot it for wider sharing.

## Run it (2 minutes, before the meeting)

The module lives in its own checkout, next to the main one, with its own local database.

```bash
cd ~/Documents/SAI/sai-platform-real-estate
```

```bash
docker start sai-re-db
```

```bash
npm run dev -- -p 3460
```

Open http://localhost:3460/login, choose **Sol SARE-Admin** (Real Estate Admin), then open
http://localhost:3460/console/sare/live/app.

If the numbers ever look wrong, reload the data and re-check it against AppFolio's totals:

```bash
npm run sare:import
```

```bash
npm run sare:verify
```

`sare:verify` should end with "All 15 checks passed". To start from an empty database:
`npm run db:reset`, then `npm run sare:import`.

To show what desk or maintenance staff see, sign out and choose **Sasha SARE-Staff**: no money, no
leasing, maintenance only. To show test mode with fake data, click **Test mode** at the top right.

## The story in one line

"AppFolio shows you 125 reports. This shows you the building: who is here, who is leaving, what is
not leased for next year, who owes, and what is broken. Every number is a click."

## Click by click

### 1. Dashboard (2 minutes)

- **Today · lease year 2026–27**: 69 of 72 units occupied, $205,625.00 monthly rent roll, 5 open
  work orders. Say: "These are AppFolio's own numbers, to the cent. We checked 15 of them."
- **Next lease year · 2027–28**: 40 of 64 apartments leased (22 new leases, 18 staying), 7 moving
  out and not re-rented, 17 undecided. Say: "AppFolio cannot show you this on one screen. It is
  December and this is where June stands."
- Point at **Undecided: 17**. "Their lease ends May 31, they have not given notice, nobody is
  signed. That is the list to phone." Question 2 in QUESTIONS_FOR_MANAGERS.md.
- Scroll to **Not yet leased for 2027–28** and **Open work orders**.

### 2. Properties → unit (1.5 minutes)

- Click **Occupied** (or **Properties** in the top bar). Three properties, 72 units, each with who
  lives there, when the lease ends, and a badge for next year (Staying, Leased, Out for signing,
  Open, Undecided).
- Click **N410**. One page: who lives here now (four people: two residents and their co-signers),
  next year's lease already signed with different people, the lease history back to 2021, the work
  orders for this unit, turnovers and inspections. "In AppFolio this is five screens."

### 3. Lease and residents (1.5 minutes)

- On N410 click **Open lease** on "Living here now". Dates, rent, deposit, whether the lease
  document is signed, the residents and **who co-signs for whom**.
- Scroll to **Ledger**: every charge and payment with a running balance. View only.
- Click a resident's name: their contact details and every lease they have been on.
- Top bar → **Residents**, search a surname: residents and co-signers in one list.

### 4. Rent roll and delinquency (1.5 minutes)

- Top bar → **Rent roll**: per property with totals. $205,625.00 rent, $228,280.00 market,
  $190,495.00 deposits: the same totals as AppFolio's rent roll report.
- Top bar → **Delinquency**. Four groups: residents now ($16,862.96 on 6 leases), former
  residents, future residents, commercial tenants.
- Read the amber note aloud: AppFolio's report says $34,020.96, and half of it belongs to people
  whose leases ended years ago but were never closed out there. "We found that in your data on the
  first night." Question 12.
- Click **Former residents**, then a row with the "Never closed in AppFolio" badge.

### 5. Maintenance (1 minute)

- Top bar → **Maintenance**: 5 open, urgent first; chips for every status; 946 in all.
- Click **New work order**, pick a unit, type a line, **Create work order**. Then set it to
  Completed and Save: it stamps today's date. (Do this in **Test mode** if you want the live
  numbers to stay at 5; a work order made in live mode stays in the local demo data.)
- **Vendors**: 40 vendors, with how many work orders each has had. Almost all are zero: the work is
  done in-house. Question 15.

### 6. Leasing (1.5 minutes)

- Top bar → **Leasing**. The vacancy board for 2027–28: Leased 40 of 64, Moving out and not
  re-rented 7, Undecided 17, Out for signing 2.
- Chips: **Moving out, not re-rented** ("these are the units to show"), **Undecided**, **New lease
  for next year** (with the new resident's name and "Out for signing" where the lease is not
  countersigned), **Staying**.
- **Applications** tab: roommates share a group number; a parent's application says whose
  co-signer they are. A manager can set the status in the row.
- **Showings** tab: 4 booked; the chart on the right shows that showings happen in August to
  October.

### 7. Turnover (1 minute)

- Top bar → **Turnover**. Summer 2027: 46 apartments moving out (some with nobody signed to
  follow), 24 leases moving in, $190,495.00 in deposits held.
- Click a row → the lease → **Deposit**: add a deduction ("Cleaning", 150.00). "To return" updates.
  Nothing is charged or refunded: it is a record. Remove it again with **Remove**.
- **Past summers and inspections** chip: units turned per year and average days.

### Close (30 seconds)

"What is here is what AppFolio's data could tell us. What is not here yet: taking payments, monthly
billing, emails to residents, a resident portal for maintenance requests, lease signing. Before we
build those we need your answers." Then go to QUESTIONS_FOR_MANAGERS.md.

## If something goes wrong in the room

- A page shows an error: go back to the dashboard (top bar → Dashboard) and carry on; note the page.
- The site does not load: check the terminal running `npm run dev`, and that `docker ps` lists
  `sai-re-db`.
- The sign-in page keeps reloading, or pages are very slow: stop the server, run `rm -rf .next` in
  the checkout, and start it again. (This happened once overnight after a test run was killed.)
- Do not run the tests (`npm run check`, `npm run test:e2e`) in this checkout while the demo server
  is running: the end-to-end tests start their own server in the same folder.
- Someone asks "is this live?": no. It is a copy of AppFolio's data from the night of 2026-12-06 on
  one laptop. AppFolio is unchanged and still the system of record.
