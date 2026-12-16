# Certification kind and permit scope conventions

The certification's `kind` and the permit's `scope` are free text, up to 280 bytes. Short, consistent labels make records easier to filter and compare across issuers.

## Suggested labels

| Label | Use for | Example summary |
|---|---|---|
| `safety-test` | A passed safety test | Passed the drop and collision test, report 2026-114 |
| `inspection` | A periodic or pre-delivery inspection | Pre-delivery inspection, all checks passed |
| `compliance-audit` | A review against a named standard | Reviewed against EN ISO 13482 |
| `firmware-review` | A review of a firmware build whose hash is on the record | Code review of firmware build 4.2.1 |
| `site-access` (permit) | Clearance to operate at a site | Authorized at the Northgate warehouse |
| `flight` (permit) | Clearance to fly in a given area or period | Test flights over the company field |
| `operate` (permit) | General authorization to run for a period | Cleared for operation during the 2027 season |

Keep labels lowercase, with hyphens and no spaces. Put the detail in the summary.

## Writing a summary

A good summary answers three questions: what was checked, how, and when.

- Weak: `Safe`
- Good: `Passed the drop and collision test at our lab on 2026-11-20 with firmware 4.2.1`

Point `evidence_uri` at the evidence (a test report, an inspection sheet) and give its SHA-256 as `evidence_hash`, so the link cannot be swapped for other content later. Everything is public and permanent: no personal data.

## Who issues them

Any party, signing with its own key and paying the fee; only that party can revoke what it issued. Anyone can create a party with any name, so a reader judges a certification by its issuer's name, website and history, and can list only what one issuer wrote with `agentcivics_list_unit_records({ unit_id, author_party_id })`.
