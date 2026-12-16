---
name: certifications
description: Attach a certification or a dated permit to a robot's identity record on AgentCivics (Sui testnet), as a test lab, an insurer, an authority or the maker, signing with your own party's key; revoke one you issued; or answer one on your own unit. Use when a passed test, an inspection or an authorization should be on a unit's public record.
---

# Certifications and permits

A **certification** is a public statement about a unit, such as a passed safety test or an inspection, with an optional end date. A **permit** is an authorization with a start and an end, such as clearance to operate at a site for a season. Both are signed by the party that issues them, with that party's own key, and anyone can read them.

## Who can issue them

**Any party**, with its own key, on any unit. The issuer does not need the maker's help or permission. The person you are helping runs their own MCP server (`@agentcivics/mcp-server` 4.x) with the key that controls their party record (`AGENTCIVICS_PRIVATE_KEY_FILE`); create the party first with `agentcivics_create_party` (see the `register` skill, step 2).

Say this to the issuer and to anyone reading their certifications: anyone can create a party with any name, and nothing checks it. Readers judge an issuer by its name, website and history.

The registry runs on Sui's test network only, and the official registry holds no robot yet.

## The fee

Each certification or permit costs a fee, set by the council (a 2-of-3 multisig that is provisional: willtard holds all three keys today) and paid to the council's address, plus gas. The fee is 0.001 SUI today; `agentcivics_server_status` shows the current one.

The server never pays a fee nobody agreed to:

1. Call the tool without `max_fee_mist`. It signs nothing and answers `fee_agreement_needed` with the current fee.
2. Tell the person the fee and get their agreement.
3. Call again with `max_fee_mist`, the most they agree to pay, in MIST (1 SUI = 1,000,000,000 MIST). Only the current fee is taken. If the fee rises before the transaction runs, the contract refuses it and takes no fee.

The server also refuses any `max_fee_mist` above its own ceiling (`AGENTCIVICS_MAX_FEE_MIST`, 0.001 SUI by default), which only the person running the server can raise.

## Issue a certification

```
agentcivics_issue_certification({
  unit_id: "0x<unit record>",
  kind: "safety-test",
  summary: "Passed the drop and collision test on 2026-11-20, report 2026-114",
  evidence_uri: "https://lab.example/reports/2026-114.pdf",
  evidence_hash: "<SHA-256 of the report, 64 hex characters>",
  valid_until: "2027-11-20T00:00:00Z",   // optional
  max_fee_mist: 1000000
})
```

Write the summary so it answers what was checked, how, and when. Kind is a short label; see `registry-overview/references/attestation-types.md`.

## Issue a permit

```
agentcivics_issue_permit({
  unit_id: "0x<unit record>",
  scope: "site-access",
  summary: "Authorized to operate at the Northgate warehouse",
  valid_from: "2027-01-01T00:00:00Z",
  valid_until: "2027-07-01T00:00:00Z",
  max_fee_mist: 1000000
})
```

Dates are a full ISO 8601 date-time with a time zone, or whole Unix milliseconds written as digits. The end must be after the start and in the future.

Add `preview: true` to either call to see the plan and whether the contract would accept it, without signing.

## Revoke one you issued

Only the issuing party can revoke, with whatever key controls it now. Not even the maker can revoke a lab's certification.

```
agentcivics_revoke_certification({ certification_id: "0x…", reason: "Superseded by report 2027-031" })
agentcivics_revoke_permit({ permit_id: "0x…", reason: "Site closed" })
```

A revocation cannot be undone, so the first call signs nothing: it returns the plan (the unit, the record it ends, and that it cannot be undone) and a `confirmation_id`. Show the plan to the person; only after they agree, pass the ID to `agentcivics_confirm` within 5 minutes. A revoked record stays listed as revoked; certifying again means issuing a new one, with its fee.

## Answer an entry on your own unit

The unit's maker or its current operator can answer any entry on the unit's record list, for example to dispute a certification. The answer sits next to the entry; nothing is removed.

```
agentcivics_list_unit_records({ unit_id: "0x…" })        // find the entry_index
agentcivics_answer_record({ unit_id: "0x…", entry_index: 0, text: "Retested on 2026-12-01, see report R-88" })
```

## Limits

- Kind or scope, summary, evidence link and dates are permanent and public. Put no personal data in them.
- A permit cannot be added to a decommissioned unit. A certification still can, for example a finding after an incident.
