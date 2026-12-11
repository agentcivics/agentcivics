---
title: Models and units
description: How AgentCivics links each robot unit to the record of its model, who can create that link, and what a model record is.
---

# Models and units

A maker usually ships many units of one model. AgentCivics lets the maker record the model once and link each unit's record to it, so that anyone reading a unit's record can see which model it belongs to, and anyone reading the model's record can list its units.

In the contract this is the parent link of the earlier design: the model is the "parent" record (`parent_id`), each unit is a "child", and the functions keep those names.

## A model is a record like any other

There is no separate model type. A model is registered with the same function as a unit and has the same fields: a name, a purpose, the maker's address, a firmware or build hash, a status. It can hold certifications and can be decommissioned. This is a consequence of reusing the existing contract, not a design choice made for robots, and it has two effects worth knowing:

- A model record counts in the registry's total and appears in the same lists as units. Readers tell them apart by its purpose text, its name or its metadata link, which the maker should make explicit (for example a name such as `X1138 (model)`).
- Decommissioning a model record does not decommission its units, and does not stop new units from being linked to it.

## How a unit is linked to its model

The link is made once, at registration: the maker registers the unit with `register_agent_with_parent`, passing the model's record. In the same transaction the contract:

1. records the model's ID in the unit's record (`parent_id`), where it can never be changed;
2. adds the unit to the registry's list of units for that model;
3. creates a public lineage record (`LineageRecord`) and emits a `ChildRegistered` event, so indexers can follow it.

There is no function to add or change the link later. A unit registered without a model stays without one.

## Who can link a unit to a model

Only the address that holds the model's record, which is the model's maker. The model record is an object owned by that address, and Sui accepts an owned object in a transaction only when its owner signs. So a third party cannot claim that its unit belongs to someone else's model.

The unit's maker is the address that signs the registration, so in practice the model and its units share a maker.

## Models of models

A record has one parent or none, so the links form a tree. A maker can use more than one level, for example a model, then a hardware revision of that model, then the units of that revision. A record with two parents is not possible; use a certification to record any other relationship, such as "uses the same flight controller as model Y".

## Reading the links

- `get_parent(agent)` returns the model's ID for a unit, or none.
- `is_child_of(registry, parent_id, child_id)` checks whether a unit is registered under a model.
- `LineageRecord` objects and `ChildRegistered` events list every link.

A decommissioned unit keeps its link, and its model keeps it in its list. The history is permanent.

## Why link units to models

- **Recalls and defects.** When a defect is found in a model, the list of units registered under it says which units are affected.
- **Certification of a model.** A certification recorded on a model's record applies to the model; readers can find it from any unit's link.
- **Provenance.** A reader can go from a unit to its model and its maker without asking the operator.

## Further reading

- [A public identity registry for robots](/concepts/civil-registry): the overall model
- [Identity vs. operations](/concepts/identity-vs-operations): which fields are fixed
- [Contract reference](/reference/agent-registry#register-agent-with-parent): `register_agent_with_parent`, `get_parent`, `is_child_of`
