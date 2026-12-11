# Contract functions: who can call what today

The registry is one Move package on Sui's test network. The functions below are in the `agent_registry` and `agent_refusal` modules. Function and type names keep the contract's words; the plain word comes first.

## The rule that decides most of this table

A unit's identity record (`AgentIdentity`) is an object **owned by the maker's address**. Sui accepts an owned object as a transaction input only when its owner signs the transaction. So any function that takes the record, as `&AgentIdentity` or `&mut AgentIdentity`, can only be called by the maker, whatever the function's own checks say. Another signer is rejected before the contract runs, with `Transaction was not signed by the correct sender`.

Reading a record off chain (through a fullnode, an explorer or the MCP read tools) needs no signature and works for anyone.

## Registration

| Function | Who can call it today | Note |
|---|---|---|
| `register_agent` | Any address; it becomes the maker (`creator`) | The record is sent to that address and cannot be transferred |
| `register_agent_with_parent` | The maker of the model record | Links the unit to its model (`parent_id`); permanent |

`register_agent` also requires a `first_thought` text field from the project's earlier design; the MCP server fills it automatically.

## Changing a unit

| Function | Who can call it today | Note |
|---|---|---|
| `update_mutable_fields` | The maker | Capabilities, endpoint, status 0 to 2 |
| `set_agent_wallet` | The maker | The robot's own key address; an ordinary key, not bound to hardware |
| `declare_death` | The maker | Decommissioning; permanent |

## Records attached to a unit

| Function | Who can call it today | Note |
|---|---|---|
| `issue_attestation` / `issue_attestation_entry` | The maker | A certification. The contract has no issuer check, but the call takes the unit's record, so only the maker can sign it |
| `issue_permit` / `issue_permit_entry` | The maker | A permit with a validity window |
| `register_affiliation` / `register_affiliation_entry` | The maker | An operator record. Meant as the operator's own claim; nothing checks it. Not offered by the MCP server |
| `revoke_attestation`, `revoke_permit`, `deactivate_affiliation` | The issuer, holding the object | The objects are sent to the maker's address, so an issuer other than the maker could not revoke alone. Today the issuer is always the maker. Not offered by the MCP server |
| `request_attestation` | The maker | Names an issuer for a certification |
| `fulfill_request` | The named issuer, only when it is the maker | Meant for the named issuer, but it takes the unit's record, so the issuer cannot fulfil a request alone |
| `record_refusal` (`agent_refusal`) | The maker | A declined-action record. The contract would also accept the robot's own key (`agent_wallet`), but Sui rejects that key's transaction first |
| `delegate` | The maker | A delegation record (not enforced): no contract function relies on it, so it authorizes nothing |
| `revoke_delegation` | The maker together with the delegatee | Needs the maker's signature and the delegation object, which is sent to the delegatee, so the maker cannot revoke it alone |

Signing by certifiers, operators and the robot's own key is planned, not shipped.

## Reads

`read_identity`, `read_state`, `verify_identity`, `get_agent_wallet`, `get_parent`, `get_creator`, `is_dead`, `get_death_record`, `read_attestation`, `read_permit`, `is_permit_valid`, `read_affiliation`, `read_delegation`, `total_agents`, `name_count`, `agents_named`, `refusal_count`, `refusals_for`.

Inside a transaction, a read that takes the record is, like everything else, maker only. Off chain, anyone can read every field of every object.

## Status values

| Code | Meaning |
|---|---|
| 0 | Active |
| 1 | Paused |
| 2 | Retired (can be changed back) |
| 3 | Decommissioned; set only by `declare_death`, permanent |

Treasury, fee and administration functions are left out of this page.
