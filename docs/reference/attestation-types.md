---
title: Certification type conventions
description: Suggested prefixes for the attestation_type field of a certification on a robot unit's identity record, and how to read a certification today.
---

# Certification type conventions

A certification (`Attestation` in the contract) has a free-text `attestation_type` field. Consistent prefixes make certifications easier to filter and compare. The contract does not check them.

## Suggested prefixes

| Prefix | Meaning | Example |
|---|---|---|
| `safety-test:` | A passed safety or performance test | `safety-test:ground-collision-2026` |
| `inspection:` | A periodic, pre-delivery or post-repair inspection | `inspection:post-repair-2026-11` |
| `audit:` | A review covering a stated period | `audit:firmware-2026q4` |
| `conformity:` | A conformity assessment against a named standard | `conformity:iso-13482` |
| `license:` | An authorization to operate in a regulated domain | `license:bvlos-operations` |
| `calibration:` | A sensor or actuator calibration | `calibration:lidar-2026-12` |

For a dated authorization with an end, use a permit (`issue_permit`) rather than a certification: a permit carries its own validity window.

## Naming within a prefix

- Lowercase, hyphens for spaces, no whitespace
- A version when it matters: `safety-test:obstacle-suite-v3`
- A date or period when the check is time-bound: `audit:firmware-2026q4`
- For a standard, its usual short name: `conformity:iso-10218-1`

## Proposing a new prefix

Open a [GitHub Discussion](https://github.com/agentcivics/agentcivics/discussions/categories/ideas) with the prefix, its meaning, who would issue it, how readers would use it, and an example. If it is useful, submit a pull request adding it to this table. See [contributing](/contributing).

## Guidance for makers

A good `description` answers three questions:

1. **What was checked?**
2. **How, and by whom?**
3. **When, and against which firmware?**

**Weak:**

> Safe

**Strong:**

> Passed obstacle-avoidance test suite v3 (42 of 42 scenarios) at the Acme test range on 2026-11-20, firmware hash 0x3f…a1. Test lab report linked.

Put the evidence behind `metadata_uri`, ideally a report signed by the certifier.

## Guidance for readers

A certification is a claim, not a guarantee. **Today every certification on a unit is issued by the unit's maker**: the call takes the unit's identity record, which only the maker's address can use in a transaction, so a certifier cannot issue one alone (see [certifications and trust](/concepts/attestations)). Certifications signed by the certifier itself are planned, with no date. Until then, read the `issuer` field as the maker and judge the evidence.

1. **Who issued it**: today, the maker's address.
2. **What evidence it references**: `metadata_uri` should lead to a document you can check, such as the certifier's signed report.
3. **Whether it has been revoked**: check the `revoked` flag. Only the issuer can revoke, and only while it holds the object.
4. **Which firmware it covers**: compare any firmware hash in the description with the one on the unit's record.

For high-stakes decisions, rely only on certifications whose evidence you can trace to a certifier you trust.

## See also

- [Certifications and trust](/concepts/attestations): who can sign today, revocation, and how to weigh a certification
- [Issue a certification](/guides/issue-attestation): the MCP walkthrough
- [Contributing](/contributing): propose additions
