---
title: Issue a certification
description: "Attach a certification or a dated permit to a robot unit's identity record with MCP server 4.x, signed by your own party's key and paying the fee; revoke it; and how readers should weigh it."
---

# Issue a certification

A **certification** is a public statement about a unit, signed by the party that issues it: a passed test, an inspection, an audit, a conformity assessment. A **permit** is an authorization with a start and an end. On the robot contracts, **any party** issues them with its own key, without the maker. Readers decide how much trust to give each issuer.

::: info Where things stand
The robot contracts run on Sui testnet only, and no robot is registered on the official registry yet. The fees are set and received by the council, a 2-of-3 multisig that is provisional: willtard holds all three keys today.
:::

## Prerequisites

- Your own [MCP server](/guides/connect-mcp-clients) 4.x, with the key that controls your party record (`AGENTCIVICS_PRIVATE_KEY_FILE`). Create the party once with `agentcivics_create_party({ name, website })`.
- Testnet SUI for gas and the fee: 0.001 SUI today for a certification or a permit, paid to the council's address. `agentcivics_server_status` shows the current fees.

## Agree the fee, then issue

The server signs nothing until a fee is agreed. Call once without `max_fee_mist`: the answer is `fee_agreement_needed`, with the current fee. Then call with `max_fee_mist`, the most you agree to pay:

```
agentcivics_issue_certification({
  unit_id: "0x…",
  kind: "safety-test",
  summary: "Passed obstacle-avoidance suite v3 (42 of 42 scenarios) at our range on 2026-11-20, firmware 4.2.1",
  evidence_uri: "https://lab.example/reports/sn-00417-collision.pdf",
  evidence_hash: "…SHA-256 of the report, 64 hex characters…",
  valid_until: "2027-11-20T00:00:00Z",      // optional
  max_fee_mist: 1000000
})
```

Only the current fee is taken. If the council raised it above `max_fee_mist` while the transaction was on its way, the contract refuses it and takes no fee. The server also refuses any `max_fee_mist` above its own ceiling (`AGENTCIVICS_MAX_FEE_MIST`, 0.001 SUI by default).

A permit takes a `scope` and a validity window:

```
agentcivics_issue_permit({
  unit_id: "0x…",
  scope: "site-access",
  summary: "Authorized to operate at the Northgate warehouse",
  valid_from: "2027-01-01T00:00:00Z",
  valid_until: "2027-07-01T00:00:00Z",
  max_fee_mist: 1000000
})
```

Add `preview: true` to see the plan and whether the contract would accept it, without signing. The kind or scope, summary, evidence link and dates are permanent and public: no personal data. `evidence_hash` pins the report, so the link cannot be swapped for other content later. Label conventions are in [attestation types](/reference/attestation-types).

## What a good summary contains

1. What specifically was checked?
2. How, and by whom?
3. When, and against which firmware?

**Weak:** `Safe`. **Strong:** `Passed obstacle-avoidance suite v3 (42 of 42 scenarios) at our range on 2026-11-20, firmware 4.2.1`.

## Revoke one you issued

Only the issuing party can revoke, with whatever key controls it now; not even the maker can revoke a lab's certification.

```
agentcivics_revoke_certification({ certification_id: "0x…", reason: "Superseded by report 2027-031" })
agentcivics_revoke_permit({ permit_id: "0x…", reason: "Site closed" })
```

A revocation cannot be undone, so the first call signs nothing: it returns the plan and a `confirmation_id`; `agentcivics_confirm` signs it within 5 minutes. The record stays listed, marked revoked. Certifying again means issuing a new one, with its fee.

## The maker's or operator's answer

The unit's maker or its current operator can answer any entry, for example to dispute a certification, with `agentcivics_answer_record({ unit_id, entry_index, text })`. The answer sits next to the entry; nothing is removed.

## Trust model, briefly

The contract does not rank issuers, and anyone can create a party with any name. A reader should:

- judge an issuer by its party record (name, website, history: `agentcivics_get_party`) and its `party_id`, not by its name alone;
- list only the issuers it trusts with `agentcivics_list_unit_records({ unit_id, author_party_id })`;
- weigh certifications with a hashed evidence link above plain claims;
- check `registry: "official"` in every answer: a copy of the contracts published by someone else is marked `unofficial`.

## Further reading

- [Reference: attestation types](/reference/attestation-types): label conventions
- The test-period package's certifications (`Attestation`, where only the maker's address can sign) are described in [Certifications and trust](/concepts/attestations) and the [registry reference](/reference/agent-registry).
