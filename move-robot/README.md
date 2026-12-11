# move-robot: identity records for robots (source only)

**This package is not deployed anywhere.** It is not on testnet, mainnet or
devnet, and nothing in `mcp-server/`, `workers/` or `frontend/` calls it. The
registry that is live today is the older package in [`move/`](../move/). This
directory is the source of the robot contracts, with their tests and a role
check that runs on a throwaway local network.

## What it records

| Module | What it holds |
|---|---|
| `config` | The single shared `Config`: package version, admin address (meant to be the council multisig), the certification and permit fees, and the shared limits. Two-step admin hand-over. `migrate` locks out older package versions after an upgrade. |
| `party` | A `Party` is a maker, operator or certifier. It has a name, a website and one controlling address. Control moves by a two-step hand-over, and every controller and every profile edit stays in its history. The `Directory` lists every party. |
| `unit` | A `Model` (the maker's product line, with its firmware releases) and a `Unit` (one robot). A unit's maker, serial number and shipped firmware hash are fixed at registration. The current operator, the robot's own key, firmware updates, declined-action records and decommissioning are recorded with their history. |
| `unit_records` | One `UnitRecords` per unit: certifications and permits from any party that pays the fee, and answers from the maker or the current operator. Only the issuer revokes. |
| `registration` | Registers a unit together with its `UnitRecords`. It is a separate module only to avoid a dependency cycle between `unit` and `unit_records`. |

Who may do what:

- **The custodian** of a unit is its current operator, or its maker while it
  has no operator. The custodian nominates the next operator, sets the
  robot's own key, records firmware, pauses or decommissions the unit.
- **The maker** registers models and units, publishes firmware releases and
  stays named on the unit for good. A maker cannot take a unit back once an
  operator has accepted it.
- **An operator** becomes one by accepting a nomination, and stops by
  nominating the next one or by stepping down (`release_operator`).
- **Any party** that pays the fee may attach a certification or a permit.
  Fees go straight to the admin address. There is no treasury and no
  withdraw function.
- **The robot's own key** (a plain Sui address, for example a secp256r1 key
  in the robot) reports the firmware it runs and records declined actions.
  It needs no money: someone else can pay its gas. Actions taken are not
  recorded.
- **The admin** (the council multisig) changes fees, hands the admin role
  over in two steps and runs `migrate`. Upgrades go through the `UpgradeCap`,
  which the publisher (the council) holds.

Every change emits an event with the signing address (`signed_by`) and the
time (`at`).

## Running the tests

Needs the `sui` CLI (tested with `testnet-v1.86.0`).

```bash
cd move-robot
sui move build --build-env testnet
sui move test --build-env testnet
```

174 Move tests: each public function on its allowed path and on each refusal,
with the abort code checked. Line coverage with `sui move test --coverage`
is about 99 %.

The Move tests use `test_scenario`, which lets a test take any object
whatever its owner. The role check below covers what they cannot: real
signatures, multisig, sponsored gas and an upgrade.

## Running the role check

```bash
npm ci                       # at the repository root, once
node scripts/test-roles-localnet.mjs
```

The script starts its own local network (`sui start --force-regenesis`) on
ports 9510 and 9511, with a throwaway config directory, so it never reads or
writes `~/.sui`. It refuses to start if a port is taken, refuses to run on a
mainnet or testnet chain id, and stops the network when it ends.

It creates separate keys for a 2-of-3 council multisig, a maker, two
operators (one of them a 2-of-2 multisig), a certifier and its replacement
key, an outsider and an unfunded secp256r1 robot key. It publishes the
package from the council, then runs every row of the role table, the
permit, firmware-release and nomination flows, an upgrade (2 of 3 signatures
accepted, 1 of 3 refused) and `migrate`. Refused calls really execute on
chain, so their abort code is checked, not just a simulation.

It prints one line per check and exits non-zero if any check behaves
differently from what is expected. Options:

| Option | Default | Meaning |
|---|---|---|
| `--rpc-port` | 9510 | Local fullnode port |
| `--faucet-port` | 9511 | Local faucet port |
| `--results <file>` | none | Write every row as JSON |
| `--markdown <file>` | none | Write the result and gas tables as Markdown |
| `--keep-network` | off | Leave the local network running at the end |

