# AppFolio feature map (Student Agencies Properties)

Captured read-only on 2026-12-06 from the live AppFolio Property Manager account (signed in as the CTO
user). Only navigation, report filters, column pickers and "Export as CSV" were used. Nothing was
created, edited, sent or changed. Sixteen screenshots of the key screens (dashboard, property, unit, tenant, work orders, vacancies, applications,
renewals, receipts, inspections, unit turns, move-out, reports) are in `research/appfolio/screens/` and stay on
this machine (git-ignored: they show tenant names). Raw exports are in `data/appfolio-raw/` (git-ignored).

Counts below are what AppFolio showed on 2026-12-06.

## What the account holds

| Thing | Count | Source |
|---|---|---|
| Properties | 3: 409 College Ave (commercial tenants), SA Building Commercial (3 spaces, all vacant), SA Building Residences (64 apartments) | Property Directory, Rent Roll |
| Units | 72 (8 commercial, 64 residential) | Rent Roll "Total 72 Units" |
| Owners | 1 (Student Agencies Properties, Inc. owns all 3 properties 100%) | Owner Directory |
| Tenants and co-signers, all time | 943 people: 617 past, 140 current, 81 notice, 105 future; 534 financially responsible, 408 co-signers | Tenant Directory (all) |
| Lease history rows | 364 leases (5 for 2027–28 still "Pending": sent, not countersigned) | Lease History, 2010–2028 |
| Charges since 2015 | 9,112 | Charge Detail |
| Receipts since 2015 | 6,281 (eCheck 4,057, card 2,095, check 29) | Receivables Activity |
| Work orders, all time | 946 (869 completed, 72 canceled, 4 new, 1 waiting) | Work Order report |
| Vendors | 40 (only 6 work orders ever had a vendor) | Vendor Directory |
| Rental applications | 1,107 since 2020 (429 are co-signer applications) | Rental Applications |
| Guest cards | 1,845 | Guest Cards |
| Showings | 296 | Showings |
| Unit turns | 224 (213 start in May) | Unit Turn Detail |
| Inspections | 89 | Inspection Detail |

## Navigation (left sidebar)

- **Dashboard**: move-ins, move-outs, online payment adoption, notifications feed (birthdays, new service requests, new applications), leasing activity (guest cards, applications, online leases, upcoming expirations), portfolio summary by bedroom count, delinquency buckets (0–30, 31–60, 61+), work orders by status, renters insurance coverage, vendor payables.
- **Realm-X**: AppFolio's AI assistant (maintenance/leasing/accounting "actions", bulk email/text).
- **Calendar**: property calendar of activities.
- **Leasing**: Vacancies, Guest Cards, Rental Applications, Leases (e-sign: Out for Signing / Ready to Countersign / Printed), Renewals, Metrics (box score), Signals (marketplace).
- **Properties**: Properties, Corporate Entities.
- **People**: Tenants (`/occupancies`), Owners, Vendors.
- **Accounting**: Receivables, Payables, Financial Accounts, Journal Entries, Bank Transfers, GL Accounts, Diagnostics, Online Payments.
- **Maintenance**: Work Orders, Recurring Work Orders, Inspections, Unit Turns, Projects, Purchase Orders, Inventory, Fixed Assets, Maintenance Performer (upsell).
- **Reporting**: ~125 reports in groups (Accounting, Corporate Accounting, Diagnostic, Leasing, Maintenance, Owner, Property/Unit, Tax, Tenant, Transaction), Scheduled Reports, Metrics, Surveys.
- **Communication**: Letters (templates), Forms, Inbox (texting), Mentions.

## Screens, fields, statuses and actions

