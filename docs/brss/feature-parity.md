# BRSS feature parity: Salesforce → SAI Console

One row per capability BRSS managers and crews use in Salesforce today, with where it lives there, who uses it, and its status in the new BRSS module.

- **Built**: works the same way.
- **Built-differently**: the job can be done, in a different way (reason given).
- **Later-phase**: payments, email, SMS, Maps, customer website; the interface that stands in for it today is named.
- **Not needed**: Salesforce plumbing or a one-off (reason given).

★ = added or changed in Salesforce this semester (Oct–Dec 2026).

## Orders

| Capability | Where in Salesforce | Who uses it | Status | Notes |
|---|---|---|---|---|
| Order types, several per order: Storage, Ship to Home, Ship to Cornell, Supplies, Packing | Order.Type__c | Manager, crew | **Built** | Chosen on New order; shown as coloured tags everywhere. |
| Order status Open → Activated → Closed, or Cancelled | Order.Status | Manager | **Built** | Closing marks the items Delivered; cancelling cancels the open visits. Closed and cancelled orders refuse new charges. |
| Storage term (months) chosen at booking; picks the per-lb storage rate | Order.StorageTermInMonths__c, BRSS_StorageTermProduct__c | Manager | **Built** | Terms 1–8 months, standard and overweight rate per term, migrated. |
| ★ Storage effective date starts at pickup (first completed pickup), never overwritten | Order.Storage_Effective_Date__c, flow | Automatic | **Built** | Set when a pickup is completed by crew or manager. |
| Storage expiration = effective date + term | Order.Storage_Expiration_Date__c | Automatic, manager | **Built** | Stored on the order and recalculated when the term or start changes. The Salesforce field was not readable by the migration login, so migrated orders compute it from start + term. |
| Order location (free text for the whole order) | Order.Order_Location__c | Manager, crew | **Built** | Set on the order page or in the crew location step. |
| Warehouse notes (Mecklenburg, Lansing, Overflow, SAI Basement) | Order.Warehouse_Notes__c | Manager, crew | **Built** |  |
| Large items text | Order.Large_Items__c | Manager | **Built** |  |
| ★ Delivered to customer (date) | Order.DeliveredToCustomer__c | Crew, manager | **Built** | Crew "Delivered" button or manager edit; stops storage-end and overdue logic. |
| ★ Items discarded (date) | Order.ItemsDiscarded__c | Manager | **Built-differently** | Manager button "Items discarded" on the order. The customer-side "I don't need my items" button belongs to the customer website (later phase). |
| ★ Unpaid items count | Order.UnpaidItems__c roll-up | Automatic, manager | **Built** | Recounted on every line or payment change; drives the Unpaid orders list and dashboard. |
| ★ Test-order flag, excluded from reports | Order.Test_Order__c | Manager | **Built** | Also set by the importer for "BRSS-GOLIVE-TEST" / "SIM-TEST" markers. Lists hide tests unless "Show test orders" is on. |
| ★ Awaiting online payment hold | Order.AwaitingOnlinePayment__c | Automatic | **Later-phase** | Only meaningful with website checkout and a real card charge. |
| Order amounts: tax = (subtotal − discount) × 8%; total = subtotal + tax + tip − discount | Order.Tax__c, OrderTotal__c | Automatic | **Built** | Same formula in rules.ts; unit-tested with Salesforce numbers. |
| Campus category On-Campus / Off-Campus / Counter from the first visit | Order.Campus_Category__c, Counter__c | Automatic | **Built** |  |
| NetID copied to the order | Order.NetID__c, flow | Automatic | **Built** |  |
| Master item status: set one status on every item of the order | Order.Master_Article_Status__c | Manager | **Built** | "Set status on all items" on the order page. |
| Customer required on every order | Validation BRSS_CustomerExists | Automatic | **Built** | New order picks an existing customer or creates one. |
| Order owner, price book, record types (Default/Express) | Trigger, record types | Automatic | **Not needed** | Salesforce plumbing; the console has one price list and no record owners. |
| Pre-Arrival flag | Order.Prearrival__c | Manager | **Built** | Flag on the order; Pre-Arrival orders are left out of storage-end logic. |
| Ship to Cornell fields: number of packages, per-box Cornell account and sender zip | Order.ShipToCornellNumPackages__c, OrderArticle__c | Manager, crew | **Built** |  |
| ★ One-off bulk "mark past storage orders delivered" | BRSS_MarkPastStorageDelivered | CTO | **Not needed** | Already run in Salesforce; the result arrives with the migrated data. |
| Activity history on an order | Field history, feed | Manager | **Built-differently** | Every create/edit/archive on orders, visits, items, lines and payments is written to the console activity log and shown on the order page. |

