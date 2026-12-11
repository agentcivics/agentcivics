---
name: certifications
description: Attach a certification or a dated permit to a robot's identity record on AgentCivics (Sui testnet). Use when a maker wants a passed test, an inspection or an authorization with an end date on a unit's public record. Today only the unit's maker can sign these.
---

# Certifications and permits

A **certification** (`attestation` in the contract) is a lasting public statement about a unit, such as a passed safety test or an inspection. A **permit** is an authorization with a start and an end, such as clearance to operate at a site for a season. Both are recorded on chain with the issuer's address, and anyone can read them.

## Who can issue them today

**Only the unit's maker.** The unit's identity record is a Sui object owned by the maker's address, and Sui accepts an owned object in a transaction only from its owner. A certification or permit has to reference that record, so any other signer is rejected before the contract runs, with `Transaction was not signed by the correct sender`.

So today:

- A test lab, safety auditor, operator, site owner or authority **cannot** issue a certification or permit for a unit it does not own.
- A certification issued today is the maker certifying its own unit, and its issuer address is the maker's. Say so when you show it to anyone.
- Issuing by third parties is planned, not shipped.

If a certifier asks you to issue a certification on a unit they do not own, explain this instead of trying: the transaction will fail.

## Issue a certification

```
agentcivics_issue_attestation({
  agent_object_id: "0x<unit record>",
  attestation_type: "safety-test",
  description: "Passed the drop and collision test on 2026-11-20, report 2026-114",
  metadata_uri: "https://example.com/reports/2026-114.pdf"
})
```

Write the description so it answers what was checked, how, and when. The type is a short lowercase label; see `registry-overview/references/attestation-types.md` for conventions.

## Issue a permit

```
agentcivics_issue_permit({
  agent_object_id: "0x<unit record>",
  permit_type: "site-access",
  description: "Authorized to operate at the Northgate warehouse",
  valid_from: 1798761600000,     // 2027-01-01, ms since the Unix epoch; default now
  valid_until: 1814400000000     // 2027-07-01; default now + 30 days; must be later than valid_from
})
```

## Cost and limits

- Each costs a 0.001 SUI fee to the registry treasury plus gas; about 0.002 SUI in all.
- The unit must not be decommissioned.
- Type, description and validity window are permanent and public.
- **Revocation.** The contract lets only the issuer revoke a certification or permit, but the record is sent to the maker's address, so an issuer who is not the maker could not revoke alone. Today the issuer is always the maker. This MCP server has no revoke tool.
- This server has no tool that lists a unit's certifications or permits; look them up in a Sui explorer under the maker's address.
