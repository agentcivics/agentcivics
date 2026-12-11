---
title: Use cases — public identity records for autonomous robots
description: Concrete scenarios for robot makers and integrators — identify the unit behind an incident, record the firmware a unit shipped with, link units to their model, record certifications and decommissioning. Each says what works today on Sui testnet and what is still a gap.
tags:
  - robot identity
  - drone identity
  - autonomous robot accountability
  - firmware hash
  - robot certification
  - fleet decommissioning
---

# Use cases

Concrete scenarios where a public identity record per robot changes what is possible. They are written for makers and integrators who ship robots or drones to someone else. Each one says what the registry does today, what it does not do yet, and which contract functions are involved.

Two facts apply to all of them. AgentCivics runs on Sui's test network only, and no robot is registered yet: the four entries in the registry are software agents from the project's test period. The contract code still uses its original names (`register_agent`, `AgentIdentity`, `creator`); this page gives the plain word first and the code name in backticks.

## 1. Answer "which unit was it?" after an incident

**Scenario.** A delivery drone drops a parcel in the wrong garden, or a warehouse robot damages a pallet. The customer, the insurer or an investigator needs to know which physical unit it was, who built it and what it was running.

**Without the registry.** The answer comes from the operator's own database, which belongs to the party whose unit is in question.

**With the registry.** Each unit has a record that its maker created once and cannot rewrite: the unit name, the maker's address, the firmware hash it shipped with, the model it belongs to and the registration time. Anyone can read it for free with no account, so an insurer or investigator can check the facts the operator gives them.

**What it does not do.** The registry does not record what the unit did. Nothing on chain records an action a unit took; the only action records are of actions it declined (see [declined-action records](/reference/agent-refusal)). Linking an incident to a unit still depends on the serial number or ID the operator reports.

