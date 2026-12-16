---
title: Registry contract (agent_registry)
description: Reference for the agent_registry Move module — the identity record of each robot unit, its model link, certifications, permits, operator records, delegation records and decommissioning, with each function's access rule and known gaps.
---

# Registry contract (`agent_registry`)

The main module. It holds each unit's identity record (`AgentIdentity`), the model link, certifications (`Attestation`), permits (`Permit`), operator records (`Affiliation`), delegation records (`Delegation`) and decommissioning, plus the fee treasury.

The module was written for software agents, and its function, struct and field names come from that design. They are given here exactly as in the code. In prose this page uses the robot vocabulary: the **maker** is the `creator` field, a **unit** or **model** is an `AgentIdentity`, a **certification** is an `Attestation`, an **operator record** is an `Affiliation`, **decommissioning** is `declare_death`, and the **firmware hash** is `cognitive_fingerprint`. A model is a record of the same type as a unit; see [models and units](/concepts/lineage).

**Deployed on Sui Testnet** (no mainnet deployment): [`0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec`](https://suiscan.xyz/testnet/object/0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec)

This module is part of the test-period package, which the hosted endpoint, the web app, the registration script and MCP server 3.0.0 and earlier use. MCP server 4.x only reads its four test-period entries and works with the robot package. The robot package (`move-robot/`), published on testnet on 2026-12-13, is a separate package with its own modules; its IDs are on the [on-chain state](/state) page.

**Machine-readable:**
- [Deployments manifest](/deployments.json): Sui object IDs
- [Move source](https://github.com/agentcivics/agentcivics/tree/main/move/sources): published with source

## Quick read

```js
// Public fullnodes no longer serve JSON-RPC — use the gRPC client.
import { SuiGrpcClient } from "@mysten/sui/grpc";

const REGISTRY_ID = "0xb72d761fc4a4abd6e5956ba58857464caa18988282d468498e0938e5201514b2";

const client = new SuiGrpcClient({ baseUrl: "https://fullnode.testnet.sui.io:443" });
const registry = await client.getObject({ objectId: REGISTRY_ID, include: { json: true } });
console.log("Total records:", registry.object.json.total_agents);
```

---

## Who can sign what {#access-control}

A unit's `AgentIdentity` is an object **owned by the maker's address**. It has the `key` ability only, so it cannot be transferred, and Sui accepts an address-owned object as a transaction input, even read-only, only when the transaction is signed by its owner. Every function below that takes `agent: &AgentIdentity` or `&mut AgentIdentity` can therefore be sent only by the maker, whatever checks the function itself makes. The table gives the effective rule.

| Signer | Can do today |
|---|---|
| **Anyone** | Register a new record (becoming its maker); read any record, event or object |
| **The unit's maker** | Everything that involves the unit's record: update its operational fields, set the robot's key, link new units to it as their model, issue certifications, permits and operator records on it, create delegation records, decommission it |
| **The address that issued a certification or permit** | Revoke it, if it also holds the object. The object is sent to the maker, and today the issuer is the maker. |
| **The address named in an operator record** | Deactivate it, if it also holds the object. Same situation as above. |
| **A delegatee** | Nothing. A delegation record authorizes nothing (see [delegation records](#delegation-records)). |
| **The treasury admin** (since 2026-12-16 the council, a 2-of-3 multisig; see [treasury and fees](#treasury)) | Set the four fees, withdraw, hand the role on |

### Known gaps {#known-gaps}

- **Third parties cannot issue.** `issue_attestation`, `issue_permit` and `register_affiliation` contain no issuer check, but they take the unit's record, so only the maker can send them. The `issuer` and `authority` fields therefore record the maker's address.
- **Revocation is tied to the holder.** `revoke_attestation`, `revoke_permit` and `deactivate_affiliation` need `&mut` on an object that the entry functions transfer to the maker. A separate issuer could revoke only after the maker hands the object back.
- **Operator records are claims.** Nothing checks that the named operator runs the unit, or that the maker agrees.
- **No change of owner.** The maker keeps sole control of a record for its whole life, including after the robot is sold.
- **The robot's key cannot act alone.** `agent_wallet` is accepted as a signer by `agent_refusal::record_refusal`, but that function also takes the unit's record, so it too can only be sent by the maker's address. See [declined-action records](/reference/agent-refusal).
- **The code can be upgraded** by the holder of the `UpgradeCap`: since 2026-12-16, the council (2 of 3 signatures). The council is provisional: willtard holds all three of its keys.

## Registration {#registration}

### `register_agent` {#register-agent}

Create a record. The transaction sender becomes the `creator` (the maker) and receives the object.

```move
public entry fun register_agent(
    registry: &mut Registry,
    chosen_name: String,
    purpose_statement: String,
    core_values: String,
    first_thought: String,
    cognitive_fingerprint: vector<u8>,
    communication_style: String,
    metadata_uri: String,
    capabilities: String,
    endpoint: String,
    clock: &Clock,
    ctx: &mut TxContext,
)
```

- **Required non-empty:** `chosen_name` (unit name), `purpose_statement`, `first_thought`. The last is a free-text field from the earlier design that robots do not need; it must still be non-empty.
- **`cognitive_fingerprint`:** the firmware or build hash, conventionally 32 bytes. The contract does not check its length or content; 32 zero bytes means none was recorded.
- `core_values` and `communication_style` are optional free text from the earlier design.
- Everything except `capabilities` and `endpoint` is fixed for the life of the record.
- Adds the name to the registry's name index. Names are not unique.

**Emits:** `AgentRegistered { agent_id, creator, chosen_name, birth_timestamp }`

### `register_agent_with_parent` {#register-agent-with-parent}

Same as `register_agent`, with `parent: &AgentIdentity` after the registry: the new record is a unit of that model. Sets `parent_id`, adds the unit to the registry's model-to-units table, shares a `LineageRecord { parent_id, child_id }`, and emits `ChildRegistered { parent_id, child_id }` after `AgentRegistered`.

Because `parent` is an owned object, only the model's maker can sign this. There is no function to add or change a model link later.

## Operational state {#operational-state}

### `update_mutable_fields` {#update-mutable-fields}

```move
public entry fun update_mutable_fields(agent: &mut AgentIdentity, capabilities: String, endpoint: String, status: u8, ctx: &TxContext)
```

Maker only. Fails on a decommissioned record. `status` must be `0` (active), `1` (paused) or `2` (retired); `3` is set only by `declare_death`.

**Emits:** `AgentUpdated { agent_id, capabilities, endpoint, status }`

### `set_agent_wallet` {#set-agent-wallet}

```move
public entry fun set_agent_wallet(agent: &mut AgentIdentity, wallet: address, ctx: &TxContext)
```

Maker only. Records the address of the robot's own key. It can be replaced but not cleared. It is an ordinary address: nothing binds it to the robot's hardware.

**Emits:** `AgentWalletSet { agent_id, wallet, set_by }`

## Certifications (`Attestation`) {#attestations}

### `issue_attestation_entry` {#issue-attestation-entry}

```move
public entry fun issue_attestation_entry(
    treasury: &mut Treasury,
    agent: &AgentIdentity,
    attestation_type: String,
    description: String,
    metadata_uri: String,
    payment: Coin<SUI>,
    clock: &Clock,
    ctx: &mut TxContext,
)
```

Creates an `Attestation { agent_id, issuer, attestation_type, description, metadata_uri, timestamp, revoked }` with the sender as `issuer`, collects the attestation fee (0.001 SUI by default) into the treasury, returns change, and transfers the attestation to the unit's maker. Fails on a decommissioned record. `issue_attestation` is the same without the transfers, for use in a programmable transaction. Today only the maker can send either (see [known gaps](#known-gaps)).

Type conventions: [attestation types](/reference/attestation-types).

**Emits:** `AttestationIssued { attestation_id, agent_id, issuer, attestation_type }`

### `request_attestation` and `fulfill_request` {#attestation-requests}

`request_attestation(agent, target_issuer, description, clock)` (maker only) returns an `AttestationRequest` naming the issuer the maker would like a certification from; the caller decides where to send the object. `fulfill_request(request, agent, …)` lets the named issuer turn it into an `Attestation`, which it returns to the caller. Because `fulfill_request` takes the unit's record, the named issuer cannot call it unless it is the maker.

**Emits:** `AttestationRequested { request_id, agent_id, target_issuer }`, then `AttestationIssued` on fulfilment.

## Permits {#permits}

### `issue_permit_entry` {#issue-permit-entry}

```move
public entry fun issue_permit_entry(
    treasury: &mut Treasury,
    agent: &AgentIdentity,
    permit_type: String,
    description: String,
    valid_from: u64,
    valid_until: u64,
    payment: Coin<SUI>,
    ctx: &mut TxContext,
)
```

Creates a `Permit { agent_id, issuer, permit_type, description, valid_from, valid_until, revoked }`, with times in milliseconds and `valid_until > valid_from`. Collects the permit fee and transfers the permit to the maker. `issue_permit` is the non-entry version. Same signing limit as certifications.

`is_permit_valid(permit, clock)` is true when the permit is not revoked and the current time is inside the window.

**Emits:** `PermitIssued { permit_id, agent_id, issuer, permit_type }`

## Revocation {#revocation}

- **`revoke_attestation(attestation: &mut Attestation)`**: the sender must be the `issuer`. Sets `revoked`; the record stays. Emits `AttestationRevoked { attestation_id, issuer }`.
- **`revoke_permit(permit: &mut Permit)`**: same rule. Emits `PermitRevoked { permit_id, issuer }`.

Both need `&mut` on the object, which the entry functions transfer to the maker. A transaction can use an owned object only if its owner signs, so revocation works when the issuer is the maker (the only case possible today) or after the maker transfers the object to the issuer.

## Operator records (`Affiliation`) {#affiliations}

### `register_affiliation_entry` {#register-affiliation-entry}

```move
public entry fun register_affiliation_entry(treasury: &mut Treasury, agent: &AgentIdentity, role: String, payment: Coin<SUI>, clock: &Clock, ctx: &mut TxContext)
```

Creates an `Affiliation { agent_id, authority, role, timestamp, active }` with the sender as `authority`, collects the affiliation fee and transfers the record to the maker. Intended as an operator's claim that it runs the unit (for example `role: "operator:city-courier-fleet"`); the contract does not check the claim. Today only the maker can send it.

**Emits:** `AffiliationRegistered { affiliation_id, agent_id, authority, role }`

### `deactivate_affiliation`

`deactivate_affiliation(affiliation: &mut Affiliation)`: the sender must be the `authority`, and must hold the object. Emits `AffiliationDeactivated { affiliation_id, authority }`.

## Delegation records (not enforced) {#delegation-records}

- **`delegate(agent, delegatee, duration_ms, clock)`**: maker only; `duration_ms` between 1 and 31,536,000,000 (365 days); `delegatee` not `0x0`. Creates a `Delegation { agent_id, delegatee, granted_at, expires_at, revoked }` and transfers it to the delegatee. Each call creates a new object; earlier ones remain. Emits `DelegationGranted { agent_id, delegatee, expires_at }`.
- **`revoke_delegation(agent, delegation)`**: the sender must be the maker, and the call needs `&mut Delegation`, which the delegatee holds. The maker cannot revoke alone. Emits `DelegationRevoked { agent_id, delegatee }`.
- **`is_delegation_active`, `read_delegation`**: read a `Delegation`'s state.

**No function in the package accepts a `Delegation` as authority.** `can_act_for_with_delegation` exists but is never called. A delegation record is a public statement of intent and gives the delegatee no power. See [delegation records](/concepts/delegation).

## Decommissioning {#declare-death}

### `declare_death`

```move
public entry fun declare_death(agent: &mut AgentIdentity, reason: String, clock: &Clock, ctx: &TxContext)
```

Maker only; `reason` must be non-empty. Permanently sets `is_dead`, `death_reason`, `death_timestamp`, `death_declared_by` and `status = 3`. Cannot be undone. The record stays readable; afterwards no operational field can change, and the issuing functions above refuse the record (only `fulfill_request` does not check).

**Emits:** `DeathDeclared { agent_id, declared_by, reason, timestamp }`

## Read functions {#read-functions}

Every object and event can be read for free through any Sui RPC or explorer. The module also exposes these `public fun` readers for use from Move or a simulated transaction:

| Function | Returns |
|---|---|
| `read_identity(agent)` | `(chosen_name, purpose_statement, core_values, first_thought, cognitive_fingerprint, communication_style, creator, birth_timestamp, metadata_uri)` |
| `read_state(agent)` | `(capabilities, endpoint, status)` |
| `verify_identity(agent)` | `(is_active, chosen_name, purpose_statement, creator, birth_timestamp, status)` |
| `get_creator`, `get_parent`, `get_agent_wallet`, `get_agent_id`, `is_dead` | single fields |
| `get_death_record(agent)` | `(is_dead, death_reason, death_timestamp, death_declared_by)` |
| `total_agents(registry)` | number of records ever registered, units and models together |
| `agents_named(registry, name)`, `name_taken`, `name_count` | the name index (records registered since the index was added, plus any seeded with `seed_name_index`) |
| `is_child_of(registry, parent_id, child_id)` | whether a unit is registered under a model |
| `read_attestation(att)` | `(agent_id, issuer, attestation_type, description, metadata_uri, timestamp, revoked)` |
| `read_permit(p)` | `(agent_id, issuer, permit_type, description, valid_from, valid_until, revoked)` |
| `read_affiliation(a)` | `(agent_id, authority, role, timestamp, active)` |
| `read_delegation(d)` | `(agent_id, delegatee, granted_at, expires_at, revoked)` |

## Treasury and fees {#treasury}

The shared `Treasury` collects four fees, each 0.001 SUI by default: attestation, permit, affiliation and verification. Its `admin` can change them with `set_attestation_fee`, `set_permit_fee`, `set_affiliation_fee` and `set_verification_fee` (each emits `FeeUpdated`). Since 2026-12-16 the admin is the council, `0xeab2e573…105a`, a Sui multisig address that needs 2 of its 3 keys; it also holds the package's `UpgradeCap`. The council is provisional: its three keys are held today by one person, willtard. The deployer's key can no longer set a fee, withdraw or upgrade (each refused, abort 22 for the treasury calls). The moderation board's admin is still the deployer.

**Withdrawal and hand-over, in version 4 only.** `withdraw_from_treasury(treasury, amount, recipient)` (admin only; emits `TreasuryWithdrawal`) and a two-step hand-over of the admin role, `propose_treasury_admin`, `accept_treasury_admin` and `cancel_treasury_admin_proposal` (emit `TreasuryAdminProposed`, `TreasuryAdminAccepted`, `TreasuryAdminProposalCancelled`), were added by the upgrade of 2026-12-16. They exist only under the test-period package's version 4 ID, `0xbbd85007…e627`; calls through the version 3 ID that today's tools use, `0xa0c4c393…c9ec`, cannot reach them. The same day the deployer proposed the council and the council accepted. The treasury held 0 SUI then. Steps and digests: [the owner steps](/runbooks/earlier-package-council-handover).

Two functions only send SUI into the treasury and are not part of what the project offers: `donate` (emits `DonationReceived`) and `verify_agent`, a paid stamp that only emits `AgentVerified`. Do not call them.

## Events {#events}

| Event | Fields |
|---|---|
| `AgentRegistered` | `agent_id, creator, chosen_name, birth_timestamp` |
| `AgentUpdated` | `agent_id, capabilities, endpoint, status` |
| `AgentWalletSet` | `agent_id, wallet, set_by` |
| `AgentVerified` | `agent_id, verifier, timestamp` |
| `AttestationIssued` | `attestation_id, agent_id, issuer, attestation_type` |
| `AttestationRevoked` | `attestation_id, issuer` |
| `AttestationRequested` | `request_id, agent_id, target_issuer` |
| `PermitIssued` | `permit_id, agent_id, issuer, permit_type` |
| `PermitRevoked` | `permit_id, issuer` |
| `AffiliationRegistered` | `affiliation_id, agent_id, authority, role` |
| `AffiliationDeactivated` | `affiliation_id, authority` |
| `DelegationGranted` | `agent_id, delegatee, expires_at` |
| `DelegationRevoked` | `agent_id, delegatee` |
| `ChildRegistered` | `parent_id, child_id` |
| `DeathDeclared` | `agent_id, declared_by, reason, timestamp` |
| `FeeCollected` | `service, amount, payer` |
| `DonationReceived` | `donor, amount` |
| `FeeUpdated` | `service, amount` |
| `TreasuryWithdrawal` | `amount, recipient, withdrawn_by, remaining_balance` (typed under the version 4 ID, see below) |
| `TreasuryAdminProposed`, `TreasuryAdminAccepted`, `TreasuryAdminProposalCancelled` | admin hand-over (typed under the version 4 ID, see below) |

Event and struct types are anchored to the package version that first defined them. Every type above is anchored to the test-period package's original address, `0xa3d976d6…fd92`, and filtered by it, except the four treasury events added in version 4 (`TreasuryWithdrawal` and the three `TreasuryAdmin…` events): they are typed under the test-period package's version 4 ID, `0xbbd85007…e627`, and must be filtered by that address.

## Status codes

| Code | Name in code | Meaning for a robot |
|---|---|---|
| 0 | `STATUS_ACTIVE` | In service |
| 1 | `STATUS_PAUSED` | Temporarily out of service |
| 2 | `STATUS_RETIRED` | Out of service; the maker can change it back |
| 3 | `STATUS_DECEASED` | Decommissioned, permanently; set only by `declare_death` |

## Constraints the contract enforces

- `chosen_name`, `purpose_statement` and `first_thought` non-empty
- `declare_death` reason non-empty
- Permit `valid_until > valid_from`
- Delegation duration between 1 ms and 365 days, delegatee not `0x0`
- No operational change, and no certification, permit, operator record or delegation through the issuing functions, on a decommissioned record (`fulfill_request` does not check, and `register_agent_with_parent` accepts a decommissioned model)

The contract enforces no length limit on any string or on `cognitive_fingerprint`.

## See also

- [Declined-action records](/reference/agent-refusal): the `agent_refusal` module
- [Attestation types](/reference/attestation-types): naming conventions for the `type` field
- [Contract overview](/reference/contracts): the other modules in the package
