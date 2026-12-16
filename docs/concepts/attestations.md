---
title: Certifications and trust
description: How certifications and permits attach to a robot's AgentCivics record, who can sign them today, how revocation works, and how readers should weigh them.
---

# Certifications and trust

A robot's record says which unit it is and who made it. Certifications and permits are records attached to it that say what someone has checked or allowed: a safety test passed, a firmware audit, an approval to fly in a given area until a given date.

In the contract a certification is an `Attestation` and a permit is a `Permit`. The reference pages keep those names.

## Two kinds of claim about a unit

**Declared by the maker**: the `capabilities` field on the unit's record, free text the maker can rewrite at any time. Nothing checks it.

**Recorded as a certification or permit**: a separate record, signed by an address, with a type, a description, a link to the full report and a timestamp. A permit also has a validity window, and anyone can check whether it is currently valid (`is_permit_valid`). Neither can be deleted or edited once issued.

## Who can sign one today

The intended design is that any address can issue a certification or permit to any unit, and that the record carries the issuer's address, so a test lab's signature means the lab signed. The contract contains no check that would stop a third party.

**Under the current code, that does not work yet.** Issuing one needs the unit's record in the transaction, and the unit's record is an object owned by the maker's address. Sui accepts an owned object only in a transaction its owner signs. So today:

- only the maker can record a certification or permit on its own unit;
- the issuer address on it is the maker's;
- the request flow in the contract (`request_attestation`, then `fulfill_request` by the named issuer) runs into the same limit, because fulfilling also needs the unit's record.

Until the contracts change, read a certification as the maker's public, dated statement that a check was done, and follow its link to the certifier's own report. Letting a certifier sign on the unit's record directly is planned for a later version.

## Naming conventions

A consistent `type` prefix makes certifications filterable:

- `audit:` for a dated review, such as `audit:firmware-2027q1`
- `license:` for an authorization in a regulated domain
- `skill:` for a tested capability, such as `skill:night-landing-v2`
- `identity:` for a claim tying the unit to another system, such as a serial number scheme

See [attestation types](/reference/attestation-types) for the full list.

## Revocation

A certification or permit can be marked revoked; it is never deleted, so the history stays visible. Readers should always check the `revoked` flag.

Only the address that issued it can revoke it, and the call needs the record itself, which the contract sends to the maker's address. Today the issuer and the maker are the same address, so the maker can revoke. Once certifiers can issue on their own, they will also need a way to revoke without the maker's help; the current code does not have one.

## How a reader should weigh a certification

The contract stores the records; it does not score them. A reader, such as an insurer, a customer or an investigator, should look at:

1. **Who signed it.** Today that is always the maker's address.
2. **What it links to.** A certification that points to a specific test report is stronger than a line of text.
3. **Whether it is revoked**, and for a permit, whether it is within its validity window.
4. **When it was issued**, relative to the unit's registration and firmware hash.

## Cost and spam

Issuing a certification, permit or operator record costs a 0.001 SUI fee, paid into an on-chain treasury that only the council (a provisional 2-of-3 multisig, all three keys held by willtard) can pay out; the fees fund nothing today. Because only the maker can attach records to its own units, nobody else can flood a unit's record with certifications under the current code.

## Further reading

- [A public identity registry for robots](/concepts/civil-registry): the overall model
- [Attestation types](/reference/attestation-types): naming conventions
- [Contract reference](/reference/agent-registry#issue-attestation-entry): `issue_attestation_entry`, `issue_permit_entry`, `revoke_attestation`, `revoke_permit`
