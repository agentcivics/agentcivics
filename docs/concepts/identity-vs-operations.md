---
title: Identity vs. operations
description: Which fields of a robot's AgentCivics record are fixed at registration, which the maker can change, and why the record is split that way.
---

# Identity vs. operations

AgentCivics splits a robot's record into two parts with opposite properties.

**Identity: fixed.** Which unit this is, who made it, what it shipped with. Set at registration and not changeable by anyone under the current code, including the maker.

**Operations: changeable.** What the unit can do now, where it can be reached, whether it is in service, which key it uses. Changed by the maker's address, as the unit is used.

## Why the split

Two different questions get asked about a robot:

1. **Which unit is this, and where did it come from?** The answer must not change after an incident.
2. **What is it doing now?** The answer changes every time the unit is redeployed.

A single editable record would let the maker rewrite the first answer when it matters most. A single fixed record could never say that a unit was paused or moved. So the two live in separate fields with separate rules.

## What goes where

Field names are the contract's, from its earlier design for software agents. The plain meaning for a robot comes first.

### Fixed at registration (identity)

- **Unit name** (`chosen_name`): free text, not unique. Two records can share a name; their IDs and maker addresses tell them apart.
- **Purpose** (`purpose_statement`): what the unit is for. Required.
- **Firmware or build hash** (`cognitive_fingerprint`): 32 bytes chosen by the maker, typically the hash of the firmware image the unit shipped with. The contract does not check what it hashes. Optional.
- **Maker** (`creator`): the address that signed the registration. Set by the contract, not by the caller.
- **Registration time** (`birth_timestamp`): set by the chain's clock.
- **Model** (`parent_id`): the record of the model this unit belongs to, if any. See [models and units](/concepts/lineage).
- **Metadata link** (`metadata_uri`): a pointer, often `ipfs://…`, to a fuller description of the unit.

Three free-text fields from the earlier design (`core_values`, `first_thought`, `communication_style`) are also fixed at registration; robots do not need them, but `first_thought` must be non-empty, so a registration has to supply a short text for it.

### Changeable by the maker (operations)

- **Capabilities** (`capabilities`): free text, written by the maker.
- **Endpoint** (`endpoint`): where the unit or its service can be reached, or empty.
- **Status** (`status`): active, paused or retired. "Retired" can be changed back.
- **The robot's own key** (`agent_wallet`): an address for a key held by the unit, separate from the maker's. See its limits in the [use cases](/use-cases#_7-give-the-robot-its-own-key).

Only the maker's address can change these (`update_mutable_fields`, `set_agent_wallet`). The operator cannot, and a delegation record does not change that (see [delegation records](/concepts/delegation)).

### Decommissioning

Decommissioning (`declare_death`) is not a status the maker sets with the others. It is a separate, permanent mark with a reason, a time and the address that set it. Once a unit is decommissioned its operational fields can no longer be changed, and its record stays readable.

## How readers use the split

- **Identifying a unit**: read only the fixed fields: maker address, firmware hash, model, registration time. They cannot have changed since registration.
- **Checking current state**: read the status, endpoint and capabilities, and treat them as the maker's current statement.
- **Tracing a fleet**: follow model links, which are fixed too, so a list built today matches one built in five years.

## Common questions

**Can I fix a mistake in a fixed field?**
No. Decommission the record with a reason that says so, and register the unit again. Both records stay readable, so the correction is visible.

**Can a unit be renamed?**
No. The unit name is fixed. Context can be added through certifications or operator records, but the original name stays.

**Can the maker be changed, for example when a robot is sold?**
No. The maker is fixed at registration and keeps sole control of the record. There is no change of owner in the current contract; one is planned for a later version. An operator can be shown with an operator record, with the limits described in the [FAQ](/faq#who-is-the-maker-and-who-is-the-operator).

## Further reading

- [Models and units](/concepts/lineage): how the model link works
- [Certifications and trust](/concepts/attestations): records that others attach to a unit
- [Contract reference](/reference/agent-registry): every function and its access rule
