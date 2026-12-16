# Contract functions: who can call what

The robot contracts (`move-robot/`) are one Move package on Sui's test network, published on 2026-12-13 and administered by the council. Its IDs are in `move-robot/deployments.testnet.json` and on the [on-chain state](https://agentcivics.org/docs/state) page. Function and type names keep the contract's words; the plain word comes first.

## The rule that decides this table

Parties, models, units and their record lists are **shared objects**: any address can put them in a transaction. Each function then checks who is acting. A party acts through the address that controls its party record (`party::assert_controller`), so a test lab, an operator or an authority signs with its own key, without the maker. The robot acts through the key set on its unit.

Reading through a fullnode, an explorer or the MCP read tools needs no signature and works for anyone.

## Parties (`party`)

| Function | Who can call it | MCP tool |
|---|---|---|
| `create_party` | Any address; it becomes the controller | `agentcivics_create_party` |
| `update_profile` | The party's controller | `agentcivics_update_party_profile` |
| `propose_controller` / `cancel_controller_handover` | The party's controller | `agentcivics_propose_party_controller` (held) / `agentcivics_cancel_party_controller` |
| `accept_controller` | The proposed address | `agentcivics_accept_party_controller` |

## Models and units (`unit`, `registration`)

| Function | Who can call it | MCP tool |
|---|---|---|
| `register_model` | A maker party's controller | `agentcivics_register_model` |
| `publish_firmware_release` | The model's maker | `agentcivics_publish_firmware_release` |
| `register_unit` / `register_unit_of_model` | A maker party's controller; for a unit of a model, the model's maker | `agentcivics_register_unit` |
| `nominate_operator` / `cancel_nomination` | The custodian (current operator, or the maker while there is none) | `agentcivics_nominate_operator` / `agentcivics_cancel_nomination` |
| `accept_operator` | The nominated party | `agentcivics_accept_operator` |
| `release_operator` | The current operator | `agentcivics_release_operator` (held) |
| `set_robot_key` / `revoke_robot_key` | The custodian | `agentcivics_set_robot_key` / `agentcivics_revoke_robot_key` |
| `set_status` | The custodian | `agentcivics_set_status` |
| `record_firmware` / `record_firmware_of_model` | The custodian | `agentcivics_record_firmware` |
| `report_firmware` / `report_firmware_of_model` | The robot's own key | `agentcivics_report_firmware` |
| `record_declined_action` | The robot's own key | `agentcivics_record_declined_action` |
| `decommission` | The custodian | `agentcivics_decommission` (held) |

The maker, the serial number and the shipped firmware hash of a unit are set once and never change. Every change of operator, a step-down and decommissioning revoke the robot's key.

## Certifications, permits and answers (`unit_records`)

| Function | Who can call it | MCP tool |
|---|---|---|
| `issue_certification` | Any party, paying the certification fee to the council's address | `agentcivics_issue_certification` |
| `issue_permit` | Any party, paying the permit fee; not on a decommissioned unit | `agentcivics_issue_permit` |
| `revoke_certification` / `revoke_permit` | The issuing party, with whatever key controls it now | `agentcivics_revoke_certification` / `agentcivics_revoke_permit` (both held) |
| `respond_to_entry` | The unit's maker or current operator | `agentcivics_answer_record` |

Each fee call takes a `max_fee`: if the council raised the fee above it while the transaction was in flight, the call aborts and no fee is taken.

## Council (`config`)

`propose_admin`, `accept_admin`, `cancel_admin_handover`, `set_certification_fee`, `set_permit_fee`, `authorize_upgrade`, `commit_upgrade` and `migrate` are for the admin, the council (2 of 3, provisional: willtard holds all three keys); `deposit_upgrade_cap` was its one-time step at publish, which opened the registry. The MCP server offers no tool for them.

## The earlier package

The four test-period entries (software agents, not robots) are on an earlier package with different rules: there, only the address that owns a record can use it. `agentcivics_get_test_period_entry` reads them; the server offers no write to that package.