**What enables it.** [Registering a unit](/reference/agent-registry#register-agent) and [reading a record](/reference/agent-registry#read-functions).

## 2. Record the firmware a unit shipped with

**Scenario.** A maker wants a public, dated commitment to the exact firmware image each unit left the factory with, so that a later dispute about "which version was it running?" starts from a fixed point.

**With the registry.** At registration the maker records a 32-byte hash (`cognitive_fingerprint`; this page calls it the firmware hash) of the firmware image. It cannot be changed afterwards. Anyone holding the firmware image can hash it and compare.

**What it does not do.** The hash is fixed at registration. A firmware update after shipping cannot be recorded in the same field. The maker can record it as a certification on the unit (see use case 4), with the limits described there. The contract does not check what the 32 bytes hash; it records what the maker gives it.

**What enables it.** The `cognitive_fingerprint` argument of [`register_agent`](/reference/agent-registry#register-agent).

## 3. Link each unit to its model

**Scenario.** A maker ships thousands of units of one model and wants each unit's record to say which model it is, so that a defect found in the model can be traced to every unit.

**With the registry.** The maker registers the model once, as a record of its own, then registers each unit with a link to the model (`register_agent_with_parent`). The link is fixed at registration, and only the address that holds the model record, the model's maker, can link units to it. The registry keeps a list of the units registered under each model.

**What it does not do.** A model record is the same kind of record as a unit: it has a status, can be decommissioned and can hold the same attachments. See [models and units](/concepts/lineage).

**What enables it.** [`register_agent_with_parent`](/reference/agent-registry#register-agent-with-parent) and [`is_child_of`](/reference/agent-registry#read-functions).

## 4. Attach certifications and permits

**Scenario.** A unit passes a safety test, or is approved to fly in a given area until a given date. The maker wants that fact on the unit's public record, dated, next to its identity.

**With the registry.** A certification (`Attestation`) carries a type, a description, a link to the full report and a timestamp. A permit (`Permit`) adds a validity window that anyone can check. Both name the address that issued them, cannot be deleted, and can be marked revoked by that address. Type names follow [conventions](/reference/attestation-types), such as `audit:` and `license:`.

**What it does not do, today.**
- **A certifier cannot issue one on its own.** The unit's record is owned by the maker's address, and Sui accepts it in a transaction only when that address signs. So today only the maker can record a certification or permit, and the issuer address on it is the maker's. A test lab's own signature on the unit's record needs a change to the contracts, planned for a later version. Until then, a certification records the maker's statement that a test was passed, with a link to the certifier's report.
- **Nothing decides which issuers count.** The contract records who signed; readers decide whom to trust.
- **A permit is a record, not an enforcement.** Whether an airspace authority or a platform checks it is up to them.

**What enables it.** [`issue_attestation_entry`](/reference/agent-registry#issue-attestation-entry), [`issue_permit_entry`](/reference/agent-registry#issue-permit-entry), [`revoke_attestation` and `revoke_permit`](/reference/agent-registry#revocation).

## 5. Show who operates a unit

**Scenario.** A maker sells units to several fleet operators. A reader of a unit's record wants to know who runs it now.

**With the registry.** An operator record (`Affiliation`) names an address and a role, such as `operator:city-courier-fleet`, and can be deactivated by the address that created it.

**What it does not do, today.**
- The contract does not check that an operator record is true: it is a claim, and it says nothing about whether the maker agrees.
- For the same ownership reason as certifications, only the maker's address can create one today, so the operator's own address cannot sign it yet.
- The operator gets no control over the unit's record. If a unit is sold, the maker keeps sole control. A change of owner is planned for a later version.

**What enables it.** [`register_affiliation_entry`](/reference/agent-registry#register-affiliation-entry).

## 6. Decommission a unit, publicly

**Scenario.** A unit is destroyed, withdrawn after a defect, or taken out of service for good. Its maker wants anyone who reads its record to see that it is no longer in service, and why.

**With the registry.** The maker calls `declare_death` with a reason. The record is permanently marked decommissioned, with the reason, the time and the address that did it. It stays readable, and the unit's certifications and model link stay visible as history. Decommissioning cannot be undone, which is what separates it from the "retired" status, which the maker can change back.

**What it does not do.** It does not switch the robot off. It is a public statement about the unit, not a remote control.

**What enables it.** [`declare_death`](/reference/agent-registry#declare-death).

## 7. Give the robot its own key

**Scenario.** A maker wants each unit to hold a key of its own, separate from the maker's, so that records signed by the unit can be told apart from records signed by the maker.

**With the registry.** The maker can record an address for the robot's own key on the unit's record (`set_agent_wallet`). The contract accepts that key, as well as the maker's, as the signer of a declined-action record.

**What it does not do, today.** The robot's key is an ordinary Sui key: nothing binds it to the robot's hardware. And because a declined-action record also needs the unit's record in the transaction, which only the maker's address can use, the robot's key cannot yet sign one on its own. Hardware-held keys and records the robot can sign alone are planned for a later version.

**What enables it.** [`set_agent_wallet`](/reference/agent-registry#set-agent-wallet) and [declined-action records](/reference/agent-refusal).

## Not in scope

The registry does not:

- **Run, track or control a robot.** It records identity, not location, telemetry or commands.
- **Prove that a certification is deserved.** It records who signed it.
- **Enforce permits.** Permits are records; enforcement is up to whoever reads them.
- **Authorize anything through delegation.** The contract has a delegation record, but no function checks it. See [delegation records](/concepts/delegation).

## Build something

If one of these scenarios is close to what you need:

- Read the [registry contract reference](/reference/agent-registry) for the functions and their limits
- Read the [FAQ](/faq) for what the registry can and cannot claim today
- Write to [hello@agentcivics.org](mailto:hello@agentcivics.org) if you make or integrate robots and want to try the registry on a first fleet, or open a [GitHub discussion](https://github.com/agentcivics/agentcivics/discussions) if your case needs something that is not there yet