### Properties → property page
Sections: Property Information, Rental Information, Amenities, Units (Unit, BD/BA, Tenant, Status, Monthly Rent, Lease Start/End), Marketing Information, Application Template, Vacancy Posting Contact, Lease Settings (default new-lease / renewal / month-to-month templates, renewal settings), Owners and Financials, Distributions, Insurance, Management Fees, Additional Fees, Lease Fee, Renewal Fee, Late Fee Policy, Budgets, Keys, Maintenance Information, Fixed Assets, Property Groups, Statement Settings, Bank Accounts, Photos, Attachments, Notes, Audit Log.

### Unit page
Unit Information (BD/BA, sqft, unit type, market rent, default deposit), Tags, Non-Revenue status, Rental Information, Amenities, Current Tenants / Past Tenants / Hidden Tenants (Name, Type, Move In, Phone, Email), Marketing, Keys, Maintenance info, Resident-obligated utilities, Photos, Notes, Audit Log. Actions: create work order, advertise unit, charge tenants, retrieve work orders.

Unit directory fields: Unit Name, Market Rent, Default Deposit, Sqft, Bedrooms, Bathrooms, Tags, Revenue, Unit Type (e.g. "Premium Studio", "Standard 2 Bedroom (Floors 3-4)"), Rent Ready, Advertised Rent, Posted to Website/Internet, Ready for Showing On, Amenities, Utilities.

### Tenant (occupancy) page
One page per **occupancy** (a lease on a unit), not per person. Sections: Summary, Tenants, **Co-signers**, Past Tenants & Co-signers, Status, Tags, renters insurance, contact (phones, emails, addresses), Tenant Status, FolioSpace (portal) status, Electronic Cash Payments, Screening, Emergency Contact, Upcoming Activities, Utilities, Notes, Letters, **Recurring Charges**, Lease Information, Financials, Late Fee Policy, Animals, Vehicles, Audit Log, Attachments.
Tenant statuses: Future, Current, Notice, Past, Evict. Tenant types: Financially Responsible, Co-signer, Other Occupant.

### Leases, renewals
Lease documents list with e-sign states: Out for Signing, Ready to Countersign, Printed, Fully Executed. Renewals list: Property–Unit, Tenants, Expiration, Current Rent, New Rent, Status (Renewed, Did Not Renew, Month To Month, Pending, Canceled by User), Actions.

### Rent roll
Per unit: Unit, Tags, BD/BA, Tenant, Status (Current, Notice-Rented, Notice-Unrented, Vacant-Rented, Vacant-Unrented), Sqft, Market Rent, Rent, Deposit, Lease From/To, Move-in/Move-out, Past Due, NSF Count, Late Count, Additional Tenants, Recurring Charges. Totals per property and portfolio.

### Receivables, ledgers, deposits, delinquency
- Tenant Ledger (one occupancy at a time): Date, Payer, Description, Charges, Payments, Balance.
- Charge Detail: Charge Date, GL account, Charged to, Charge Amount, Paid Amount, Unit, Description, Receipt Type/Date.
- Receivables Activity (receipts): Payee, Status, Receipt Amount, Remarks, Reference, Receipt Date, Payment Type (eCheck, CC, Check, ACH …), portal activated.
- GL accounts in use for residents: Residential Rent Revenue, Utility Reimbursement Fee (monthly), Add'l Rental Fees, security deposits **one GL account per lease year** ('21-'22 … '25-'26 Security Deposits), Late Fee, Cleaning, Repairs and Damages; commercial: Base Rent, Add'l/CAM Rent.
- Delinquency: Unit, Name, Status, Amount Receivable, 0-30, 30+, Last Payment, Late Count, Delinquency Notes, In Collections, Payment Plan.
- Security Deposit Funds Detail: Unit, Tenant, Status, Move In/Out, Amount.