A full run takes about two minutes on a laptop.

## Abort codes

| Code | Name | Module | Meaning |
|---|---|---|---|
| 1 | `EWrongVersion` | config | `Config` is not at this package's version (an older package after `migrate`, or a newer one before it) |
| 2 | `ENotAdmin` | config | Signer is not the admin |
| 3 | `ENotPendingAdmin` | config | Signer is not the proposed admin |
| 4 | `ENoPendingHandover` | config, party | No admin or controller hand-over is pending |
| 5 | `EAlreadyMigrated` | config | `Config` is already at this package's version or later |
| 6 | `EFeeTooHigh` | config | Fee above 1 SUI |
| 10 | `ENotController` | party | Signer does not control the party |
| 11 | `ENotPendingController` | party | Signer is not the proposed controller |
| 20 | `ENotMakerOfModel` | unit | Party is not the maker of this model |
| 21 | `ENotCustodian` | unit | Party is not the unit's custodian |
| 22 | `ENotNominatedOperator` | unit | Party is not the nominated operator |
| 23 | `ENoNomination` | unit | No operator nomination is pending |
| 24 | `ENotRobotKey` | unit | Signer is not the robot's own key |
| 25 | `EDecommissioned` | unit, unit_records | The unit is decommissioned |
| 26 | `ESerialTaken` | party | The maker already used this serial number |
| 27 | `EBadHash` | config | A hash is not 32 bytes |
| 28 | `EEmptyText` | config | A required text is empty |
| 29 | `EWrongRecords` | unit_records | The `UnitRecords` does not belong to this unit |
| 30 | `EWrongModel` | unit | The unit is not of this model, or has no model |
| 31 | `ENotIssuer` | unit_records | Party is not the issuer of the certification or permit |
| 32 | `EAlreadyRevoked` | unit_records | Already revoked |
| 33 | `EFeeTooLow` | unit_records | The coin holds less than the fee |
| 34 | `ENotCurrentOperator` | unit | Party is not the current operator |
| 35 | `ETextTooLong` | config | A text is longer than 280 bytes |
| 36 | `EInvalidStatus` | unit | Status is neither active (0) nor paused (1) |
| 37 | `ENotMakerOrOperator` | unit_records | Only the maker or the current operator may answer |
| 38 | `ENoSuchEntry` | unit_records | No entry at this index |
| 39 | `EReleaseExists` | unit | This firmware hash is already a release of the model |
| 40 | `EInvalidWindow` | unit_records | A permit's window ends before it starts, or a certification or permit expiry is already past |
| 41 | `EEvidenceIncomplete` | config | A link was given without its hash, or a hash without its link |
| 42 | `ENominatingCustodian` | unit | The custodian nominated itself |
| 43 | `EModelRequired` | unit | A unit with a model must use the `_of_model` variant, so the "matches a release" flag is always computed |
| 44 | `ENoRobotKey` | unit | The unit has no robot key to revoke |

## Limits

- Every stored text (names, links, summaries, reasons, actions) is at most
  280 bytes and, where required, non-empty. Hashes are exactly 32 bytes.
- Nothing grows inside a single object: histories, records, releases and
  per-author lists are tables (dynamic fields), so every object stays far
  below Sui's 256,000-byte object limit however long a unit lives.
- No function loops over a table. Each call touches a fixed, small number of
  dynamic fields, far below the 1,000-per-transaction limit.
- Times come from `sui::clock::borrow()`, so no function takes a `&Clock`.
  This needs a network on protocol version 1.84 or later.

## Deliberately left out

- Memory, reputation, moderation, economy, delegation, persona fields and the
  "first thought" field of the older registry.
- A record of actions taken. Only declined actions are recorded, and only
  the robot's own key can record them.
- A treasury. Fees go straight to the admin address.
- Taking a unit back. Once an operator accepts a unit, only that operator
  can hand it on or step down.
- Changing the maker named on a unit, its serial number or its shipped
  firmware hash.
- Checking evidence. A link and hash of key evidence, or of a model's
  details, is stored as the maker or custodian's claim.
- Withdrawing a firmware release, and an expiry on operator nominations.
