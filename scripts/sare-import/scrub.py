"""
Scrub the AppFolio exports in data/appfolio-raw/ before anything else reads them.

    python3 -I scripts/sare-import/scrub.py data/appfolio-raw

Drops columns the Real Estate module has no use for (income, employer, landlord history, previous
addresses, credit score, pets, birthdates, home addresses, licence plates, insurance policy numbers,
portal logins, free-text tenant notes) and blanks anything that looks like an SSN or a card number.
Safe to run again. Prints counts only.
"""
import csv
import glob
import os
import re
import sys

DROP = re.compile(
    r"^(Monthly Salary|Total Additional Income|Monthly Income|Credit Score|Employer.*|Position Held|Years Worked"
    r"|Landlord.*|Previous \d.*|Previous (City|State|Zip|Monthly Rent|Resided|Landlord).*|Current Monthly Rent|Resided .*|Pets.*"
    r"|Tenant Birthdate|Tenant Address|Tenant Street Address \d|Tenant City|Tenant State|Tenant Zip|License Plates"
    r"|Insurance Policy Number|Insurance Provider|FolioSpace Login|Tenant Notes|Security Deposit Return Payment"
    r"|Current Address \d|Current City|Current State|Current Zip)$"
)
SSN = re.compile(r"\b\d{3}-\d{2}-\d{4}\b")
CARD = re.compile(r"\b(?:\d[ -]?){13,19}\b")
MIN_CARD_DIGITS = 13


def luhn(text: str) -> bool:
    digits = [int(c) for c in re.sub(r"\D", "", text)][::-1]
    total = sum(d if i % 2 == 0 else (d * 2 - 9 if d * 2 > 9 else d * 2) for i, d in enumerate(digits))
    return len(digits) >= MIN_CARD_DIGITS and total % 10 == 0


def scrub_cell(cell: str) -> str:
    cell = SSN.sub("[REDACTED]", cell)
    return CARD.sub(lambda m: "[REDACTED]" if luhn(m.group()) else m.group(), cell)


def scrub_file(path: str) -> tuple[int, int]:
    with open(path, encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.reader(handle))
    if not rows:
        return 0, 0
    keep = [i for i, header in enumerate(rows[0]) if not DROP.match(header)]
    redacted = 0
    out = []
    for row in rows:
        cells = [row[i] if i < len(row) else "" for i in keep]
        cleaned = [scrub_cell(c) for c in cells]
        redacted += sum(1 for a, b in zip(cells, cleaned) if a != b)
        out.append(cleaned)
    with open(path, "w", newline="", encoding="utf-8") as handle:
        csv.writer(handle).writerows(out)
    return len(rows[0]) - len(keep), redacted


def main() -> None:
    folder = sys.argv[1] if len(sys.argv) > 1 else "data/appfolio-raw"
    if not os.path.isdir(folder):
        sys.exit(f"No such folder: {folder}")
    for path in sorted(glob.glob(os.path.join(folder, "*.csv"))):
        dropped, redacted = scrub_file(path)
        print(f"{os.path.basename(path)}: {dropped} columns dropped, {redacted} cells redacted")


if __name__ == "__main__":
    main()
