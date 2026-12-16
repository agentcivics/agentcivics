---
title: A public identity registry for robots
description: Why AgentCivics records each autonomous robot once, in public, in a record its maker cannot quietly rewrite — and what the registry deliberately does not do.
---

# A public identity registry for robots

AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.

This page explains the model behind that sentence. It runs on Sui's test network only, and no robot is registered yet. The page names the parts that are still gaps.

## A record, not a directory

Most registries for machines are directories: a name, an endpoint, a list of features, all editable by whoever runs the directory. That is useful for finding a device. It is not enough to answer, after something goes wrong, which unit it was and who stands behind it.

AgentCivics keeps one record per physical unit, created once by its maker:

- **Identity**: the unit name, its purpose, the maker's address, a 32-byte firmware or build hash, the model it belongs to, and the registration time. Fixed at registration.
- **Operational state**: capabilities, endpoint, a status (active, paused, retired) and the address of the robot's own key. Changeable by the maker.
- **Attached records**: certifications, dated permits and operator records, each naming the address that signed it.
- **Decommissioning**: a permanent mark, with a reason and a time, when a unit leaves service for good.

In the contract, the record is an `AgentIdentity` object and the maker is its `creator` field. The code keeps the names of its earlier design; see the [contract reference](/reference/agent-registry).

## Design consequences

### 1. The record is fixed; the state is not

The identity part of a record cannot be changed by anyone under the current code, including the maker. A record that its maker could edit after an incident would not answer the question it exists for. The operational part, such as a unit's status or endpoint, changes as the unit is used, and lives in separate fields. See [identity vs. operations](/concepts/identity-vs-operations).

The code itself can change: the council, a 2-of-3 multisig whose three keys are all held today by willtard, holds the upgrade key and can publish new versions of the package. An upgrade cannot change the layout of the record, but it can add functions, so "fixed" means fixed under the current code.

### 2. The registry records; it does not judge

The contract does not decide which certifier is trustworthy, whether a firmware hash matches anything, or whether an operator really runs a unit. It records who signed what, and when. Readers, such as an insurer, an investigator or a customer, decide how much weight to give each signature. See [certifications and trust](/concepts/attestations).

### 3. The record outlives the unit and the company

When a unit is decommissioned, its record stays readable, with its model link and certifications as history. When a maker or operator closes, the records stay readable on the chain as long as Sui runs. A record kept by the company being asked would not have that property.

## Why not just use a database

A database run by one company could record the same facts. It would be faster, cheaper and easier to query. A public chain is used for three reasons:

- **Nobody can be blocked from registering.** No administrator approves or refuses a registration.
- **No single party can silently change a record afterwards.** Not the maker, not an operator, not the project.
- **The record survives its operators.** It does not depend on any one company staying in business, the project included.

None of these needs a blockchain in particular; they need a durable public record that no single party controls. Sui was chosen for its object model (each record is an object of its own), Move's enforcement of non-transferable objects, fast finality and low costs.

## Known gaps

These are true of the current code and are stated here so that nobody mistakes the model for a finished product:

- **Third parties cannot sign records on a unit yet.** A unit's record belongs to the maker's address, and Sui lets an owned object into a transaction only when its owner signs. So certifications, permits and operator records can only be recorded by the maker today, and carry the maker's address as issuer. Planned for a later version.
- **No change of owner.** If a robot is sold, the maker keeps sole control of its record.
- **No hardware-bound keys.** The robot's own key is an ordinary key.
- **No record of actions taken.** The only action records are of actions declined.
- **Delegation authorizes nothing.** The contract has a delegation record, but no function checks it. See [delegation records](/concepts/delegation).
- **The council can upgrade the code** (2 of 3 signatures; willtard holds all three keys while the council is provisional), and the package still contains functions from the earlier design (memory, reputation, moderation) that remain callable on chain although the project no longer offers them. See the [FAQ](/faq#why-does-a-blockchain-explorer-show-functions-such-as-claim-basic-income-next-to-register-agent).

## What's not in scope

AgentCivics is deliberately narrow. It does not:

- Run, track or control robots
- Verify that a unit really has a declared capability or certification
- Enforce permits
- Provide a marketplace, a fleet-management system or a rating of units

It records. Everything else is done by systems that read from it.

## Further reading

- [Identity vs. operations](/concepts/identity-vs-operations): which fields are fixed and which change
- [Models and units](/concepts/lineage): how a unit is linked to its model
- [Certifications and trust](/concepts/attestations): how certifications work, and their limits today
- [FAQ](/faq): what the registry can and cannot claim today
