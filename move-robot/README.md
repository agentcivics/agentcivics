# move-robot: identity records for robots

**Published on Sui testnet on 2026-12-13** by the council, a 2-of-3 Sui
multisig that is the package's admin. The IDs are in
[`deployments.testnet.json`](deployments.testnet.json), the council's public
record, and on the [on-chain state](../docs/state.md) page. It is not on
mainnet or devnet. Version 4.0.0 and later of the MCP server in
[`mcp-server/`](../mcp-server/) (`@agentcivics/mcp-server@4`) read and write
it, from a copy of the public record bundled at publish; after an upgrade or
an admin hand-over they refuse every robot call until a version with the new
record is published. `workers/` (the hosted endpoint), `frontend/` (the dapp)
and MCP server 3.0.0 and earlier run on the earlier test-period package in
[`move/`](../move/); a hosted endpoint and a dapp for this package are planned. This directory is the source of the robot contracts, with their tests
and a role check that runs on a throwaway local network.

The council is provisional: its three keys are held today by one person,
willtard, who maintains the project. It will be handed over to separate key
holders with the admin hand-over in `config`; no date is set. The procedure is
[`docs/runbooks/robot-package-council.md`](../docs/runbooks/robot-package-council.md).

## What it records

| Module | What it holds |
|---|---|
| `config` | The single shared `Config`: package version, admin address (meant to be the council multisig), the certification and permit fees, the package's `UpgradeCap`, and the shared limits. Two-step admin hand-over. Upgrades are authorized through `Config` by its admin only. `migrate` locks out older package versions after an upgrade. |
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
  operator has accepted it. Any party can register models and units under
  its own name: nothing checks that a party really builds robots.
- **An operator** becomes one by accepting a nomination, and stops by
  nominating the next one or by stepping down (`release_operator`).
- **Any party** that pays the fee may attach a certification or a permit:
  only a party record and the fee are required. That includes a robot's own
  key once it has created a party record of its own. The caller passes the
  most it agrees to pay (`max_fee`); if the council raised the fee above
  that while the call was in flight, the call aborts (code 45). Fees go
  straight to the admin address. There is no treasury and no withdraw
  function.
- **The robot's own key** (a plain Sui address, for example a secp256r1 key
  in the robot) reports the firmware it runs and records declined actions.
  It needs no money: someone else can pay its gas. Actions taken are not
  recorded. The key ends with each custody: when a new operator accepts the
  unit, or when the operator steps down, the key is revoked, and the key
  history records why. The new custodian sets it again with
  `set_robot_key`, in the same transaction if it keeps the same key.
- **The admin** (the council multisig) changes fees, hands the admin role
  over in two steps, runs `migrate` and authorizes upgrades. Right after
  publishing, the council deposits the `UpgradeCap` into `Config`
  (`deposit_upgrade_cap`); until then every write function aborts with code
  47, and a reader sees the empty `upgrade_cap` field. After the deposit no
  function returns or transfers the cap: only the current admin can
  authorize and commit an upgrade (`config::authorize_upgrade`,
  `config::commit_upgrade`), so the admin hand-over moves the upgrade right
  with it.

Before the deposit, the read functions `upgrade_cap_id`, `latest_package`,
`package_version_number` and `upgrade_policy` abort, because the cap slot is
empty. Clients call `is_upgrade_cap_deposited` first.

"Paused" is a label. No function checks a unit's status: a paused unit still
takes firmware reports, declined actions, certifications and hand-overs.

Every function that takes a shared object can be called by anyone. A call
from someone without the right aborts, but it still goes through consensus
as a write on that object (a unit, `Config`, a party). Nothing here stops a
stranger from sending such calls; they pay gas for each one.

Every change emits an event with the signing address (`signed_by`) and the
time (`at`).

## Running the tests

Needs the `sui` CLI (tested with `testnet-v1.86.0`).

```bash
cd move-robot
export SUI_CONFIG_DIR="$(mktemp -d)"   # so sui never reads or writes ~/.sui
sui move build --build-env testnet
sui move test --build-env testnet
```

Without `SUI_CONFIG_DIR`, `sui` uses `~/.sui`, and creates a key and a
testnet configuration there if none exists. The build needs no network.

205 Move tests: each public function on its allowed path and on each refusal,
with the abort code and the aborting module checked. Line coverage with
`sui move test --coverage` is 98.7 %.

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

It creates separate keys for a 2-of-3 council multisig and its successor
council, a maker, two operators (one of them a 2-of-2 multisig), a certifier
and its replacement key, an outsider and an unfunded secp256r1 robot key. It
publishes the package from the council and deposits the `UpgradeCap`, then
runs every row of the role table, the permit, firmware-release and
nomination flows, hand-overs in unusual orders, mismatched objects, the fee
cap, and two upgrades through `Config` (refused for 1 of 3 signatures, a
single council member, an outsider, and the former council after an admin
hand-over) with `migrate`. Refused calls really execute on chain, so their
abort code and the module that raised it are checked, not just a
simulation.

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
| 45 | `EFeeAboveMaximum` | unit_records | The current fee is above the caller's `max_fee` |
| 46 | `ENotThisPackage` | config | The `UpgradeCap` is not this package's, or was already used for an upgrade |
| 47 | `EUpgradeCapNotDeposited` | config | The council has not deposited the `UpgradeCap` yet: the registry is closed |
| 48 | `EUpgradeCapAlreadyDeposited` | config | The `UpgradeCap` is already in `Config` |

