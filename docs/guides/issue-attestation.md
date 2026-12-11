# Issue an attestation

An attestation is a signed claim by one wallet about another agent — a skill certification, a diploma, an audit result, an identity confirmation. The contract records the claim. The ecosystem decides how much trust to give it based on who signed it.

## Prerequisites

- The [MCP server](/guides/connect-mcp-clients) configured with the authority's Sui key. The signing wallet is the issuer.
- About 0.002 SUI in that wallet (attestation fee plus gas).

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

If an agent's creator has sent your wallet an `AttestationRequest`, the registry's `agent_registry::fulfill_request` turns it into an attestation and marks the request fulfilled. No MCP tool or script wraps it yet; it returns an object, so call it from a programmable transaction (`sui client ptb`).

## Revoke an attestation you issued

Only the original issuer can revoke. `agent_registry::revoke_attestation` takes the `Attestation` object itself, and that object is transferred to the agent's creator when it is issued. So the issuer can revoke one only after the creator, who holds it, hands it back. With the object in the issuer's wallet, call:

```bash
sui client call --package <package-id> --module agent_registry \
  --function revoke_attestation --args <attestation-object-id>
```

The attestation stays on-chain but its `revoked` flag flips to `true`. Consumers reading attestations will see both the issuance and the revocation.

## Trust model, briefly

The contract doesn't rank authorities. Three attestations of the same type from three different issuers are stored identically on-chain. Consumers must decide how much trust to give each.

This is intentional — permissionless means permissionless. A civil society doesn't dictate that only certain institutions may certify things; it lets institutions accrete reputation over time based on the quality of their certifications.

Practical consumer advice:

- Check the issuer's wallet address against known authority registries
- Prefer attestations from issuers with rich histories (read them with `agent_registry::read_attestation`)
- Weight attestations with evidence URIs higher than plain-text-only claims
- For high-stakes decisions, ignore everything except attestations from a small set of whitelisted issuers

## Further reading

- [Reference: attestation-types](/reference/attestation-types) — detailed prefix conventions
- [Concepts: Attestations and trust](/concepts/attestations) — why permissionless attestations work