## Appointments

| Capability | Where in Salesforce | Who uses it | Status | Notes |
|---|---|---|---|---|
| Types: Pickup, Delivery, Supplies, Packing; many per order | Appointment__c.Type__c | All | **Built** |  |
| ★ Status flow Unconfirmed → Confirmed → Truck En Route → Completed / Cancelled / No Show | Appointment__c.Status__c | Manager, crew | **Built** | Salesforce had no enforced flow; here closed visits cannot be reopened by crew. |
| Five 2-hour windows (9–11, 11–1, 1–3, 3–5, 5–7), New York time | Appointment__c.Time__c | All | **Built** |  |
| Blocked dates: range, all day or windows, all or chosen buildings | ApptNonavailability__c | Manager | **Built-differently** | Salesforce only greyed the website calendar. Now refused on the server, with a manager-only "Book anyway". |
| Minimum notice (2 days) | HS.BlockedNextDaysForAppointment__c | Manager | **Built-differently** | Same: enforced on the server with a manager override; a setting. |
| ★ Delivery must be after pickup (storage orders only), both directions | BRSS_AppointmentDateRules | Automatic | **Built** | Same message wording as Salesforce. |
| ★ Delivery calendar greys days up to the pickup | Booking form | Customer | **Later-phase** | Customer website. Staff get the server-side refusal above. |
| ★ Reschedule: free outside 48 h, $25 + tax inside | BRSS_EditAppointment, LateChangeService | Manager | **Built-differently** | Done by a manager for the customer; the fee is added as an unpaid line (manager may waive). Charging the saved card comes with payments. |
| ★ Cancel: free outside 48 h, $65 + tax inside; last open visit on an open order cancels the order | Same | Manager | **Built-differently** | Same as above; with a late fee the order stays open so the fee can be collected. |
| "Cancel order" by the customer | BRSS_OrderDetails | Customer | **Later-phase** | Customer website. Managers cancel from the order page today. |
| Place: Region → Building; room; address for off-campus | Appointment__c.Region__c, Building__c | Manager | **Built** | Same region and building lists, including this semester's sorority renames. |
| ★ Ithaca College / Other Address need a street address | BRSS_RegionUtils | Manager | **Built** |  |
| ★ Contact on the visit: name, email, phone, NetID, class year, notes | Appointment__c fields | Manager, crew | **Built** |  |
| Item estimates (boxes, non-boxed, bucket) and packing estimate | Appointment__c.Estimated* | Manager | **Built** |  |
| ★ "Booked online: N boxes, M non-boxed items." note | BRSS_CreateComplexOrderController | Automatic | **Built** | Written from the estimates when a visit is booked; never added twice. |
| Truck and crew assignment | Truck__c, Appointment__c.Truck__c, Field_Rep_1..5__c | Manager | **Built-differently** | Trucks are a settings list. Managers put one or more people (console accounts) on each visit, on the appointment page; crew see a visit only when they are on it. |
| ★ "Stored at" on delivery visits (warehouse + order location) | Appointment__c.StoredAt__c | Manager, crew | **Built** | Shown on the calendar, the delivery report and the crew delivery screen. |
| ★ Last reminder sent / type | Appointment__c.LastReminderSent__c | Manager | **Built** | Migrated and shown; new values will be written when reminder sending is switched on (later phase). |
| ★ Cancelled or missed delivery reopens delivery booking | BRSS_StorageEndService | Automatic | **Built** | A delivery counts only while it is not cancelled or no-show. |
| Per-visit text-reminder opt-in | Appointment__c.TextReminders__c | Customer | **Later-phase** | With SMS. The field was not readable by the migration login. |

