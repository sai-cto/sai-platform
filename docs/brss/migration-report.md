# BRSS data migration report

Salesforce production was read on **2026-12-06** with read-only queries (nothing was changed there). The importer (`scripts/brss-import/index.ts`) loaded the exports into the local database's BRSS live data; this report (`scripts/brss-import/report.ts`) compares the two. Both can be run again at any time: a re-run updates rows, it never duplicates them.

No customer details appear here: only counts, money totals, Salesforce ids and order numbers.

## 1. Record counts: Salesforce and the new database

| Object | Salesforce count | In the export | In the new database | Left out (section 4) | Unexplained gap | Table |
| --- | --- | --- | --- | --- | --- | --- |
| Customers (User) | 15,459 | 15,459 | 15,433 | 26 | none | `customers` |
| Orders (Order) | 18,638 | 18,638 | 18,638 | 0 | none | `brss_orders` |
| Appointments (Appointment__c) | 23,243 | 23,243 | 23,242 | 1 | none | `brss_appointments` |
| Items (Article__c) | 69,613 | 69,613 | 69,613 | 0 | none | `brss_articles` |
| Items on orders (OrderArticle__c) | 61,068 | 61,068 | 61,068 | 0 | none | `brss_order_articles` |
| Order lines (OrderItem) | 82,772 | 82,772 | 82,772 | 0 | none | `brss_order_items` |
| Payment records (Payment__c) | 30,603 | 30,603 | 30,603 | 0 | none | `brss_payments` |
| Products (Product2) | 105 | 105 | 105 | 0 | none | `brss_products` |
| Storage term products | 16 | 16 | 16 | 0 | none | `brss_storage_term_products` |
| Zip zones (ZipZone__c) | 136 | 136 | 136 | 0 | none | `brss_zip_zones` |
| Zone weights (ZoneWeight__c) | 1,050 | 1,050 | 1,050 | 0 | none | `brss_zone_rates` |
| Blocked dates (ApptNonavailability__c) | 1,945 | 1,945 | 1,945 | 0 | none | `brss_blocked_dates` |
| Trucks (Truck__c) | 20 | 20 | 20 | 0 | none | `brss_trucks` |
| Error log (BRSS_ErrorLog__c) | 742 | 742 | 742 | 0 | none | `brss_issues` |
| FAQ + About (FAQ__c, About_Us__c) | 28 | 28 | 28 | 0 | none | `brss_content` |

**Every Salesforce record is either in the new database or listed with its reason in section 4. No unexplained gaps.**

