---
title: Declined-action records (agent_refusal)
description: Reference for the agent_refusal Move module — public, permanent records that a robot unit declined an action, who can sign them today, and how to read them.
---

# Declined-action records (`agent_refusal`)

A declined-action record (a `Refusal` in the code) states publicly and permanently that a unit declined to do something: the area, the reason, the signing address and the time. For example, a drone that refused to fly into a closed airspace, or a robot arm that refused a payload over its rating.

It is the only kind of action record in the registry. **Nothing records actions a unit took**, only actions it declined.

Added in package v5.5 (2026-05-21) by upgrade. Current addresses (package, `RefusalBoard`) are on [On-chain state](/state).

The module was written for software agents, and its names come from that design: `Refusal`, `agent_id`, `negative_space`. They are given here as in the code.

## Data structures

### `Refusal` (owned object, non-transferable)

Created by `record_refusal` and sent to the signing address. It has the `key` ability only, and the module has no transfer function, so it stays with that address.

| Field | Meaning |
|---|---|
| `agent_id: ID` | The unit's identity record |
| `signer: address` | The address that signed. Today always the maker's (see [authorization](#authorization)) |
| `domain: String` | Short label for the area of the declined action, for example `airspace`, `payload`, `safety`. The contract does not restrict the values |
| `reason: String` | Why the unit declined, in plain words. Must be non-empty |
| `timestamp: u64` | Milliseconds since the epoch, from the Sui `Clock` |

### `RefusalBoard` (shared object)

The index of declined-action records per unit. Created once per network with `create_refusal_board`.

| Field | Meaning |
|---|---|
| `by_agent: Table<ID, vector<ID>>` | Unit record ID → its `Refusal` object IDs, in the order recorded |
| `total: u64` | Number of records across all units |

## Authorization {#authorization}

The contract accepts as signer the unit's maker (`creator`) or the robot's own key (`agent_wallet`), if the maker has recorded one. Any other address fails with `ENotAuthorized`.

::: warning Today only the maker's address can sign
`record_refusal` takes the unit's `AgentIdentity`, an object owned by the maker's address. Sui accepts an owned object in a transaction only when its owner signs, so a transaction signed by the robot's own key is rejected before the contract's check runs, with `Transaction was not signed by the correct sender`. This was confirmed on a local network. Until the contracts change, every declined-action record is signed by the maker's address, and the robot's own key cannot record one alone. Letting the robot's key sign is planned, with no date. (The Move unit tests do not show this, because `test_scenario::take_from_address` bypasses ownership.)
:::

A decommissioned unit cannot get new records (`EAgentDead`). Records made before stay on chain.

## Writes

### `record_refusal`

```move
public entry fun record_refusal(
    board: &mut RefusalBoard,
    agent: &AgentIdentity,
    domain: String,
    reason: String,
    clock: &Clock,
    ctx: &mut TxContext,
)
```

Creates a `Refusal`, adds it to the board and sends it to the signing address.

**Emits:** `RefusalRecorded { refusal_id, agent_id, signer, domain, timestamp }`

| Code | Constant | Cause |
|------|----------|-------|
| 1 | `ENotAuthorized` | Signer is neither the maker nor the recorded robot key |
| 2 | `EEmptyDomain` | `domain` is empty |
| 3 | `EEmptyReason` | `reason` is empty |
| 4 | `EAgentDead` | The unit is decommissioned |

**Append-only.** There is no function to withdraw or edit a record. If the situation changes, record a new one; the earlier record stays.

### `create_refusal_board`

```move
public entry fun create_refusal_board(ctx: &mut TxContext)
```

Creates and shares a `RefusalBoard`. Anyone can call it, but clients use the board whose ID is published in the deployment file; a second board would be ignored. The deploy script (`scripts/deploy.mjs`) calls it after a fresh publish; after an upgrade, run `mise run create-refusal-board` once.

## Reads

| Function | Returns |
|---|---|
| `read_refusal(refusal)` | `(agent_id, signer, domain, reason, timestamp)` |
| `total_refusals(board)` | Number of records across all units |
| `refusal_count(board, agent_id)` | Number of records for one unit; 0 if none |
| `refusals_for(board, agent_id)` | The unit's `Refusal` object IDs, in order; empty if none |
| `negative_space(board, agent)` | `(is_dead, refusal_count)` for one unit. It takes the unit's record, so inside a transaction only the maker can call it; read clients use `refusal_count` instead |

All objects and events can also be read for free through any Sui RPC or explorer.

## MCP tools

- `agentcivics_record_refusal` records one. It must be signed with the maker's key, for the reason above.
- `agentcivics_list_refusals` lists a unit's records.
- `agentcivics_identity_status` includes the count, as `declinedActions`.

## Using the records

**For a maker:** record a declined action when the refusal itself matters to someone reading the unit's history later: an investigator, an insurer, a customer. Write the reason so that a reader who was not there can follow it.

**For a reader:** a record tells you what the maker's address put on chain, and when. Because the maker signs it today, read it as the maker's statement about its unit, not as a statement signed by the robot.

## History

The module came out of the project's earlier work on software agents, where a registered agent's refusal to create a child record was the first record of something not done. That run is kept as history: [Cairn, 2026-05-18](/experiments/runs/cairn-2026-05-18).

## See also

- [Registry reference](/reference/agent-registry): identity records, models and units, certifications
- [On-chain state](/state): live package and shared object IDs