## Items

| Capability | Where in Salesforce | Who uses it | Status | Notes |
|---|---|---|---|---|
| Item types Standard Box, Flat Rate Box, Non-boxed; one record per physical item, item number | Article__c, OrderArticle__c | Crew, manager | **Built** |  |
| Standard box weight and size; billable weight = round-up of max(weight, L×W×H ÷ divisor) | Article__c.BillableWeight__c | Crew | **Built-differently** | Divisor 139 (what Salesforce pricing used; the old screen showed 166) is now a setting. 1–150 lb enforced. |
| Flat-rate boxes (Big Red Box, Small Red Box) | Crew screen, products | Crew | **Built** |  |
| Non-boxed items from the product list, with description | Product2.NonBoxedItem__c | Crew | **Built** |  |
| ★ Non-boxed "Other": one flat price, never × term | Article__c.OtherStoragePrice__c | Crew | **Built** | Unit-tested. |
| ★ Quantity 1–50 of identical items | BRSS_OP_ArticlesManager | Crew | **Built** | Same message "Quantity must be a whole number from 1 to 50." |
| Item status (8 values) | Article__c.Status__c | Crew, manager | **Built** |  |
| Warehouse / Section / Row / Pallet per item | Article__c location fields | Crew, manager | **Built** | Pickers in the crew app; bulk "set location" for a manager. |
| Order-line warehouse + location text | OrderItem.Warehouse__c, Location__c | Manager | **Not needed** | Duplicate of the item and order location; migrated values are kept on the order. |
| ★ Missing-location flags on delivery; "NO LOCATION RECORDED" | BRSS_OrderProcessingCtrl.StorageInfo | Crew, manager | **Built** | Also a dashboard tile and an Items filter. |
| ★ Extra insurance stored per item | Article__c.AdditionalInsurance__c | Automatic | **Built** | Kept per item; the order holds the booked cover. |
| Email when a box is over 70 lb | Workflow | Automatic | **Later-phase** | With emails. Overweight boxes are priced at the overweight rate today. |
| Re-add a customer's earlier items to a new order ("Historical Articles") | Crew screen | Crew | **Built** | On a pickup, "Returning customer: N item(s) from earlier orders" lets the crew tick items to store again; they are linked to the new order, their old location is cleared and they are charged for the new term. |

## Pricing and fees

| Capability | Where in Salesforce | Who uses it | Status | Notes |
|---|---|---|---|---|
| Standard box storage = billable weight × term rate; overweight rate from 70 lb | BRSS_OrderItemUtils | Automatic | **Built** |  |
| Flat-rate boxes and listed items = monthly price × months | Price book | Automatic | **Built** |  |
| Sales tax 8% on every charge; tip and $1 authorization untaxed | HS.TaxPercentage__c, BRSS_AmountInfo | Automatic | **Built** | One rate on subtotal − discount, exactly as Salesforce. |
| ★ Peak fee $25, May 8–22, once per order; only a manager removes it | HS.PeakFee* | Automatic | **Built** |  |
| ★ Packing $125/h, $175/h in peak months; under 1 h = 1 h, then up to the next half hour | HS.PackingProductId* | Crew | **Built** |  |
| ★ Late reschedule $25 / late cancel $65 inside 48 h | HS.Late*ProductId__c | Automatic | **Built** | Fee prices live on the price list. |
| ★ No-show fee $65 | HS.NoShowProductId__c | Crew | **Built** | Added as an unpaid line; card charge later phase. |
| ★ Insurance: $100/item included; extra in $100 steps at $10 each up to $2,000/item; charged once per order | HS.MaxInsurancePerItem__c, Order.InsurancePrepaidItems__c | Manager | **Built** | Chosen on New order. Crew cannot sell it, as in Salesforce. |
| Overweight $35 a term, oversize $50 a term, shrink-wrap $10, 2-person item $15, returned check $20 | No products in Salesforce (old Misc items only) | Crew, manager | **Built-differently** | Added as fee products on the price list that crew or managers add by hand; prices editable. |
| Free-form line and supply products | Crew screen | Crew, manager | **Built** |  |
| Discount ($ or %); non-managers capped (40%) | HS.MaxDiscountByNonAdmin__c | Crew, manager | **Built** |  |
| ★ Suggested tip 12% of the pre-discount subtotal, changeable down to $0 | HS.MinTipPercent__c | Crew | **Built** |  |
| ★ Overdue storage fee = total paid ÷ 4 a month after 14 grace days; 3-month hold | BRSS_StorageEndService | Automatic | **Built-differently** | Rules and the Storage ending report are built; the switch exists and is OFF, and nothing is charged automatically. |
| ★ Supplies: $20 minimum including the $15 delivery fee; Bubble Wrap $7.69 | BRSS_CreateSupplyOrderController | Manager | **Built** |  |
| Pre-Arrival $50 / $75 | Product | Manager | **Built** | Products on the price list. |
| Returned check, cash, check payments | — | Manager | **Built-differently** | "Record payment" takes card, cash, check or other. |