"Salesforce count" is `SELECT COUNT()` run in Salesforce on the export day (item, item-on-order and order-line counts are the export's own record counts, which were checked against `COUNT()` when exported). The price of each product is its entry in the standard price book (104 entries for 105 products; the one product without an entry is priced $0 and listed in section 4).

Also in the new database, with no Salesforce record behind them: 6 fee products the business charges that had no product in Salesforce (overweight, oversize, shrink-wrap, 2-person item, returned check, no-show), and 26 settings (the values of Salesforce's BRSS settings on the export day, with "charge for overdue storage" switched OFF; the secrets kept in that Salesforce record were never read).

### Orders by status

| Status | Salesforce | New database | Match |
| --- | --- | --- | --- |
| Open (+ 1 "NonActivated") | 1,784 | 1,784 | yes |
| Activated | 62 | 62 | yes |
| Closed | 15,088 | 15,088 | yes |
| Cancelled | 1,704 | 1,704 | yes |

### Appointments by type

| Type | Salesforce | New database | Match |
| --- | --- | --- | --- |
| Pickup | 12,397 | 12,397 | yes |
| Delivery | 6,518 | 6,518 | yes |
| Supplies | 4,215 | 4,215 | yes |
| Packing | 112 | 112 | yes |

(1 appointment has no type in Salesforce and is left out: section 4.)

## 2. Paid totals per year

Money received = payment records of type Charge. "Authorize" records are the old system's $1 card checks (never money) and "0-Amount" records are $0 checkouts; both are imported as records and never counted as paid.

| Year | Charges (SF) | Charges (new) | Charged (SF) | Charged (new) | Difference | Refunded (new) | Authorize SF / new | $0 SF / new |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2016 | 1,652 | 1,652 | $272,638.33 | $272,638.33 | $0.00 | $3.39 | 1,292 / 1,292 | 100 / 100 |
| 2017 | 1,701 | 1,701 | $340,953.99 | $340,953.99 | $0.00 | $36.00 | 1,313 / 1,313 | 32 / 32 |
| 2018 | 2,070 | 2,070 | $379,149.87 | $379,149.87 | $0.00 | $0.00 | 1,605 / 1,605 | 23 / 23 |
| 2019 | 1,451 | 1,451 | $334,189.06 | $334,189.06 | $0.00 | $0.00 | 1,073 / 1,073 | 6 / 6 |
| 2020 | 156 | 156 | $35,440.17 | $35,440.17 | $0.00 | $0.00 | 241 / 241 | 27 / 27 |
| 2021 | 1,551 | 1,551 | $347,488.43 | $347,488.43 | $0.00 | $0.00 | 1,179 / 1,179 | 7 / 7 |
| 2022 | 1,910 | 1,910 | $452,366.65 | $452,366.65 | $0.00 | $0.00 | 1,590 / 1,590 | 3 / 3 |
| 2023 | 1,396 | 1,396 | $385,682.93 | $385,682.93 | $0.00 | $0.00 | 1,223 / 1,223 | 7 / 7 |
| 2024 | 1,500 | 1,500 | $430,934.10 | $430,934.10 | $0.00 | $0.00 | 1,175 / 1,175 | 2 / 2 |
| 2025 | 1,599 | 1,599 | $478,669.52 | $478,669.52 | $0.00 | $59.40 | 1,347 / 1,347 | 3 / 3 |
| 2026 | 1,787 | 1,787 | $548,293.48 | $548,293.48 | $0.00 | $228.61 | 1,573 / 1,573 | 9 / 9 |
| **All years** |  |  | **$4,005,806.53** | **$4,005,806.53** | **$0.00** | $327.40 |  |  |

**Every year matches to the cent, and so does the number of payment records of each type.**

Refunds: Salesforce marks 4 payment records as refunded (`a0F610000039Fk8EAE`, `a0F6100000BiwLDEAZ`, `a0FPo00000O8EpaMAF`, `a0FPo00000XYAefMAH`). 1 of them carries a refund amount; for the others Salesforce recorded no amount, so they are imported as refunded in full. An order's "paid" total in the new app is its charges minus these refunds. Years are by the UTC date of the payment, as Salesforce reported them.

## 3. Twenty random orders, field by field

Picked with a fixed random seed (20261206) from all imported orders, so a re-run checks the same orders. "Salesforce" is the value in the export; "New" is the value read back from the database.

| Salesforce id | Order number | Fields checked | Result |
| --- | --- | --- | --- |
| `8014N000003NV1qQAG` | 00007218 | 26 | all match |
| `8014N000003NWNxQAO` | 00007365 | 26 | all match |
| `8014N0000092XGsQAM` | 00012582 | 26 | all match |
| `8014N0000092jbIQAQ` | 00012635 | 26 | all match |
| `8014N0000098rooQAA` | 00010580 | 26 | all match |
| `80161000000Ye2yAAC` | 00002005 | 26 | all match |
| `80161000000tVuQAAU` | 00001272 | 26 | all match |
| `80161000000tdVAAAY` | 00001496 | 26 | all match |
| `801610000010s8gAAA` | 00002766 | 26 | all match |
| `80161000001s6CkAAI` | 00003905 | 26 | all match |
| `80161000002JqeLAAS` | 00005539 | 26 | all match |
| `80161000002JrrkAAC` | 00005697 | 26 | all match |
| `80161000002KYPVAA4` | 00006278 | 26 | all match |
| `80161000002RwMOAA0` | 00006565 | 26 | all match |
| `801Po00000ByWmjIAF` | 00014815 | 26 | all match |
| `801Po00000ByhF4IAJ` | 00014816 | 26 | all match |
| `801Po00000ChaKfIAJ` | 00015073 | 26 | all match |
| `801Po00000fbOwgIAE` | 00016231 | 26 | all match |
| `801Po00000k2ImLIAU` | 00016259 | 26 | all match |
| `801Po00001j4x77IAA` | 00018946 | 26 | all match |

**520 fields checked on 20 orders: all match.** Each order's fields (open to read):

<details><summary>Order 00007218 (<code>8014N000003NV1qQAG</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00007218 | 00007218 | yes |
| Status | Closed | closed | yes |
| Types | Storage | storage | yes |
| Order date | 2019-05-05 | 2019-05-05 | yes |
| Storage term (months) | 2 | 2 | yes |
| Storage effective date | 2019-05-17 | 2019-05-17 | yes |
| Delivered to customer | 2019-07-17 | 2019-07-17 | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | On-Campus | On-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | true | true | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $167.65 | $167.65 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $13.41 | $13.41 | yes |
| Tip | $20.00 | $20.00 | yes |
| Order total | $201.06 | $201.06 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 9 | 9 | yes |
| Items on the order | 9 | 9 | yes |
| Appointments | 2 | 2 | yes |
| Payment records | 2 | 2 | yes |

</details>

<details><summary>Order 00007365 (<code>8014N000003NWNxQAO</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00007365 | 00007365 | yes |
| Status | Closed | closed | yes |
| Types | Storage | storage | yes |
| Order date | 2019-05-08 | 2019-05-08 | yes |
| Storage term (months) | 4 | 4 | yes |
| Storage effective date | 2019-05-19 | 2019-05-19 | yes |
| Delivered to customer | 2019-09-19 | 2019-09-19 | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | On-Campus | On-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | true | true | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $469.24 | $469.24 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $37.54 | $37.54 | yes |
| Tip | $93.85 | $93.85 | yes |
| Order total | $600.63 | $600.63 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 13 | 13 | yes |
| Items on the order | 12 | 12 | yes |
| Appointments | 2 | 2 | yes |
| Payment records | 2 | 2 | yes |

</details>

<details><summary>Order 00012582 (<code>8014N0000092XGsQAM</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00012582 | 00012582 | yes |
| Status | Closed | closed | yes |
| Types | Supplies | supplies | yes |
| Order date | 2022-06-24 | 2022-06-24 | yes |
| Storage term (months) | — | — | yes |
| Storage effective date | — | — | yes |
| Delivered to customer | — | — | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | Off-Campus | Off-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | false | false | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $43.00 | $43.00 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $3.44 | $3.44 | yes |
| Tip | $0.00 | $0.00 | yes |
| Order total | $46.44 | $46.44 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 3 | 3 | yes |
| Items on the order | 0 | 0 | yes |
| Appointments | 1 | 1 | yes |
| Payment records | 1 | 1 | yes |

</details>

<details><summary>Order 00012635 (<code>8014N0000092jbIQAQ</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00012635 | 00012635 | yes |
| Status | Closed | closed | yes |
| Types | Ship to Home | ship_to_home | yes |
| Order date | 2022-08-02 | 2022-08-02 | yes |
| Storage term (months) | — | — | yes |
| Storage effective date | — | — | yes |
| Delivered to customer | — | — | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | Off-Campus | Off-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | false | false | yes |
| Test order | false | false | yes |
| Ship-home zip | 14850 | 14850 | yes |
| Ship-home zone | 2 | 2 | yes |
| Subtotal | $0.00 | $0.00 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $0.00 | $0.00 | yes |
| Tip | $0.00 | $0.00 | yes |
| Order total | $0.00 | $0.00 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 0 | 0 | yes |
| Items on the order | 0 | 0 | yes |
| Appointments | 1 | 1 | yes |
| Payment records | 1 | 1 | yes |

</details>

<details><summary>Order 00010580 (<code>8014N0000098rooQAA</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00010580 | 00010580 | yes |
| Status | Cancelled | cancelled | yes |
| Types | Packing;Storage | packing, storage | yes |
| Order date | 2022-03-21 | 2022-03-21 | yes |
| Storage term (months) | 4 | 4 | yes |
| Storage effective date | — | — | yes |
| Delivered to customer | — | — | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | On-Campus | On-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | true | true | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $0.00 | $0.00 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $0.00 | $0.00 | yes |
| Tip | $0.00 | $0.00 | yes |
| Order total | $0.00 | $0.00 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 0 | 0 | yes |
| Items on the order | 0 | 0 | yes |
| Appointments | 1 | 1 | yes |
| Payment records | 1 | 1 | yes |

</details>

<details><summary>Order 00002005 (<code>80161000000Ye2yAAC</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00002005 | 00002005 | yes |
| Status | Closed | closed | yes |
| Types | Ship to Cornell | ship_to_cornell | yes |
| Order date | 2016-08-22 | 2016-08-22 | yes |
| Storage term (months) | — | — | yes |
| Storage effective date | — | — | yes |
| Delivered to customer | — | — | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | On-Campus | On-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | false | false | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $0.00 | $0.00 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $0.00 | $0.00 | yes |
| Tip | $0.00 | $0.00 | yes |
| Order total | $0.00 | $0.00 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 0 | 0 | yes |
| Items on the order | 0 | 0 | yes |
| Appointments | 1 | 1 | yes |
| Payment records | 1 | 1 | yes |

</details>

<details><summary>Order 00001272 (<code>80161000000tVuQAAU</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00001272 | 00001272 | yes |
| Status | Closed | closed | yes |
| Types | Storage | storage | yes |
| Order date | 2016-05-30 | 2016-05-30 | yes |
| Storage term (months) | 4 | 4 | yes |
| Storage effective date | — | — | yes |
| Delivered to customer | — | — | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | Off-Campus | Off-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | false | false | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $0.00 | $0.00 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $0.00 | $0.00 | yes |
| Tip | $0.00 | $0.00 | yes |
| Order total | $0.00 | $0.00 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 0 | 0 | yes |
| Items on the order | 0 | 0 | yes |
| Appointments | 2 | 2 | yes |
| Payment records | 0 | 0 | yes |

</details>

<details><summary>Order 00001496 (<code>80161000000tdVAAAY</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00001496 | 00001496 | yes |
| Status | Closed | closed | yes |
| Types | Ship to Home | ship_to_home | yes |
| Order date | 2016-05-28 | 2016-05-28 | yes |
| Storage term (months) | — | — | yes |
| Storage effective date | — | — | yes |
| Delivered to customer | — | — | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | Off-Campus | Off-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | false | false | yes |
| Test order | false | false | yes |
| Ship-home zip | 98195 | 98195 | yes |
| Ship-home zone | 8 | 8 | yes |
| Subtotal | $0.00 | $0.00 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $0.00 | $0.00 | yes |
| Tip | $0.00 | $0.00 | yes |
| Order total | $0.00 | $0.00 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 0 | 0 | yes |
| Items on the order | 0 | 0 | yes |
| Appointments | 1 | 1 | yes |
| Payment records | 1 | 1 | yes |

</details>

<details><summary>Order 00002766 (<code>801610000010s8gAAA</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00002766 | 00002766 | yes |
| Status | Closed | closed | yes |
| Types | Supplies | supplies | yes |
| Order date | 2017-05-09 | 2017-05-09 | yes |
| Storage term (months) | — | — | yes |
| Storage effective date | — | — | yes |
| Delivered to customer | — | — | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | Off-Campus | Off-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | false | false | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $58.00 | $58.00 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $4.64 | $4.64 | yes |
| Tip | $0.00 | $0.00 | yes |
| Order total | $62.64 | $62.64 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 4 | 4 | yes |
| Items on the order | 0 | 0 | yes |
| Appointments | 1 | 1 | yes |
| Payment records | 1 | 1 | yes |

</details>

<details><summary>Order 00003905 (<code>80161000001s6CkAAI</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00003905 | 00003905 | yes |
| Status | Closed | closed | yes |
| Types | Ship to Cornell | ship_to_cornell | yes |
| Order date | 2017-07-30 | 2017-07-30 | yes |
| Storage term (months) | — | — | yes |
| Storage effective date | — | — | yes |
| Delivered to customer | — | — | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | Off-Campus | Off-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | false | false | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $50.00 | $50.00 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $4.00 | $4.00 | yes |
| Tip | $0.00 | $0.00 | yes |
| Order total | $54.00 | $54.00 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 2 | 2 | yes |
| Items on the order | 0 | 0 | yes |
| Appointments | 1 | 1 | yes |
| Payment records | 2 | 2 | yes |

</details>

<details><summary>Order 00005539 (<code>80161000002JqeLAAS</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00005539 | 00005539 | yes |
| Status | Closed | closed | yes |
| Types | Supplies | supplies | yes |
| Order date | 2018-05-17 | 2018-05-17 | yes |
| Storage term (months) | — | — | yes |
| Storage effective date | — | — | yes |
| Delivered to customer | — | — | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | Off-Campus | Off-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | false | false | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $18.00 | $18.00 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $1.44 | $1.44 | yes |
| Tip | $0.00 | $0.00 | yes |
| Order total | $19.44 | $19.44 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 3 | 3 | yes |
| Items on the order | 0 | 0 | yes |
| Appointments | 1 | 1 | yes |
| Payment records | 1 | 1 | yes |

</details>

<details><summary>Order 00005697 (<code>80161000002JrrkAAC</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00005697 | 00005697 | yes |
| Status | Closed | closed | yes |
| Types | Storage | storage | yes |
| Order date | 2018-05-19 | 2018-05-19 | yes |
| Storage term (months) | 2 | 2 | yes |
| Storage effective date | 2018-05-21 | 2018-05-21 | yes |
| Delivered to customer | 2018-07-21 | 2018-07-21 | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | On-Campus | On-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | true | true | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $238.72 | $238.72 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $19.10 | $19.10 | yes |
| Tip | $23.87 | $23.87 | yes |
| Order total | $281.69 | $281.69 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 14 | 14 | yes |
| Items on the order | 13 | 13 | yes |
| Appointments | 2 | 2 | yes |
| Payment records | 2 | 2 | yes |

</details>

<details><summary>Order 00006278 (<code>80161000002KYPVAA4</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00006278 | 00006278 | yes |
| Status | Closed | closed | yes |
| Types | Ship to Cornell | ship_to_cornell | yes |
| Order date | 2018-07-20 | 2018-07-20 | yes |
| Storage term (months) | — | — | yes |
| Storage effective date | — | — | yes |
| Delivered to customer | — | — | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | Off-Campus | Off-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | false | false | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $0.00 | $0.00 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $0.00 | $0.00 | yes |
| Tip | $0.00 | $0.00 | yes |
| Order total | $0.00 | $0.00 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 0 | 0 | yes |
| Items on the order | 0 | 0 | yes |
| Appointments | 0 | 0 | yes |
| Payment records | 1 | 1 | yes |

</details>

<details><summary>Order 00006565 (<code>80161000002RwMOAA0</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00006565 | 00006565 | yes |
| Status | Closed | closed | yes |
| Types | Ship to Cornell | ship_to_cornell | yes |
| Order date | 2018-08-15 | 2018-08-15 | yes |
| Storage term (months) | — | — | yes |
| Storage effective date | — | — | yes |
| Delivered to customer | — | — | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | Off-Campus | Off-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | false | false | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $0.00 | $0.00 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $0.00 | $0.00 | yes |
| Tip | $0.00 | $0.00 | yes |
| Order total | $0.00 | $0.00 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 0 | 0 | yes |
| Items on the order | 0 | 0 | yes |
| Appointments | 1 | 1 | yes |
| Payment records | 0 | 0 | yes |

</details>

<details><summary>Order 00014815 (<code>801Po00000ByWmjIAF</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00014815 | 00014815 | yes |
| Status | Closed | closed | yes |
| Types | Supplies | supplies | yes |
| Order date | 2024-04-13 | 2024-04-13 | yes |
| Storage term (months) | — | — | yes |
| Storage effective date | — | — | yes |
| Delivered to customer | — | — | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | Off-Campus | Off-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | false | false | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $71.00 | $71.00 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $5.68 | $5.68 | yes |
| Tip | $0.00 | $0.00 | yes |
| Order total | $76.68 | $76.68 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 3 | 3 | yes |
| Items on the order | 0 | 0 | yes |
| Appointments | 1 | 1 | yes |
| Payment records | 1 | 1 | yes |

</details>

<details><summary>Order 00014816 (<code>801Po00000ByhF4IAJ</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00014816 | 00014816 | yes |
| Status | Closed | closed | yes |
| Types | Storage | storage | yes |
| Order date | 2024-04-13 | 2024-04-13 | yes |
| Storage term (months) | 4 | 4 | yes |
| Storage effective date | 2024-05-17 | 2024-05-17 | yes |
| Delivered to customer | 2024-09-17 | 2024-09-17 | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | Lansing | Lansing | yes |
| Campus category | On-Campus | On-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | false | false | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $191.60 | $191.60 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $15.33 | $15.33 | yes |
| Tip | $28.74 | $28.74 | yes |
| Order total | $235.67 | $235.67 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 4 | 4 | yes |
| Items on the order | 3 | 3 | yes |
| Appointments | 1 | 1 | yes |
| Payment records | 2 | 2 | yes |

</details>

<details><summary>Order 00015073 (<code>801Po00000ChaKfIAJ</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00015073 | 00015073 | yes |
| Status | Closed | closed | yes |
| Types | Storage | storage | yes |
| Order date | 2024-04-26 | 2024-04-26 | yes |
| Storage term (months) | 4 | 4 | yes |
| Storage effective date | 2024-05-23 | 2024-05-23 | yes |
| Delivered to customer | 2024-09-23 | 2024-09-23 | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | Mecklenburg | Mecklenburg | yes |
| Campus category | On-Campus | On-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | false | false | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $238.40 | $238.40 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $19.07 | $19.07 | yes |
| Tip | $47.68 | $47.68 | yes |
| Order total | $305.15 | $305.15 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 5 | 5 | yes |
| Items on the order | 4 | 4 | yes |
| Appointments | 1 | 1 | yes |
| Payment records | 2 | 2 | yes |

</details>

<details><summary>Order 00016231 (<code>801Po00000fbOwgIAE</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00016231 | 00016231 | yes |
| Status | Closed | closed | yes |
| Types | Packing;Storage | packing, storage | yes |
| Order date | 2025-02-05 | 2025-02-05 | yes |
| Storage term (months) | 8 | 8 | yes |
| Storage effective date | 2025-02-06 | 2025-02-06 | yes |
| Delivered to customer | 2025-10-06 | 2025-10-06 | yes |
| Items discarded | — | — | yes |
| Order location | (text) | Meck F3 | yes |
| Warehouse | — | — | yes |
| Campus category | On-Campus | On-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | false | false | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $781.80 | $781.80 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $62.54 | $62.54 | yes |
| Tip | $78.18 | $78.18 | yes |
| Order total | $922.52 | $922.52 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 10 | 10 | yes |
| Items on the order | 7 | 7 | yes |
| Appointments | 2 | 2 | yes |
| Payment records | 2 | 2 | yes |

</details>

<details><summary>Order 00016259 (<code>801Po00000k2ImLIAU</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00016259 | 00016259 | yes |
| Status | Closed | closed | yes |
| Types | Storage | storage | yes |
| Order date | 2025-03-12 | 2025-03-12 | yes |
| Storage term (months) | 8 | 8 | yes |
| Storage effective date | — | — | yes |
| Delivered to customer | — | — | yes |
| Items discarded | — | — | yes |
| Order location | — | — | yes |
| Warehouse | — | — | yes |
| Campus category | On-Campus | On-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | false | false | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $0.00 | $0.00 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $0.00 | $0.00 | yes |
| Tip | $0.00 | $0.00 | yes |
| Order total | $0.00 | $0.00 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 0 | 0 | yes |
| Items on the order | 0 | 0 | yes |
| Appointments | 0 | 0 | yes |
| Payment records | 1 | 1 | yes |

</details>

<details><summary>Order 00018946 (<code>801Po00001j4x77IAA</code>)</summary>

| Field | Salesforce | New | Match |
| --- | --- | --- | --- |
| Order number | 00018946 | 00018946 | yes |
| Status | Open | open | yes |
| Types | Storage | storage | yes |
| Order date | 2026-04-28 | 2026-04-28 | yes |
| Storage term (months) | 4 | 4 | yes |
| Storage effective date | 2026-05-15 | 2026-05-15 | yes |
| Delivered to customer | 2026-09-15 | 2026-09-15 | yes |
| Items discarded | — | — | yes |
| Order location | (text) | K12, BC | yes |
| Warehouse | Lansing | Lansing | yes |
| Campus category | On-Campus | On-Campus | yes |
| Counter order | false | false | yes |
| Pre-arrival | true | true | yes |
| Test order | false | false | yes |
| Ship-home zip | — | — | yes |
| Ship-home zone | — | — | yes |
| Subtotal | $173.00 | $173.00 | yes |
| Discount | $0.00 | $0.00 | yes |
| Tax | $13.84 | $13.84 | yes |
| Tip | $13.16 | $13.16 | yes |
| Order total | $200.00 | $200.00 | yes |
| Unpaid items | 0 | 0 | yes |
| Order lines | 3 | 3 | yes |
| Items on the order | 3 | 3 | yes |
| Appointments | 1 | 1 | yes |
| Payment records | 2 | 2 | yes |

</details>

## 4. Every record left out or adjusted, and why

### Not imported (27 records)

- **User: not a customer: an internal Salesforce user (Standard) with no orders, visits or items** (19): `0054N000004zrtDQAQ`, `0054N000005lVqSQAU`, `0054N000005lVrfQAE`, `00561000000ECZsAAO`, `00561000001HFpvAAG`, `00561000001HFqKAAW`, `00561000001HYYDAA4`, `00561000001HyhUAAS`, `00561000001XtRFAA0`, `00561000001XxtXAAS`, `00561000001XxtcAAC`, `00561000001bEfnAAE`, `00561000001bFJxAAM`, `005610000037Lb8AAE`, `005610000037Lb9AAE`, `005Po000004oVxcIAE`, `005Po00000iRlmIIAS`, `005Po00000iRpTJIA0`, `005Po00000pn1VRIAY`
- **User: not a customer: an internal Salesforce user (Guest) with no orders, visits or items** (3): `00561000001HSnuAAG`, `00561000001HtqaAAC`, `00561000002LyqHAAS`
- **User: not a customer: an internal Salesforce user (AutomatedProcess) with no orders, visits or items** (2): `0054w00000Cp1kQAAR`, `00561000000mjfwAAA`
- **User: not a customer: an internal Salesforce user (CloudIntegrationUser) with no orders, visits or items** (1): `0054N0000040veKQAQ`
- **User: not a customer: an internal Salesforce user (CsnOnly) with no orders, visits or items** (1): `00561000000mjfsAAA`
- **Appointment__c: no appointment type in Salesforce (null)** (1): `a07Po00002zgLvFIAU`

The users left out are Salesforce's own staff, guest and system logins that never placed an order, booked a visit or owned an item: they are not customers. Staff get their own console logins instead.

### Imported with an adjustment (175 records)

- **Appointment__c: no status in Salesforce (null): imported as Unconfirmed** (147): `a076100000Z1WzwAAF`, `a076100000Z1bZPAAZ`, `a076100000Z22PvAAJ`, `a076100000Z2LnvAAF`, `a076100000awDBiAAM`, `a076100000awG8tAAE`, `a076100000awHTIAA2`, `a076100000b0h6tAAA`, `a076100000b1CADAA2`, `a076100000b1xrmAAA`, `a076100000bEPsMAAW`, `a076100000btdCDAAY`, `a076100000c6DIOAA2`, `a076100000c6DJbAAM`, `a076100000c6DNpAAM`, `a076100000c6DO4AAM`, `a076100000c6DO5AAM`, `a076100000c6DQjAAM`, `a076100000c6DVYAA2`, `a076100000c6DWNAA2`, `a076100000c6DYDAA2`, `a076100000c6DYNAA2`, `a076100000c6DYXAA2`, `a076100000c6DhcAAE`, `a076100000c6DhdAAE`, `a076100000c6DmWAAU`, `a076100000c6DmXAAU`, `a076100000c6DqEAAU`, `a076100000c6DtbAAE`, `a076100000c6DuAAAU`, `a076100000c6E0XAAU`, `a076100000c6E0hAAE`, `a076100000c6E3pAAE`, `a076100000c6E3zAAE`, `a076100000c6E40AAE`, `a076100000c6E73AAE`, `a076100000c6E74AAE`, `a076100000c6E9rAAE`, `a076100000c6E9sAAE`, `a076100000c6EAkAAM`, `a076100000c6EQhAAM`, `a076100000c6EQiAAM`, `a076100000c6EYAAA2`, `a076100000c6EYKAA2`, `a076100000c6EYtAAM`, `a076100000c6EYuAAM`, `a076100000c6EYyAAM`, `a076100000c6EZ3AAM`, `a076100000c6EZ4AAM`, `a076100000c6EbcAAE`, `a076100000c6EbhAAE`, `a076100000c6EbrAAE`, `a076100000c6EbsAAE`, `a076100000c6EbwAAE`, `a076100000c6EcLAAU`, `a076100000c6Ef9AAE`, `a076100000c6EhxAAE`, `a076100000c6EiDAAU`, `a076100000c6F0yAAE`, `a076100000c6F0zAAE`, `a076100000c6FXsAAM`, `a076100000c6SygAAE`, `a076100000c6ag2AAA`, `a076100000c6aqlAAA`, `a076100000c6aqmAAA`, `a076100000c6b7pAAA`, `a076100000c6b7qAAA`, `a076100000c6bHXAAY`, `a076100000c6kghAAA`, `a076100000c6kgiAAA`, `a076100000c6ki5AAA`, `a076100000c6kkyAAA`, `a076100000c6kkzAAA`, `a076100000c6klTAAQ`, `a076100000c6koJAAQ`, `a076100000c6koKAAQ`, `a076100000c6kwKAAQ`, `a076100000c6kzRAAQ`, `a076100000c6l4RAAQ`, `a076100000c6lR1AAI`, `a076100000c6lRuAAI`, `a076100000c6lUPAAY`, `a076100000c6lVhAAI`, `a076100000c6lViAAI`, `a076100000c6lVwAAI`, `a076100000c6lVxAAI`, `a076100000c6lYMAAY`, `a076100000c6lYgAAI`, `a076100000c6lYvAAI`, `a076100000c6lfjAAA`, `a076100000c6lgOAAQ`, `a076100000c6n38AAA`, `a076100000c6pTGAAY`, `a076100000c6qIBAAY`, `a076100000c6qc6AAA`, `a076100000c6uRQAAY`, `a076100000c6uS4AAI`, `a076100000c6uS5AAI`, `a076100000c7KL2AAM`, `a076100000c7KNIAA2`, `a076100000c7RVLAA2`, `a076100000c7RVMAA2`, `a076100000c7Y6KAAU`, `a076100000c7Y6LAAU`, `a076100000c7Yh8AAE`, `a076100000c9mkPAAQ`, `a076100000c9mlcAAA`, `a076100000c9mxdAAA`, `a076100000c9vIlAAI`, `a076100000d880EAAQ`, `a076100000d880FAAQ`, `a076100000d8LAjAAM`, `a076100000d8LDEAA2`, `a076100000d8Yk6AAE`, `a076100000d8wBNAAY`, `a076100000d99zxAAA`, `a076100000d9AKqAAM`, `a076100000d9V05AAE`, `a076100000d9pzdAAA`, `a076100000d9zVMAAY`, `a076100000d9zVNAAY`, `a076100000dAClEAAW`, `a076100000dAJflAAG`, `a076100000dAL5jAAG`, `a076100000dAe42AAC`, `a076100000dAmMxAAK`, `a076100000dmkhhAAA`, `a076100000dml7sAAA`, `a076100000dmlekAAA`, `a076100000dmqr9AAA`, `a076100000dmqrJAAQ`, `a076100000dmyJ8AAI`, `a076100000dn3yzAAA`, `a076100000dn5WIAAY`, `a076100000dn6DhAAI`, `a076100000dnBpXAAU`, `a076100000dnH77AAE`, `a076100000dnJ6SAAU`, `a076100000dnKSuAAM`, `a076100000dnPnjAAE`, `a076100000dnWxSAAU`, `a076100000dncN5AAI`, `a076100000dnhPrAAI`, `a076100000dno1rAAA`, `a076100000dnpMaAAI`, `a076100000jRuh3AAC`, `a076100000jSL4bAAG`
- **Order: no order type in Salesforce: imported with no type** (26): `8014N000003NZowQAG`, `8014N000005RFYIQA4`, `8014N000005RhSmQAK`, `8014N000005RiwTQAS`, `8014N0000068oo3QAA`, `8014N0000068oo9QAA`, `8014N000008nxxHQAQ`, `8014N000008nyGdQAI`, `8014N000008o0GfQAI`, `8014N0000092NnDQAU`, `80161000000YdywAAC`, `80161000000Ydz1AAC`, `80161000000YeV7AAK`, `80161000000Yf4hAAC`, `80161000000tRI0AAM`, `80161000000tZoKAAU`, `80161000000taayAAA`, `80161000001JGakAAG`, `80161000001JHBNAA4`, `80161000001JHBSAA4`, `80161000001JHDjAAO`, `80161000001pjgtAAA`, `80161000001pji1AAA`, `80161000002KW4lAAG`, `801Po000008jovLIAQ`, `801Po00001mD0ndIAC`
- **Product2: no standard price book entry: price set to $0** (1): `01t61000001Vp1gAAC`
- **Order: status "NonActivated": imported as Open** (1): `801Po00001KYGzJIAX`

No record failed to load into the database: both runs of the importer finished without a database error.

## 5. Explained gaps: what this import does not carry yet

The export was made from a cloud session through a read-only Salesforce connector, not with the `sf` CLI on the owner's machine. Two consequences, both closed by the final sync at cutover (same importer, a fuller export):

| Gap | Why | What the new database holds meanwhile | Closed by |
| --- | --- | --- | --- |
| Customer names, emails, phones, NetIDs; street addresses and rooms on appointments and ship-home orders; notes and descriptions | Deliberately left out of the cloud export: customer details must not leave Salesforce for a cloud workspace | Customers are shown as "Customer" + the last 6 characters of their Salesforce id (15,433 customers); class year, college, major, affiliation, how they found us and SMS opt-in ARE imported. Buildings, regions, zips and states on visits ARE imported | Final sync on the owner's machine: export the same objects with the extra fields (`FirstName, LastName, Email, MobilePhone` on User; `NetID__c, CurrentRoom__c, ShipHomeAddressedTo__c, ShipHomeAddress1__c, ShipHomeAddress2__c, ShipHomeCity__c, ShipHomePhoneNumber__c, Description` on Order; `RoomNumber__c, Address1__c, Address2__c, City__c, StudentName__c, StudentEmail__c, PhoneNumber__c, NetID__c, Notes__c` on Appointment__c; `Description__c` on Article__c; `Refund_Notes__c` on Payment__c). The importer already reads them when present |
| `Order.Storage_Expiration_Date__c` | Not readable by the connector's Salesforce user | Computed with the same rule Salesforce uses: storage effective date + term in months | Nothing needed (the importer uses Salesforce's own value when the export has it) |
| `Order.InsurancePerItem__c` | Not readable by the connector's user | Extra insurance cover per item is 0 on imported orders. What was CHARGED for insurance is intact (it is an order line), and each item's own extra insurance (`Article__c.AdditionalInsurance__c`) is imported | Final sync |
| `Order.NumArticles__c` | Not readable by the connector's user | Not stored: the new app counts the items on the order itself | Nothing needed |
| `Appointment__c.TextReminders__c` | Not readable by the connector's user | Not imported. Text reminders are switched off in Salesforce and in the new settings | Later phase (SMS) |
| `User.StripeId__c` | Not readable by the connector's user | Customer card-processor reference is empty. Each payment's own charge and card reference ids and card last 4 ARE imported | Final sync (only useful for looking up old Stripe history) |
| `OrderItem.Article__c` (which item a line is for) | Not readable by the connector's user | Imported lines are not linked to an item. The items on each order are linked through `OrderArticle__c`, which is imported in full | Final sync |
| `OrderItem.Status__c` (line paid or not) | Not readable by the connector's user | Derived: every line is "paid" unless its order has unpaid items (`Order.UnpaidItems__c` = N), in which case the N newest lines are "unpaid". 691 lines on 383 orders are unpaid this way. The COUNT of unpaid lines per order is exact; WHICH lines is the assumption | Final sync |
| Line "kind" (storage, shipping, fee…) | Salesforce has no such field | Derived from the line's product (its role in the BRSS settings, else its product family) | Nothing needed |
| Appointment status history | Salesforce crews rarely marked visits Completed: 17,153 past visits are still "Confirmed" there | Imported as they are in Salesforce (not rewritten) | Nothing needed; new visits follow the full status flow |
| Test orders | One order has `Test_Order__c` = true; no order name carries "BRSS-GOLIVE-TEST" or "SIM-TEST" (checked in Salesforce on the export day; order names and visit notes are not in the export) | 1 order flagged as a test and left out of reports | Final sync re-checks names and descriptions |
| Records changed in Salesforce after the export day | The export is a snapshot | — | Final sync just before cutover |

## 6. Ten real orders: totals recomputed by the new pricing rules

For each order the new app's own rule (`computeAmounts` in `src/modules/brss/rules.ts`) recomputes subtotal → discount → tax → tip → total from the migrated order lines and the migrated settings (tax 8%), and the result is compared with what Salesforce stored (`TotalAmount`, `Tax__c`, `OrderTotal__c`). Two orders of each type, picked with the same fixed seed from fully paid orders placed in 2025 and 2026 (any year for a type with fewer than two).

| Order | Types | Lines | Subtotal SF / new | Discount | Tax SF / new | Tip | Total SF / new | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 00018298 | storage | 24 | $1,177.00 / $1,177.00 | $0.00 | $94.16 / $94.16 | $0.00 | $1,271.16 / $1,271.16 | same |
| 00019913 | storage | 5 | $285.00 / $285.00 | $0.00 | $22.80 / $22.80 | $34.20 | $342.00 / $342.00 | same |
| 00019300 | ship_to_home | 6 | $366.75 / $366.75 | $0.00 | $29.34 / $29.34 | $44.01 | $440.10 / $440.10 | same |
| 00019754 | ship_to_home | 3 | $184.98 / $184.98 | $0.00 | $14.80 / $14.80 | $18.50 | $218.28 / $218.28 | same |
| 00003874 | ship_to_cornell | 4 | $906.50 / $906.50 | $0.00 | $72.52 / $72.52 | $0.00 | $979.02 / $979.02 | same |
| 00003861 | ship_to_cornell | 8 | $359.92 / $359.92 | $0.00 | $28.79 / $28.79 | $0.00 | $388.71 / $388.71 | same |
| 00016890 | supplies | 3 | $28.00 / $28.00 | $0.00 | $2.24 / $2.24 | $0.00 | $30.24 / $30.24 | same |
| 00016462 | supplies | 3 | $38.00 / $38.00 | $0.00 | $3.04 / $3.04 | $0.00 | $41.04 / $41.04 | same |
| 00016258 | packing, storage | 19 | $1,220.20 / $1,220.20 | $0.00 | $97.62 / $97.62 | $290.05 | $1,607.87 / $1,607.87 | same |
| 00020285 | packing, storage | 5 | $532.00 / $532.00 | $0.00 | $42.56 / $42.56 | $78.84 | $653.40 / $653.40 | same |

**10 of 10 orders compute to the same subtotal, tax and total as Salesforce.**

Across all imported orders (the same arithmetic, in the database):

| Check | Orders passing | Of |
| --- | --- | --- |
| Total = subtotal − discount + tax + tip (the new app's formula) | 18,638 | 18,638 |
| Subtotal = sum of the order's migrated lines | 18,638 | 18,638 |
| Tax = 8% of (subtotal − discount), within 1 cent | 18,638 | 18,638 |
| …of the rest: orders Salesforce stored with $0 tax | 0 | 0 |

Every imported order passes all three checks, including orders from years ago. That is because Salesforce does not store these three amounts: it works them out from the order's lines with the tax rate in its settings today (8%), which is the same arithmetic the new app uses. So the check proves the lines, discounts and tips came across intact and that the new formula is the same one; what each customer actually paid at the time is the payment records in section 2.

## How to run it again

```bash
npx tsx scripts/brss-import/index.ts            # import (updates rows; never duplicates)
npx tsx scripts/brss-import/report.ts           # rewrite this report
npx tsx scripts/brss-import/index.ts --dry-run  # read and link only, write nothing
```

Exports are read from `data/brss/sf-export/` (git-ignored; never committed). The importer refuses any database that is not on this machine, and writes only BRSS live rows.
