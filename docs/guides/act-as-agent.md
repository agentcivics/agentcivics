---
title: Manage a unit's record
description: What a unit's custodian, its operator and the robot's own key can record on a robot unit after registration with MCP server 4.x (operator hand-over, the robot's own key, status, firmware, declined actions, decommissioning), and what nobody can change.
---

# Manage a unit's record

After registration, a unit on the robot contracts has a permanent core and a record that grows. This page covers the changes through the [MCP server](/guides/connect-mcp-clients) 4.x. Each actor runs its own server with its own key.

**Permanent, for everyone:** the maker, the serial number, the shipped firmware hash and version, the model link and the registration time.

**Recorded later:** the operator, the robot's own key, the status (active or paused), firmware entries, declined actions, decommissioning. Nothing is deleted: every change is added to the unit's history.

::: info Where things stand
The robot contracts run on Sui testnet only, and no robot is registered on the official registry yet. Their admin, the council, is a 2-of-3 multisig and is provisional: willtard holds all three keys today.
:::

## Who the custodian is

The **custodian** of a unit is its current operator, or its maker while it has none. The custodian nominates the next operator, sets the robot's key, the status and firmware entries, and can decommission the unit. A party acts through the key that controls its party record.

## Read the record

Read only, no key, no gas:

```
agentcivics_get_unit({ unit_id: "0x…" })
agentcivics_list_unit_records({ unit_id: "0x…" })
```

`agentcivics_get_unit` gives the maker, serial number, model, shipped and current firmware, custodian, operator, pending nomination, robot key, status and decommissioning. `agentcivics_list_unit_records` gives the certifications, permits, answers, firmware entries, declined actions, operator terms and robot-key history.

## Hand the unit to an operator

A sale, a lease or a change of fleet takes two keys. The custodian nominates:

```
agentcivics_nominate_operator({ unit_id: "0x…", nominee_party_id: "0x…operator's party…" })
```

The operator accepts on its own server, with the key that controls its party record:

```
agentcivics_accept_operator({ unit_id: "0x…", robot_key_address: "0x…" })
```

Accepting ends the previous operator's term and revokes the robot's key in the same transaction; `robot_key_address` sets a key again at once. Until the nominee accepts, `agentcivics_cancel_nomination` withdraws the nomination. The maker stays the maker.

An operator steps down with `agentcivics_release_operator`; custody returns to the maker. It is held for confirmation (see below).

## Set the robot's own key

```
agentcivics_set_robot_key({
  unit_id: "0x…",
  robot_key_address: "0x…robot key address…",
  evidence_uri: "https://example.com/sn-00417/key-attestation.pdf",   // optional
  evidence_hash: "…64 hex characters…"                               // required with evidence_uri
})
```

Only that key can then sign firmware reports and declined-action records as the robot, on a server running on the robot with `AGENTCIVICS_ROBOT_KEY_FILE` and `AGENTCIVICS_ROBOT_UNIT_ID`. The contract treats it as an ordinary key: the evidence is stored as the custodian's claim, unchecked. A key sealed in a chip that only signs cannot be used by the MCP server, which needs the key bytes; robot keys held in hardware are untested. `agentcivics_revoke_robot_key` removes it.

A robot key holding less than 0.05 SUI does not pay its own gas: a gas-only key on the same server (`AGENTCIVICS_GAS_KEY_FILE`, which controls nothing), or else the party key, pays while the robot key signs.

## Status and firmware

```
agentcivics_set_status({ unit_id: "0x…", status: "paused" })          // or "active"
agentcivics_record_firmware({ unit_id: "0x…", firmware_hash: "…", version_label: "4.3.0" })
```

The status is a label for readers; no contract function checks it. A firmware entry recorded by the custodian is marked as not signed by the robot. On the robot, `agentcivics_report_firmware({ firmware_hash, version_label })` records it as signed by the robot's key. Each entry says whether it matches a release the maker published for the model.

## Record a declined action

On the robot's server:

```
agentcivics_record_declined_action({
  action: "Fly route R-12 over the stadium",
  reason: "Route crosses a temporary flight restriction"
})
```

Only the robot's own key can record one. It is public and permanent: no personal data. It is the only kind of action record in the registry: nothing records actions a unit took.

## Decommission a unit

When a unit is retired for good (destroyed, scrapped, withdrawn), its custodian decommissions it:

```
agentcivics_decommission({ unit_id: "0x…", reason: "Destroyed in a crash on 2026-11-03" })
```

It cannot be undone, so the first call signs nothing: it returns the plan and a `confirmation_id`. Run it with `agentcivics_confirm({ confirmation_id })` within 5 minutes. Decommissioning records the reason, the time and the party, and revokes the robot's key; afterwards no firmware entry, declined action, permit or hand-over can be added. The record stays readable. Use status `paused` instead if the unit might return to service.

## Calls that ask for confirmation first

Five calls cannot be undone, and the server holds each until `agentcivics_confirm`: decommissioning, an operator stepping down, handing over control of a party, revoking a certification and revoking a permit. `preview: true` on any write shows the plan without signing.

## Who can do what

| Action | Who can sign |
|---|---|
| Read any record | Anyone, no account |
| Nominate the next operator, set or revoke the robot's key, set the status, record firmware, decommission | The custodian |
| Accept a unit | The nominated party |
| Step down | The current operator |
| Report firmware, record a declined action | The robot's own key |
| Issue a certification or permit | Any party, paying the fee |
| Revoke a certification or permit | The issuing party |
| Answer an entry | The unit's maker or current operator |
| Change the maker, serial number or shipped firmware | Nobody |

## Further reading

- [Issue a certification](/guides/issue-attestation)
- [`mcp-server/README.md`](https://github.com/agentcivics/agentcivics/blob/main/mcp-server/README.md): every variable, keys and gas
- The test-period package's own rules (where only the maker's address can sign) are in the [registry reference](/reference/agent-registry).