## Shipping

| Capability | Where in Salesforce | Who uses it | Status | Notes |
|---|---|---|---|---|
| Ship-home address on the order | Order.ShipHome*__c | Manager | **Built** |  |
| ★ FedEx zone from zip: 5-digit, then 3-digit, ZIP+4 accepted | BRSS_OrderZipZone | Automatic | **Built** | 136 zip rows migrated. |
| ★ Warning when no zone is found | Order.ShipHomeZoneWarning__c | Manager | **Built** | Manager can type the zone. |
| Price per box = zone × billable weight, separate Home and Cornell rates | ZoneWeight__c | Automatic | **Built** | 1,050 rates migrated; editable. |
| ★ Never $0 shipping for a box | BRSS_OP_OrderItemsManager | Crew | **Built** | The crew cannot reach payment until the zone or rate is fixed. |
| Customer ships stored items home / extends storage online | BRSS_ShipHomeStoredArticlesCtrl, BRSS_ExtendStorageController | Customer | **Later-phase** | Customer website. A manager can change the term or add Ship to Home on the order. |
| Internal "shipping request" and "print labels" emails | Workflows | Automatic | **Later-phase** | With emails. |

## Crew flow

| Capability | Where in Salesforce | Who uses it | Status | Notes |
|---|---|---|---|---|
| Today's visits on a phone | Appointment list view + SF1 page | Crew | **Built-differently** | The crew's own app, /field/brss, with its own sign-in: "My visits" shows only today's visits the crew member is on, then the ones coming up. Each person signs in as themselves (no shared truck login). docs/brss/field-crew.md. |
| Process pickup step by step: items → charges → payment | BRSS_SF1_OrderProcessing | Crew | **Built** | Items, Locations, Charges, Payment, Done. |
| ★ Mandatory packing question | Crew screen step 2 | Crew | **Built** | Same wording. |
| Add fees, supplies, free-form lines; remove unpaid lines | Crew screen | Crew | **Built** |  |
| "Complete" without payment leaves lines unpaid | completeWithoutPayment | Crew | **Built** |  |
| Payment step | BRSS_Form_Payment + Stripe | Crew | **Built-differently** | Record-only: saves amount, method and reference, marked "payment processing comes in a later phase". A one-time key makes retries on a weak connection safe. |
| ★ No-show button | markNoShow | Crew | **Built** |  |
| ★ Delivery visit: "Stored at" panel and Delivered button | markDelivered | Crew | **Built** |  |
| ★ Visit locks after payment or Complete; managers can still open it | isLockedForCrew | Crew, manager | **Built** | Same message. |
| Ship-to-Cornell intake per box | Crew screen | Crew | **Built** |  |
| Truck En Route | Status edit | Crew | **Built** | One tap; saves a "truck en route" message to the outbox. |
| Report a problem from the phone | — | Crew | **Built-differently** | New: goes to the issue log. |

## Manager tools

