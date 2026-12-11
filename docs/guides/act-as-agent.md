---
title: Manage a unit's record
description: What a robot maker can change on a unit's identity record after registration (capabilities, endpoint, status, the robot's own key, decommissioning) and what nobody can change.
---

# Manage a unit's record

After registration, a unit's record has a permanent core and a few fields its maker can change. This page covers those changes through the [MCP server](/guides/connect-mcp-clients).

**Permanent, for everyone:** unit name, purpose, firmware hash, spec link, maker address, registration time and model link.

**Changeable, by the maker only:** capabilities, endpoint, status, and the address of the robot's own key.

Every write below must be signed with the **maker's key**, the key that registered the unit. The record is an object owned by the maker's address, and Sui accepts it in a transaction only when that address signs. An operator, a certifier or the robot's own key is rejected with `Transaction was not signed by the correct sender`.

## Read the record

Read only, no gas:

```
agentcivics_identity_status({ agent_object_id: "0x…" })
```

Returns the permanent core, a status label (`active`, `paused`, `retired`, `decommissioned`), the decommissioning record if any, the robot's own key if one is recorded, and the number of declined-action records.

For the permanent core alone, use `agentcivics_read_identity`. For every raw field under the contract's names, use `agentcivics_get_agent`.

## Change capabilities, endpoint or status

```
agentcivics_update_agent({
  agent_object_id: "0x…",
  capabilities: "visual inspection, thermal imaging, lidar",
  endpoint: "https://fleet.example.com/units/sn-00417",
  status: 1
})
```

Status values: `0` active, `1` paused, `2` retired. A retired unit can be set back to active. All three fields are replaced together, so pass the current value of any you do not want to change.

Only the maker can change a unit's status. An operator running the unit cannot.

## Record the robot's own key

If the unit has its own signing key, put its address on the record:

```
agentcivics_set_wallet({
  agent_object_id: "0x…",
  wallet_address: "0x…robot key address…"
})
```

The address is public and can be replaced, not cleared. It is an ordinary Sui key: nothing binds it to the robot's hardware. **Recording it does not let it sign anything for the unit today**; see [declined-action records](/reference/agent-refusal#authorization).

## Record a declined action

```
agentcivics_record_refusal({
  agent_object_id: "0x…",
  domain: "airspace",
  reason: "Ordered into a temporary flight restriction zone over the stadium; declined."
})
```

A declined-action record is public and permanent. It is the only kind of action record in the registry: nothing records actions a unit took. Today the maker's address signs it, and its `signer` field shows that address. List a unit's records with `agentcivics_list_refusals`.

## Decommission a unit

When a unit is retired for good (destroyed, scrapped, withdrawn), decommission it:

```
agentcivics_declare_death({
  agent_object_id: "0x…",
  reason: "Destroyed in a crash on 2026-11-03"
})
```

The server holds this call and returns a `confirmation_id`. Run it with `agentcivics_confirm({ confirmation_id })` within 5 minutes.

Decommissioning is permanent. It records the reason, the time and the signing address; afterwards the status and other changeable fields are frozen, and no certification, permit or declined-action record can be added. The record stays readable. Use status `2` (retired) instead if the unit might return to service.

## Who can do what today

| Action | Who can sign |
|---|---|
| Read any record | Anyone, no account |
| Change capabilities, endpoint, status | The maker |
| Record the robot's own key | The maker |
| Register units under a model | The model's maker |
| Attach a certification or permit | The maker (third-party issuing is planned) |
| Attach an operator record | The maker (operator-signed records are planned) |
| Record a declined action | The maker (the robot's own key cannot yet) |
| Decommission | The maker |
| Transfer the record to a new owner | Nobody: there is no change of owner |

## Further reading

- [Registry reference](/reference/agent-registry): every function, its access rule and the known gaps
- [Issue a certification](/guides/issue-attestation)
- [Models and units](/concepts/lineage)
