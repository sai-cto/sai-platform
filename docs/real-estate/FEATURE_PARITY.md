# AppFolio → SAI Real Estate: feature parity

"Built" means it works in the local demo on the imported AppFolio data. "Planned" means we expect to
build it after Monday's meeting confirms it is wanted. "Dropped" means we do not plan to rebuild it,
with the reason. The status of each built item is checked in PROGRESS.md.

| AppFolio feature | Ours | Why |
|---|---|---|
| Dashboard: occupancy, move-ins/outs, delinquency buckets, work orders by status | **Built** | Rebuilt around the June–May lease year: this year and next year side by side. |
| Dashboard: birthdays, insurance upsell, vendor payables, marketplace ads | Dropped | Noise for a 72-unit building. |
| Properties list and property page | **Built** | Fewer sections: only what a manager uses (units, occupancy, rent). |
| Unit page (current / past tenants, rental info) | **Built** | Adds next year's lease, work orders and turn history on the same page. |
| Tenants (occupancy page): tenants, co-signers, lease info, recurring charges, financials | **Built** | Lease page shows residents and who co-signs for whom. |
| Tenant contact, emergency contact, vehicles, animals | Planned | Contact is imported; the rest waits for the managers to say they use it. |
| Rent roll with totals | **Built** | Same numbers as AppFolio's rent roll (checked). |
| Tenant ledger | **Built** (view only) | Charges, receipts, running balance per lease. |
| Delinquency report with aging | **Built** | Residential and commercial apart (the commercial balances dwarf the residential ones). |
| Security deposits held | **Built** | Per lease; total checked against AppFolio. |
| Taking payments online (eCheck, card), FolioSpace portal | **Built**, switched off for real residents | The resident portal (`TENANT_PORTAL.md`), with payouts matched to the bank. Real payments need a Stripe account and the CTO's approval. 99% of units pay online today, so this is required before AppFolio can be switched off. |
| Recurring charges, late fees, utility reimbursement billing | **Built** (Billing; posting is by hand until switched on) | Rent on the 1st with proration, late fees, utility bill splits, one-off charges and credits, recurring extras (DECISIONS RE-30). The managers confirm the rules on Monday. Commercial recurring charges are entered per lease for now. |
| Work orders: list by status, create, assign, change status | **Built** | |
| Service requests from residents (portal) | Built, not open yet | Sent from the resident portal into Maintenance, with photos and messages. |
| Vendors directory | **Built** (list) | Only 6 work orders ever used a vendor. |
| Estimates, owner approval, purchase orders, labor, inventory, fixed assets, projects | Dropped (for now) | Unused in the data; SA owns the building, so there is no owner to approve. |
| Recurring work orders | Planned | Ask whether they are used (e.g. filters, inspections). |
| Inspections (move-in / move-out) | **Built** (list and per unit) | Checklists with photos planned. |
| Unit turns | **Built** | Summer turnover board. |
| Move-out: dates, deposit deductions, disposition letter | **Built** (deductions recorded, no letter sent) | Disposition letter needs emailing (later). |
| Vacancies (next year) | **Built** | Vacancy board by lease year. |
| Guest cards (prospects) | Planned | 1,845 imported later; showings and applications cover the demo. |
| Rental applications | **Built** (list, status, roommate groups, co-signers) | Screening and fee collection planned. |
| Showings | **Built** (list) | Self-scheduling planned. |
| Leases and e-signing (Out for Signing → Fully Executed) | Planned | Needs a document and e-signature decision (DocuSign is already connected to SAI's tools). |
| Adding leases, renewals, notice, move-in, move-out, roommate changes | **Built** | On the lease and unit pages. Leases also move from future to current to past by themselves (DECISIONS RE-38). |
| Accounting: GL, journal entries, bank accounts, payables, bank transfers, diagnostics | Dropped from this module | SAI's accounting system of record should own the books; this module feeds it. To decide with Finance. |
| Owner portal, owner statements, distributions, management fees | Dropped | One owner (SA). |
| Letters, forms, bulk email/text, texting inbox | Partly | Announcements and messages in the portal, with email once the mailbox is connected (`EMAIL.md`). No letters, forms or texts. |
| Realm-X AI assistant | Dropped | The console has its own search; revisit later. |
| Reports (~125) | Partly built | The dashboard and lists cover the reports the data shows in use; each list exports CSV later. |
| Renters insurance tracking | Planned | 74 of 88 tenants have no insurance on file: ask if it is required. |
| Audit log | **Built** (platform) | Every change goes to the console's activity log. |