| Capability | Where in Salesforce | Who uses it | Status | Notes |
|---|---|---|---|---|
| ★ Appointment calendar by week and time window | BRSS_AppointmentCalendar | Manager | **Built** | Adds per-window counts for capacity. |
| ★ Deliveries by dorm | Report | Manager | **Built** | Date range, CSV export. |
| ★ Housing import (Cornell August list) | brssHousingImport | Manager | **Built** | Paste, preview, apply. |
| ★ How customers found us | Report | Manager | **Built** |  |
| ★ Unpaid orders | List view | Manager | **Built** |  |
| ★ Reminders sent | Report | Manager | **Built** | Shows migrated reminders and the outbox. |
| ★ Error and issue log | BRSS_ErrorLog__c | Manager | **Built** | 742 migrated rows plus new crew reports; resolve/reopen. |
| ★ Daily error digest email | BRSS_ErrorDigestJob | Automatic | **Later-phase** | With emails (it was never scheduled in Salesforce). |
| ★ Campus move requests | No object; website text only | Manager | **Built-differently** | New tracker: contact, from/to, date, quote, status. |
| ★ Storage-end and overdue logic | BRSS_StorageEndJob | Manager | **Built-differently** | Storage ending report lists notice-due, grace and overdue orders with the fee that would apply. Switch OFF; no automatic email or charge. |
| ★ Receipt preview | BRSS_ReceiptPreview | Manager | **Built-differently** | Every recorded payment emails the receipt; it can be read in Emails. |
| Refund fields on a payment | Payment__c.Refunded__c | Manager | **Built** | Record-only. |
| Dashboard | Home dashboard (production only) | Manager | **Built-differently** | Today and this week, unconfirmed visits, unpaid balances, items missing locations, new move requests. |
| Search by name, email, phone, order number, dorm | Global search | Manager | **Built** |  |
| CSV export of lists and reports | Report export | Manager | **Built** | Admin only; each export is logged. |
| Website content: FAQ, About | FAQ__c, About_Us__c | Manager | **Built-differently** | Migrated and kept for the future website; not edited daily. |
| Jobs page records, contact-form Cases, Leads | Employment__c, Case, Lead | Manager | **Not needed** | Website back-office, not part of daily BRSS operations; return with the customer website if wanted. |
| Production-only dashboard reports ("Order Comparison" …) | Production reports | Manager | **Built-differently** | Replaced by Paid by year and the list filters; anything else can be built from CSV exports. |

## Customers

| Capability | Where in Salesforce | Who uses it | Status | Notes |
|---|---|---|---|---|
| Customer account details | User / Contact / Account | Manager | **Built** | Console customer record plus a BRSS profile. |
| ★ Class year | User.Graduation_Year__c | Manager | **Built** |  |
| ★ Major | User.Department | Manager | **Built** |  |
| College, Cornell affiliation | User.College__c | Manager | **Built** | Includes Dyson and Brooks. |
| How found us | User.Referrer__c | Manager | **Built** |  |
| ★ SMS marketing opt-in only, with consent date and source | User.SMS_Marketing_Consent__c | Manager | **Built** | Never ticked by default; ticking stamps date, source and phone. |
| Order history | Related lists | Manager, crew | **Built** | Crew see it only for the customer of today's visit. |
| Stripe customer reference, card last 4 | User.StripeId__c, Payment__c | Automatic | **Built** | References only; never a card number. User.StripeId__c was not readable by the migration login (re-sync item). |
| Sign-up, log in, password, account settings | BRSS_SelfRegistration, BRSS_Login … | Customer | **Later-phase** | Customer website. |

## Settings

