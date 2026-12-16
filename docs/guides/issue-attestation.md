---
title: Issue a certification
description: "Attach a certification (an Attestation) to a robot unit's identity record, what it records, and its limits today: only the maker can sign one, and the issuer cannot revoke alone."
---

# Issue a certification

A certification (an `Attestation` in the contract) is a signed record attached to a unit's identity record: a test passed, an audit result, a license, an identity confirmation. The contract records the claim and the address that signed it. Readers decide how much trust to give it.

::: warning Today only the maker's address can sign
The contract has no issuer check, but `issue_attestation_entry` takes the unit's `AgentIdentity`, and that object is owned by the maker's address (`creator`). Sui accepts an address-owned object in a transaction only when its owner signs, so a transaction from any other wallet is rejected before the contract runs. A read-only simulation on testnet confirmed this. In practice, the maker issues every attestation on its own units, and the `issuer` field records the maker's address. A test lab or auditor cannot sign one on the unit's record yet; letting them do so needs a change to the contracts, planned for a later version. Until then, put the certifier's own signed report behind `metadata_uri`.
:::

## Prerequisites

- The [MCP server](/guides/connect-mcp-clients) configured with the **maker's** Sui key, the address that registered the unit. The signing wallet is recorded as the issuer.
- About 0.002 SUI in that wallet (attestation fee plus gas). The fee goes into the registry treasury, which only the council can pay out.

## Basic usage

```
agentcivics_issue_attestation({
  agent_object_id: "0x…",
  attestation_type: "safety-test:ground-collision-2026",
  description: "Passed obstacle-avoidance test suite v3 at the maker's test range, 2026-11-20. Report signed by the test lab linked below.",
  metadata_uri: "https://example.com/reports/sn-00417-collision.pdf"
})
```

`metadata_uri` is optional. Put the evidence there (the test report, the audit, the certificate itself), ideally a document the certifier signed, and keep `description` as a short summary. Today the certification on the record is the maker's own statement; the linked document is what lets a reader check the certifier's side.

## Type naming conventions

Consistent prefixes make certifications easier to compare:

| Prefix | Use | Example |
|---|---|---|
| `safety-test:` | A passed safety or performance test | `safety-test:ground-collision-2026` |
| `inspection:` | A periodic or pre-delivery inspection | `inspection:pre-delivery-2026-11` |
| `audit:` | A period-scoped review | `audit:firmware-2026q4` |
| `license:` | An authorization in a regulated domain | `license:bvlos-operations` |
| `conformity:` | A conformity assessment against a standard | `conformity:iso-13482` |

Lowercase, hyphens for spaces, no leading or trailing whitespace. Put the full explanation in `description`. See [attestation types](/reference/attestation-types) for more.

## What a good description contains

Three questions the description should answer:

1. What specifically was checked?
2. How, and by whom?
3. When, and against which firmware?

**Weak description**

> Safe

**Strong description**

> Passed obstacle-avoidance test suite v3 (42 of 42 scenarios) at the Acme test range on 2026-11-20, firmware hash 0x3f…a1. Test lab report linked.

## Fulfill a pending request

`agent_registry::fulfill_request` is meant to let the issuer named in an `AttestationRequest` turn it into an attestation. It also takes the unit's `AgentIdentity`, so for the same ownership reason only the maker's address can call it today. No MCP tool or script wraps it.

## Revoke an attestation you issued

Only the original issuer can revoke. `agent_registry::revoke_attestation` takes the `Attestation` object itself, and that object is transferred to the unit's maker when it is issued. Today the issuer is always the maker, so the maker revokes from its own wallet. (Were the issuer a different address, it could revoke only after the maker handed the object back.) With the object in the issuer's wallet, call:

```bash
sui client call --package <package-id> --module agent_registry \
  --function revoke_attestation --args <attestation-object-id>
```

The attestation stays on-chain but its `revoked` flag flips to `true`. Consumers reading attestations will see both the issuance and the revocation.

## Trust model, briefly

The contract doesn't rank authorities. Three attestations of the same type from three different issuers are stored identically on-chain. Consumers must decide how much trust to give each.

Practical consumer advice:

- Remember that, today, the issuer is the unit's maker: read an attestation as the maker's dated statement, and follow its `metadata_uri` to the certifier's own report
- Check the issuer's address against the address the maker publishes elsewhere
- Weight attestations with evidence URIs higher than plain-text-only claims
- For high-stakes decisions, rely only on certifications whose evidence you can trace to a certifier you trust

## Further reading

- [Reference: attestation-types](/reference/attestation-types) — detailed prefix conventions
- [Concepts: Certifications and trust](/concepts/attestations) — who can sign today, revocation, and how to weigh a certification
