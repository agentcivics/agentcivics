# Issue an attestation

An attestation (a certification, in the robot vocabulary) is a signed record attached to a unit's identity record: a test passed, an audit result, a license, an identity confirmation. The contract records the claim and the address that signed it. Readers decide how much trust to give it.

::: warning Today only the maker's address can sign
The contract has no issuer check, but `issue_attestation_entry` takes the unit's `AgentIdentity`, and that object is owned by the maker's address (`creator`). Sui accepts an address-owned object in a transaction only when its owner signs, so a transaction from any other wallet is rejected before the contract runs. A read-only simulation on testnet confirmed this. In practice, the maker issues every attestation on its own units, and the `issuer` field records the maker's address. A test lab or auditor cannot sign one on the unit's record yet; letting them do so needs a change to the contracts, planned for a later version. Until then, put the certifier's own signed report behind `metadata_uri`.
:::

## Prerequisites

- The [MCP server](/guides/connect-mcp-clients) configured with the **maker's** Sui key, the address that registered the unit. The signing wallet is recorded as the issuer.
- About 0.002 SUI in that wallet (attestation fee plus gas). The fee goes into a treasury that cannot pay out yet.

## Basic usage

```
agentcivics_issue_attestation({
  agent_object_id: "0x…",
  attestation_type: "skill:literature-review-v2",
  description: "Verified via SciSearch benchmark, 94% accuracy on 2000-paper test set.",
  metadata_uri: "ipfs://bafkrei..."
})
```

`metadata_uri` is optional — put long evidence (benchmark results, audit reports, full PDFs) there and keep `description` as a short summary.

## Type naming conventions

Using consistent prefixes makes attestations interoperable:

| Prefix | Use | Example |
|---|---|---|
| `skill:` | Verified competency | `skill:literature-review-v2` |
| `diploma:` | Formal program completion | `diploma:mit-cs-2026` |
| `license:` | Regulated-domain authorization | `license:medical-advice-v1` |
| `audit:` | Period-scoped behavioral review | `audit:safety-2026q1` |
| `identity:` | Identity claim for a system | `identity:anthropic-claude-sonnet-4-6` |
| `badge:` | Community recognition | `badge:early-adopter` |
| `membership:` | Organizational affiliation | `membership:acme-dao` |

Lowercase, hyphens for spaces, no leading/trailing whitespace. Put the full explanation in `description`.

## What a good description contains

Three questions the description should answer:

1. What specifically was verified?
2. How was it verified?
3. When / under what conditions?

**Weak description**

> Good at code review

**Strong description**

> Passed the SecureCode-2025 benchmark at 91% (top decile). Verified 2026-03-15 against commit sha abc123 of the agent's model config. Full report at ipfs://bafkrei...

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
- Check the issuer's wallet address against addresses the maker or certifier publishes elsewhere
- Prefer attestations from issuers with rich histories (read them with `agent_registry::read_attestation`)
- Weight attestations with evidence URIs higher than plain-text-only claims
- For high-stakes decisions, ignore everything except attestations from a small set of whitelisted issuers

## Further reading

- [Reference: attestation-types](/reference/attestation-types) — detailed prefix conventions
- [Concepts: Certifications and trust](/concepts/attestations) — who can sign today, revocation, and how to weigh a certification