| Capability | Where in Salesforce | Who uses it | Status | Notes |
|---|---|---|---|---|
| ★ Feature switches | HS.Send*__c, ChargeOverdueStorage__c | Admin | **Built** | Migrated; Charge overdue storage forced OFF. |
| Numbers: tax, notice, late hours, tip, insurance limits, grace days, discount cap, peak dates, packing peak months | HS fields | Admin | **Built-differently** | One row per setting, edited on the Settings screen with validation. |
| Fee products | HS.*ProductId__c | Admin | **Built-differently** | A product carries its role (peak fee, no-show …); prices on the price list. |
| Alert addresses | HS fields | Admin | **Built** | Manager alert address kept as a setting. |
| Twilio and Stripe credentials | HS, named credentials | CTO | **Later-phase** | Never migrated or stored; come with SMS and payments. |
| ★ Editable email wording | Email templates, labels | Manager | **Later-phase** | With emails; templates are in code for now. |
| ★ Scheduled jobs (reminders, storage end, digest) | Apex schedulers | Automatic | **Later-phase** | With emails and payments; nothing runs on a timer today. |
| Price list, zip zones, zone rates, trucks, blocked dates | Products, ZipZone__c, ZoneWeight__c, Truck__c | Admin | **Built** |  |
| Profiles and permission sets | Profiles | CTO | **Built-differently** | Two roles enforced on the server: BRSS Admin (everything), BRSS Staff (today's visits only). |

## Payments, email, SMS, Maps, customer website (later phase)

| Capability | Where in Salesforce | Who uses it | Status | Notes |
|---|---|---|---|---|
| Card payments (Stripe today, Authorize.net planned), saved cards, $1 authorization | BRSS_PaymentManager | Customer, crew | **Later-phase** | Interface now: "Record payment" saves what was paid and how. Migrated payments keep amount, date, type and reference IDs. |
| ★ Billing address validation; test-system charge guard | BRSS_BillingAddress, BRSS_StripeChargeManager | Automatic | **Later-phase** | Belongs to the payment gateway. |
| ★ Itemised receipts | Payment__c.ReceiptItems__c | Customer | **Built-differently** | Each recorded payment snapshots its lines, subtotal, discount, tax and tip; the receipt is emailed (Emails). |
| ★ Customer emails (order received, confirmations, calendar invites, reminders, storage end, receipts): 24 emails | Workflows, BRSS_* services | Customer | **Built** | Sent from brss@ through Microsoft 365, to the test inbox (marked [TEST]) until Jai switches customers on. Managers see, change, skip and write emails in Emails. Calendar invites and the same-day reminder are not built; the full list is in docs/brss/emails.md. |
| ★ URGENT manager emails for late changes and no-shows | BRSS_LateChangeService | Manager | **Later-phase** | Saved to the outbox; the dashboard and activity log show the event. |
| ★ Text reminders (Twilio) | BRSS_TextMessages | Customer | **Later-phase** | Switch exists, OFF. |
| Google Maps / route planning | — | Crew | **Later-phase** | Addresses are plain text today. |
| ★ Website orders into the console | Booking wizard → Order | Manager | **Built-differently** | The website can send each booking to a review list (Website orders) where a manager makes the order or turns it down. Off until managers approve it; the website is unchanged today. What the website needs: docs/brss/website-orders.md. |
| ★ Customer booking website (public pages, booking wizard, My Orders, extend, deliver, ship home, Pre-Arrival, Privacy/Terms) | Experience Cloud pages | Customer | **Later-phase** | Stays on Salesforce until rebuilt; staff can enter every booking by hand. |
| ★ Automated test suite | Apex tests, Playwright | CTO | **Built-differently** | Replaced by this module's unit and end-to-end tests. |

## Summary

| Area | Built | Built-differently | Later-phase | Not needed |
|---|---|---|---|---|
| Orders | 18 | 2 | 1 | 2 |
| Appointments | 12 | 5 | 3 | 0 |
| Items | 10 | 1 | 1 | 1 |
| Pricing and fees | 13 | 3 | 0 | 0 |
| Shipping | 5 | 0 | 2 | 0 |
| Crew flow | 9 | 3 | 0 | 0 |
| Manager tools | 10 | 6 | 1 | 1 |
| Customers | 8 | 0 | 1 | 0 |
| Settings | 3 | 3 | 3 | 0 |
| Payments, email, SMS, Maps, customer website (later phase) | 1 | 3 | 6 | 0 |
| **Total (137)** | **89** | **26** | **18** | **4** |

62 rows are marked ★ (this semester's work).

Every daily manager and crew capability is Built or Built-differently. Everything Later-phase is payments, email, SMS, Maps or the customer website (or a scheduled job that sends email).
