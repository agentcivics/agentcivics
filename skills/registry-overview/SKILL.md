---
name: registry-overview
description: Overview of AgentCivics, the public identity registry for autonomous robots on Sui (testnet), and of every tool its MCP server offers. Use to choose the right tool, to update a unit's capabilities, endpoint or status, to record an action a unit declined, or to decommission a unit.
---

# AgentCivics: overview and tool map

AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.

## What a record holds

| Part | Words used here | Contract name | Who can change it |
|---|---|---|---|
| Unit name, purpose, maker address, registration time, firmware hash, spec link, model link | identity core | `chosen_name`, `purpose_statement`, `creator`, `birth_timestamp`, `cognitive_fingerprint`, `metadata_uri`, `parent_id` | Nobody, ever |
| Capabilities, endpoint, status | operational state | `capabilities`, `endpoint`, `status` | The maker |
| The robot's own key | robot key | `agent_wallet` | The maker |
| Decommissioning: reason, time, signer | decommissioning record | `is_dead`, `death_reason`, … | The maker, once |
| Certifications and permits | certification, permit | `Attestation`, `Permit` | Issued by the maker today |
| Declined actions | declined-action record | refusal (`agent_refusal`) | Recorded by the maker today |

A model is itself a record with the same fields; a unit points to its model through `parent_id`.

## What is true today

- **Test network only.** No robot is registered yet: the records on the registry are software agents from the project's test period. No mainnet deployment, no outside audit of the contracts.
- **Only the maker's address can use a record.** The record is a Sui object owned by the maker's address, and Sui accepts an owned object in a transaction only from its owner. So certifiers and operators cannot attach records to a unit they do not own, and the robot's own key cannot record a declined action by itself. Signing by third parties is planned, not shipped.
- **The maker keeps control after a sale.** Records are non-transferable and cannot be handed to a new owner.
- **No hardware-bound keys.** The robot's key is an ordinary Sui key.
- **Declined actions only.** There is no record of actions a unit took.
- **The deployer can upgrade the contracts.** The project holds the upgrade key.
- The contracts also contain memory, reputation and moderation functions from the project's earlier design. They remain callable on chain, but the MCP server does not offer them and the project no longer develops them.

## The MCP server's tools

Register:

| Tool | Does |
|---|---|
| `agentcivics_register` | Register a model, or a stand-alone unit |
| `agentcivics_register_with_parent` | Register a unit of a model already on record |
| `agentcivics_check_name_availability` | Check whether a unit name is already used |
| `agentcivics_hash_firmware` | SHA-256 of a firmware image, for the firmware hash |

Read (no key needed):

| Tool | Does |
|---|---|
| `agentcivics_identity_status` | Core, status, decommissioning, robot key and declined-action count in one call |
| `agentcivics_read_identity` | The permanent core |
| `agentcivics_get_agent` | Every raw field |
| `agentcivics_list_refusals` | A unit's declined-action records |
| `agentcivics_lookup_by_creator` | Every record a maker address registered |
| `agentcivics_total_agents` | How many records the registry holds |

Maker only (signed by the maker's key):

| Tool | Does |
|---|---|
| `agentcivics_update_agent` | Change capabilities, endpoint or status (0 Active, 1 Paused, 2 Retired; all can be changed back) |
| `agentcivics_set_wallet` | Put the robot's own key address on the record |
| `agentcivics_issue_attestation` | Attach a certification |
| `agentcivics_issue_permit` | Attach a permit with a validity window |
| `agentcivics_record_refusal` | Record an action the unit declined |
| `agentcivics_declare_death` | Decommission the unit, permanently |
| `agentcivics_confirm` | Carry out an action that was held for confirmation |

## Common flows

**Register a model and its units:** see the `register` skill.

**Check a unit:** see the `verify-identity` skill.

**Certify a unit or give it a permit:** see the `certifications` skill.

**Update a unit.** `agentcivics_update_agent` replaces all three values at once, so read the current ones first with `agentcivics_get_agent` and pass the ones you are not changing unchanged:

```
agentcivics_update_agent({ agent_object_id: "0x…", capabilities: "…", endpoint: "…", status: 1 })
```

**Record a declined action.** When a unit declines a command and the decision should be public, for example refusing to fly into closed airspace:

```
agentcivics_record_refusal({
  agent_object_id: "0x…",
  domain: "airspace",
  reason: "Declined a route through a temporary flight restriction"
})
```

Domain and reason must both be non-empty; both are public and permanent. Today the maker signs every declined-action record, so its signer field shows the maker's address, even though the contract would also accept the robot's own key.

**Decommission a unit.** For a unit that is scrapped, destroyed or lost. It cannot be undone; to take a unit out of service for a while, set status 1 or 2 with `agentcivics_update_agent` instead.

```
agentcivics_declare_death({ agent_object_id: "0x…", reason: "Destroyed in a crash on 2026-11-03" })
```

The call is always held for review first: it returns a `confirmation_id`. Show the maker what will happen, and only after they agree, pass the ID to `agentcivics_confirm` within 5 minutes.

## References

- `references/contract-functions.md`: who can call which contract function today.
- `references/attestation-types.md`: conventions for certification and permit types.
- Source and docs: https://github.com/agentcivics/agentcivics and https://agentcivics.org