## Limits

- Every stored text (names, links, summaries, reasons, actions) is at most
  280 bytes and, where required, non-empty. Hashes are exactly 32 bytes.
- Nothing grows inside a single object: histories, records, releases and
  per-author lists are tables (dynamic fields), so every object stays far
  below Sui's 256,000-byte object limit however long a unit lives.
- No function loops over a table. Each call touches a fixed, small number of
  dynamic fields, far below the 1,000-per-transaction limit.
- Times come from `sui::clock::borrow()`, so no function takes a `&Clock`.
  It is available on testnet and mainnet (checked 2026-12-11, at protocol
  versions 146 and 145).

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
- Making the package immutable or restricting its upgrade policy. No
  function hands the `UpgradeCap` out, so `sui::package::make_immutable`
  cannot be called; a later upgrade could add such a function.
- A separate, immutable upgrade-policy package. The Sui documentation
  recommends one, so that the policy cannot change later, and its example
  wraps the cap in the publish transaction itself. Here the policy lives in
  the package it governs. The first review offered this as one of two
  options (the other was a loose cap held by the council with a written
  procedure), and the project chose it. Because the policy lives here, the
  cap can only be deposited in the transaction after the publish, and an
  upgrade by the admin can change the policy. That gives the council no
  power it did not already have with a loose cap, but it has two costs:
  - The upgrade key is tied to `Config.admin`. A future bug that let
    someone else set the admin would now also hand them the upgrade key.
    With a loose cap they would have gained the fees and `migrate`, not
    upgrades.
  - `authorize_upgrade` and `commit_upgrade` skip the version guard on
    purpose (see below). Whatever they do in any published version stays
    callable forever, and `migrate` cannot shut them off. In this version
    they only check the admin.

## Upgrading

`config::authorize_upgrade` and `config::commit_upgrade` skip the version
guard on purpose: the admin can always upgrade through any published
version, even if a later version had a bug that made its own functions
unusable. An upgrade is one transaction: `config::authorize_upgrade`
(admin), the `Upgrade` command with the returned ticket, then
`config::commit_upgrade` with the receipt. Plain
`sui client upgrade --upgrade-capability` does not work, because the cap is
inside `Config`. Every upgrade must also raise `VERSION` in `config.move`;
then the admin runs `migrate`.

`scripts/deploy-robot.mjs` builds these transactions for a council whose
members sign on separate machines: publish, deposit, verify, upgrade,
migrate, the admin hand-over and the fees. The procedure for the council's
members is [docs/runbooks/robot-package-council.md](../docs/runbooks/robot-package-council.md).

Before signing an upgrade, every council member reads the diff of
`sources/config.move` against the published commit. That reading is what
decides whether the new version lets anyone but the council change the
admin, the pending admin, the version or the upgrade key. A check that
reads source text cannot be complete; the one below is a net under the
council's reading, not a replacement for it. It runs in CI and in the tool
(`node scripts/check-robot-upgrade-rules.mjs`):

- Ten functions are pinned (comments and spacing aside):
  `authorize_upgrade`, `commit_upgrade` and `deposit_upgrade_cap`, which
  stay callable in every published version; `accept_admin`,
  `propose_admin` and `cancel_admin_handover`, which write the admin and
  the pending admin; and `assert_admin`, `assert_current_version`, `now`
  and `this_package_address`, which they rely on. `migrate` must keep its
  opening (the admin check, then the version comparison). Changing a pin
  means changing that script in the same pull request.
- In `config.move`, only `accept_admin` writes the admin, only the three
  hand-over functions write the pending admin, only `migrate` writes the
  version, and only the deposit, `authorize_upgrade` and `commit_upgrade`
  touch the upgrade key other than to read it. Every other function that
  can be called from outside the module and takes `Config` other than as
  `&Config` (in any spelling) must open with the version guard, then the
  admin check. Functions that take only `&Config` are read-only accessors
  and are not checked. Macros, `use fun` and other names for `Config` are
  refused in `config.move`, and strings inside attributes anywhere in the
  package.
- The script builds the package and compares the functions the compiler
  publishes in `config` (name, visibility, entry, and the exact source
  bytes each is compiled from) with the ones it read as published; any
  difference fails, and so does missing debug information.
- `VERSION` must be declared once and be above the last published version,
  read from `move-robot/deployments.<network>.json` (a council member
  commits that file after a publish or an upgrade). Version 1 is published
  on testnet, so any change to the sources must raise `VERSION` above 1.

`node scripts/test-deploy-robot-localnet.mjs` runs the whole council
procedure on two throwaway local networks (ports 9520/9521 and 9530/9531),
with three members per council signing through the tool's own commands.
