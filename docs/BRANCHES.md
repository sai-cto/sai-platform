# Branches

`main` holds everything that is finished and is what AWS runs. Work happens on a short-lived
branch named after its phase, goes through a pull request, and the branch is deleted when it is
merged (GitHub does this automatically: Settings > General > "Automatically delete head
branches"). Nothing is lost: the work is in `main` and the pull request keeps its history.

**Name:** `phase-<n>/<short-topic>`, lower case with dashes, for example
`phase-5/invoice-reminders` or `phase-8/tenant-portal-fixes`.

| Phase | Part |
| --- | --- |
| 0–3 | Plan, platform core, SAI Console, module scaffolds (done) |
| 4 | BRSS |
| 5 | Hired Hands Moving (HHMC), incl. its website and customer links |
| 6 | AWS hosting, deploys and addresses |
| 7 | The installable app |
| 8 | Student Agencies Real Estate |
| 9 | The Cornellian |
| 10 | SAI Labs |

A new part gets the next number: add it here and to `docs/CODE-MAP.md`.

Rules: one branch per piece of work; never keep a branch after it is merged; never push work
straight to `main`. Old unmerged work that is set aside is kept as a tag `archive/<name>`, not
as a branch. Where each part's code lives: `docs/CODE-MAP.md`.
