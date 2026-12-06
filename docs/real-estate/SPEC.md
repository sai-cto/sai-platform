# SA Real Estate module (`sare`): spec for the Monday demo

Module #2 of the SAI Console. It replaces AppFolio for Student Agencies Properties: the SA Building
Residences (64 student apartments at 409 College Ave), the SA Building commercial spaces and the 409
College Ave commercial tenants. 72 units in all, owned 100% by Student Agencies Properties, Inc.

This is a first cut built from AppFolio's data (research/appfolio/FEATURE_MAP.md) before anyone has
talked to the managers. It is meant to be shown, argued with and changed. Open questions are in
QUESTIONS_FOR_MANAGERS.md.

## Who uses it

| Console role | Called here | Can do |
|---|---|---|
| `business_admin` | **Real Estate Admin** (managers) | Everything in the module: all screens, money, leasing, maintenance, move-outs, settings. |
| `business_staff` | **Real Estate Staff** (desk and maintenance staff) | By default: properties and units, residents and leases (no money), maintenance (see and update work orders). A manager can switch on more per person. |

Executives and tech see everything read-only, as in every module.

## The year it is built around

The data shows one cycle, every year:

1. **June 1 / June 15 → May 31** leases (63 of 64 current apartments).
2. **August–October**: showings and applications for *next* June. By December most units already
   have a "future" lease signed (105 future residents today).
3. **May**: everybody moves out within days. 213 of 224 unit turns start in May: inspections,
   cleaning and repairs, deposit deductions.
4. **June**: move-ins.

The screens put that cycle first: the dashboard shows this lease year and next lease year side by
side, and "lease year" (e.g. 2026–27, June to May) is a first-class filter everywhere.

## Screens (built in this order)

1. **Dashboard**: occupancy now; next year's leasing (leased, moving out and not re-rented, undecided);
   delinquency (residential vs commercial); open work orders; leases ending in the next 90 days;
   move-ins and move-outs coming up. Every number links to the list behind it.
2. **Properties → units → unit**: each property's units with type, bed/bath, market rent, status
   now and for next year. Unit page: current lease and its residents and co-signers, next year's
   lease, lease history, work orders, turn history.
3. **Residents and leases**: search people (residents and co-signers). Lease page: unit, dates,
   rent, deposit, the residents and who co-signs for whom, ledger summary.
