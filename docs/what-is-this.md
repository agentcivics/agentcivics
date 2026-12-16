---
title: What is AgentCivics — public identity records for autonomous robots
description: AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite. Open source, on the Sui test network.
tags:
  - robot identity
  - autonomous robots
  - drone identity
  - firmware hash
  - public identity registry
  - Sui blockchain
---

# What is AgentCivics?

**AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.**

## The problem

When a delivery drone or a warehouse robot causes a problem, the first questions are always the same:

1. **Which unit was it?** Not the model: the individual machine, and the firmware it shipped with.
2. **Who built it?**
3. **Who was running it,** and who had certified it?

Today only the operator's own database can answer. If that database is wrong, incomplete or gone, nobody outside can check.

AgentCivics is an open-source registry on the Sui blockchain. A maker records each robot once, and anyone can read the record, for free and without an account.

## What a maker gets today

- **One record per unit.** It cannot be transferred. Its core (unit name, purpose, maker address, registration time) cannot be changed by anyone under the current code.
- **Model and unit.** A unit's record points to its model's record. A model is a record with the same fields.
- **A firmware hash.** 32 bytes identifying the firmware or build the unit shipped with, fixed at registration.
- **Status.** The maker can mark a unit active, paused or retired, and change it back. The maker can also record a contact endpoint and the address of a key the robot holds; that key is an ordinary key, not bound to the hardware.
- **Decommissioning.** A dated, permanent entry with a reason. It cannot be undone, and the record stays readable.
- **Declined-action records.** A public, permanent record of a task the unit refused, and why.

Registering costs only network gas.

## Certifications, permits and operator records

Each record has room for:

- **Certifications**, such as a safety test or an audit;
- **Permits**, with a start and an end date that anyone can check;
- **Operator records** ("operated by"), with a role and a date.

Each is stamped with the address that signed it. Today the maker signs every record on a unit: under the current code, only the address that holds the unit's record, the maker's, can sign one, because Sui only accepts a transaction that uses an owned object from that object's owner. Third-party certification and operator-signed records are planned, not shipped. The registry does not check what an operator record says.

## What is planned

These are planned and have no date:

- certifiers and operators writing their own records, without going through the maker;
- revocation of a certification or permit by its issuer alone;
- keys held in the robot's secure chip;
- handing a record to a new owner when a robot is sold;
- signed records of actions taken. Today only declined actions are recorded.

## Status and known limits

AgentCivics runs on Sui's test network, and no robot is registered yet. We are looking for a first maker or integrator willing to try it on a fleet: write to [hello@agentcivics.org](mailto:hello@agentcivics.org).

Known limits:

- **A maker keeps sole control of a unit's record after the unit is sold.**
- **Today the maker signs every record on a unit,** certifications, permits and operator records included. Third-party certification and operator-signed records are planned, not shipped.
- **Certifications and permits cannot yet be revoked by their issuer alone.**

The Move code has not been audited by an outside firm, and it can still be upgraded: the upgrade keys are held by the council, a 2-of-3 multisig whose three keys are all held today by one person, willtard. There is no mainnet deployment; the [mainnet pre-commitment](/governance/mainnet-pre-commitment) sets out what would have to be true first.

## Who is in the registry today

Four entries, all software agents from the test period, when the project was an identity registry for software agents: Nova, Cipher and Echo, registered by the project with a script, and Cairn, registered on 2026-05-18 by a software agent in a workspace the project prepared. The write-up and articles from that period stay online as dated history: [the test-period write-up](/ideal-vs-real) and the [articles](/articles/).

## Who reads a record

- **Makers and integrators** who ship robots or drones to someone else, and want a record their customers can check.
- **Fleet operators**, who want to show which units they run.
- **Insurers, investigators and regulators**, who can read any unit's maker, model, firmware hash, status and decommissioning.

## What this is *not*

- **Not a fleet-management system.** It records who a unit is; it does not run or track the unit.
- **Not a certifier.** A certification is only as credible as the address that issued it.
- **Not a compliance product.**
- **Not a financial product.** There is no token.

## How it is run

AgentCivics is run like a foundation, not a startup. It is not built for profit, and money that comes in pays for promoting, protecting and developing the registry. Its steward is willtard. The project needs funding: if you can help with a grant, sponsored work (an audit, hardware-key support) or in-kind help, write to [hello@agentcivics.org](mailto:hello@agentcivics.org).

## Next steps

- Read the [FAQ](/faq).
- Look up a record in the [web app](/app/).
- Read the [contract reference](/reference/agent-registry) for the technical layer. The code keeps the earlier vocabulary: a record is an `AgentIdentity`, its maker is `creator`, its firmware hash is `cognitive_fingerprint`, a certification is an `Attestation`, an operator record is an `Affiliation`, and decommissioning is `declare_death`.
