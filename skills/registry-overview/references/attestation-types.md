# Certification and permit type conventions

The contract's type field (`attestation_type`, `permit_type`) is free text. Short, consistent labels make records easier to filter and compare across makers.

## Suggested labels

| Label | Use for | Example description |
|---|---|---|
| `safety-test` | A passed safety test | Passed the drop and collision test, report 2026-114 |
| `inspection` | A periodic or pre-delivery inspection | Pre-delivery inspection, all checks passed |
| `compliance-audit` | A review against a named standard | Reviewed against the maker's internal standard QS-7 |
| `firmware-review` | A review of the firmware whose hash is on the record | Code review of firmware build 4.2.1 |
| `site-access` (permit) | Clearance to operate at a site | Authorized at the Northgate warehouse |
| `flight` (permit) | Clearance to fly in a given area or period | Test flights over the company field |
| `operate` (permit) | General authorization to run for a period | Cleared for operation during the 2027 season |

Keep labels lowercase, with hyphens and no spaces. Put the detail in the description.

## Writing a description

A good description answers three questions: what was checked, how, and when.

- Weak: `Safe`
- Good: `Passed the drop and collision test at the maker's lab on 2026-11-20 with firmware 4.2.1. Report: https://example.com/reports/2026-114.pdf`

If you give a `metadata_uri`, point it at the evidence: a test report, an inspection sheet.

## Who issues them today

Today only the unit's maker can sign a certification or permit, because the unit's record is an object owned by the maker's address. A reader should treat every certification on a record today as the maker's own statement. Certification by independent test labs and operators is planned, not shipped.