4. **Rent roll and ledgers**: rent roll by property with totals (matches AppFolio's rent roll);
   delinquency with aging; ledger per lease (charges, payments, running balance). View only: no
   payments are taken or recorded.
5. **Maintenance**: work orders with status, priority, type, unit, vendor and assignee; open
   queue first; create a work order, change status, assign. Vendors list.
6. **Leasing**: vacancy board for next lease year (unit, current lease end, re-rented or open,
   asking rent); applications by status with roommate groups and co-signers; showings.
7. **Turnover**: May move-outs and June move-ins on one board; deposits held per lease; move-out
   inspections and unit turns; deposit deductions recorded per lease (record only; no refunds sent).

## Entities (tables, all prefixed `sare_`)

| Table | What it is | Key fields |
|---|---|---|
| `sare_properties` | A building or site | name, kind (residential / commercial), address |
| `sare_units` | An apartment or commercial space | property, name, unit type, bedrooms, bathrooms, sqft, market rent, default deposit, is revenue |
| `sare_people` | A resident, co-signer or other occupant | first/last name, email, phone |
| `sare_leases` | AppFolio's "occupancy": one lease on one unit | unit, status (future, current, notice, past), lease year, start, end, move-in, move-out, rent, deposit, lease document (signed / out for signing / on file / none), countersigned on, still-current-in-AppFolio flag |
| `sare_lease_parties` | Who is on a lease | lease, person, role (resident, co-signer, occupant), is primary (holds the rent), rent share (optional), co-signs for (person), the person's own AppFolio status |
| `sare_ledger_entries` | Charges and receipts | lease, unit, person charged or paying, date, kind (charge / payment), account, description, amount, paid amount, payment type, reference |
| `sare_vendors` | Contractors | company, trade, phone, email, insurance expiry, do not use |
| `sare_work_orders` | Maintenance | number, unit or property, type (resident / internal / unit turn), priority, status, description, vendor, assignee, requested on, scheduled, completed on, amount |
| `sare_applications` | Rental applications | applicant, co-signer for, unit / unit type wanted, received, desired move-in, status, source, group ref |
| `sare_showings` | Tours | prospect, unit, time, status, source |
| `sare_inspections` | Move-in / move-out inspections | unit, name, status, date |
| `sare_unit_turns` | Summer turns | unit, move-out date, target days, turn end, billed |
| `sare_deposit_deductions` | Deductions from a deposit at move-out | lease, description, amount |

Imported rows carry `af_key` (a stable key built from the AppFolio export row) with a unique index per
business and mode, so the importer can be run again and lands on the same rows (BRSS uses `sf_id` the
same way).

## AppFolio → SAI field mapping

| AppFolio (report → column) | SAI |
|---|---|
| Unit Directory → Property Name | `sare_properties.name` |
| Unit Directory → Unit Name, Unit Type, Bedrooms, Bathrooms, Sqft, Market Rent, Default Deposit, Revenue, Rent Ready | `sare_units.*` |
| Tenant Directory → Tenant ("Last, First M.") | `sare_people.first_name`, `last_name` |
| Tenant Directory → Emails, Phone Numbers (first of each) | `sare_people.email`, `phone` |
| Tenant Directory → Status (Future / Current / Notice / Past / Evict) | `sare_leases.status` |
| Tenant Directory → Tenant Type (Financially Responsible / Co-signer / Other Occupant) | `sare_lease_parties.role` (resident / cosigner / occupant) |
| Tenant Directory → Lease From, Lease To, Move-in, Move-out, Rent, Deposit, Primary Tenant (people on one unit with the same lease from/to = one occupancy) | `sare_leases.start_date`, `end_date`, `move_in`, `move_out`, `rent_cents`, `deposit_cents`; `sare_lease_parties.is_primary` |
| Rent Roll → Lease From / Lease To, Rent, Deposit, Move-out (current occupancy) | `sare_leases.start_date`, `end_date`, `rent_cents`, `deposit_cents`, `move_out` |
| Lease History → Rent, Security Deposit, Move Out, Status, Countersigned Date (matched by unit + lease start + end) | rent and deposit of past leases; `sare_leases.signing`, `countersigned_on` |
| Charge Detail → Charge Date, Account Name, Charge Amount, Paid Amount, Charge Description, Unit | `sare_ledger_entries` (kind = charge) |
| Receivables Activity → Receipt Date, Receipt Amount, Payment Type, Remarks, Reference, Unit | `sare_ledger_entries` (kind = payment) |
| Delinquency → Amount Receivable, 0-30, 30+ | computed from ledger (shown beside AppFolio's figure while we migrate) |
| Work Order → Work Order Number, Type, Priority, Status, Job Description, Vendor, Unit, Created At, Scheduled Start/End, Completed On, Amount, Assigned User | `sare_work_orders.*` |
| Vendor Directory → Company Name, Vendor Trades, Phone, Email, Liability Insurance Expiration, Marked as do not use | `sare_vendors.*` |
| Rental Applications → Applicant(s), Received, Desired Move In, Status, Lead Source, Unit Name, Rental Application Group ID | `sare_applications.*` |
| Showings → Guest Card Name, Showing Unit, Showing Time, Status, Source | `sare_showings.*` |
| Inspection Detail → Inspection Name, Unit, Status, Inspection Date, Template Type | `sare_inspections.*` |
| Unit Turn Detail → Unit, Move Out Date, Turn End Date, Target / Total Days, Total Billed | `sare_unit_turns.*` |
| Security Deposit Funds Detail → Amount | checks `sare_leases.deposit_cents` |

Not imported on purpose: bank accounts, SSNs, card data (none were captured), applicants' income,
employer and landlord history, credit scores, pet details, vehicle details, owner distributions, GL
journal entries, payables.

## Out of scope tonight (and in the module's plannedScope)

Taking payments (Authorize.net, later, as in HHMC), sending emails or texts to residents, Maps, a
resident portal (maintenance requests and payments by residents), e-signing leases, accounting
(GL, payables, bank reconciliation, 1099s), owner statements.