### Maintenance
- Work order list filters: All, Open, New, Assigned, Scheduled, Waiting, Estimate Requested, Estimated, Work Done, Ready to Bill, Completed, Completed No Need To Bill, Canceled; by assignee; saved filters; bulk create/assign/complete.
- Service request page: description, created on/by, priority, permission to enter, property/owner/resident panels, one or more work orders. Work order: job description, estimates (request vendor estimate, owner approval), vendor trade, vendor instructions, scheduling, resident availability, action log, next follow-up, assignee, labor, purchase orders, invoices, texts, emails, attachments, notes.
- Work order types: Resident (tenant requested), Internal, Unit Turn. Priorities: Urgent, Normal, Low.
- Recurring work orders, inspections (move-in / move-out templates; status NEW / DONE), unit turns (move-out date, turn end, target days, billed amounts), projects, purchase orders, inventory, fixed assets.

### Leasing pipeline
- Vacancies: units vacant or on notice with availability dates, advertised rent, posting status.
- Guest Cards (prospects): name, contact, interest received, last activity, status (Active, Inactive, Waitlisted, Application Completed, Cold), move-in preference, max rent, bed/bath preference, source (Website, Shared Application Link, Zumper …), assigned user.
- Rental Applications: applicants (co-signers are separate applications linked to the student: "Co-signer for …"), received, desired move-in, lead source, status (New, In Review, In Screening, Info Needed, Decision Pending, Pre-Approved, Approved, Denied, Canceled, Converting, Converted), screening, group id (roommates applying together share a Rental Application Group ID).
- Showings: guest card, unit, time, assigned user, status (Scheduled, Completed, Canceled, No Show …), type, source.

### Move-in / move-out
- Dashboard lists upcoming move-ins (future tenant, unit, lease status, portal, balance, insurance, utilities, move-in date) and move-outs.
- Move-out page: move-in and move-out dates, Dates and Proration, Forwarding Addresses, Charges and Credits (deposit deductions), disposition letter (emailed on completion), Notes, Attachments. Actions: Finish Move Out, Cancel Move Out.

### Communication and documents
Letters from templates, forms, two-way texting inbox, bulk email/text, notes with mentions, attachments on every record, tenant portal (FolioSpace: 94% activated), owner portal.

## What the data says about the student-rental hypotheses

| Hypothesis | Verdict | Evidence |
|---|---|---|
| Academic-year lease cycle | **Supported, but June–May, not Aug–May.** | 63 of 64 current residential leases run 06/01 or 06/15 → 05/31. Lease history: 286 leases start in June, 64 in August (older years). 323 end in May. |
| Early leasing season for next year | **Supported.** | 105 "Future" tenants already signed for June 2027 (in December 2026). Showings peak Sep (110), Aug (68), Oct (44). |
| Group/roommate leases | **Supported.** | Units hold up to 9 people across current and future occupancies; roommates share a Rental Application Group ID. |
| Per-person rent shares | **Not supported by the data.** | Rent is held on one financially responsible tenant per occupancy; the others show $0. Ask the managers whether roommates split rent and who pays. |
| Parent guarantors | **Supported.** | 408 of 943 people are co-signers; 429 of 1,107 applications are co-signer applications. |
| Summer turnover | **Supported.** | 213 of 224 unit turns start in May; inspections are move-in/move-out. |
| Maintenance from tenants, routed to staff/vendors | **Partly.** | 802 of 946 work orders are resident requests, but only 6 ever had a vendor and 948 rows have no assignee in AppFolio: the work is done in-house and tracked loosely. |
| Rent roll and delinquency at a glance | **Supported.** | AppFolio's Delinquency report shows $34,020.96 for the apartments (10 accounts), of which $17,158.00 belongs to 4 people on leases that ended in 2022–2024 and were never closed out. A further $903,738.94 sits with the 5 commercial tenants at 409 College Ave (several are SAI affiliates). |
| Owner statements for outside owners | **Not needed today.** | One owner: Student Agencies Properties owns all 3 properties. |
| Showings, applications and vacancies for next year | **Supported.** | For June 2027: 22 apartments on notice are re-rented, 7 are on notice and not re-rented, 17 end in May with no notice and no renewal, 18 have leases running through 2027–28. 3 commercial spaces are vacant. |
