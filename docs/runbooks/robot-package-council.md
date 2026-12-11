---
title: Robot package council procedure
description: For the members of the council that will publish and control the robot package. How the council address is formed, how each member checks and signs on their own machine, and every step from publish to hand-over. The package is not deployed; this is the procedure for when the owner decides to publish.
---

# Robot package: the council's procedure

::: warning The robot package is not deployed
The robot package (`move-robot/`) is not published on any network: not on testnet, not on
mainnet, not on devnet. This page is the procedure for **when the owner decides to publish
it**. Until then, nothing here should be run against a public network. Everything on this
page has been run only on throwaway local networks (see [What has been tested](#what-has-been-tested)).
:::

## What the council controls

The robot registry has one configuration object, `Config`. Its **admin** is an address,
and the council's address is meant to hold it. The admin can:

- set the certification fee and the permit fee (at most 1 SUI each);
- hand the admin role to another address, in two steps (propose, then the other side accepts);
- run `migrate` after an upgrade, which locks out older versions of the code;
- upgrade the package. The package's **upgrade key** (Sui calls it an `UpgradeCap`) is kept
  inside `Config`, and only the current admin can use it. When the admin role moves to a new
  council, the upgrade key moves with it.

The admin cannot touch any robot's record: no unit, model, certification or permit.

The council is a **Sui multisig address**: an address made from several members' public
keys and a threshold, for example 2 of 3. A transaction from that address is valid only with
signatures from enough members. No single member can act for the council, and this tool
refuses to publish from an address where one key would be enough.

## What each member needs

| What | Why |
|---|---|
| A computer you control, with your own Sui key on it | Your key never leaves this machine. You only ever send out your **public** key and **signatures**. |
| The Sui command-line tool, version **1.86.0** (`sui --version`) | The same version CI uses. A different compiler version can build different bytes, and then your checks will (rightly) refuse. |
| Node.js 20 and a checkout of this repository, with `npm ci` run in it | The tool is `scripts/deploy-robot.mjs`. Check out the **commit announced** for the step. |
| A council folder **outside** the checkout, for example `~/robot-council/` | Your council file, your deployment record, envelopes and signatures go here. The tool refuses to write them inside the repository. |
| Your own key directory, set with `SUI_CONFIG_DIR` | The tool asks `sui keytool` to sign with the key in that directory. It never reads the key itself. |
| A second channel to the other members (a call, a chat you trust) | To compare the council address and every transaction digest, outside the files you exchange. |
| For the member who prepares a publish or an upgrade on a public network: the GitHub CLI (`gh`), logged in | The tool asks GitHub whether the role check passed on that exact commit. |

All commands below run from the root of the checkout.

```sh
export SUI_CONFIG_DIR=~/robot-council/my-key        # your own key directory
COUNCIL_DIR=~/robot-council                         # your council folder
```

On a public network, name it every time: `--network testnet`. The tool has no default
network, never reads it from `sui client active-env`, and **refuses mainnet outright**.

## 1. Forming the council

1. **Each member makes a key** on their own machine, in their own key directory, and keeps the
   recovery phrase offline:
   ```sh
   sui client new-address ed25519 council-member
   ```
2. **Each member reads out their public key**, and only that:
   ```sh
   node scripts/deploy-robot.mjs my-key --address <your address>
   ```
3. Agree on the **list of public keys, in a fixed order**, and on the threshold (2 of 3).
4. **Every member forms the address on their own machine** with that list:
   ```sh
   node scripts/deploy-robot.mjs council-address --threshold 2 \
     --member <key 1> --member <key 2> --member <key 3> \
     --out $COUNCIL_DIR/council.json
   ```
5. **Compare the address over your second channel.** Use the council only if every member got
   the same address. The tool refuses a threshold of 1, and a member whose weight alone reaches
   the threshold.

Each member keeps **their own** `council.json`. When you receive someone else's council file
(for example the next council's), run `council-address` with its keys yourself and compare.
The tool also recomputes the address from the keys every time it loads a council file, and
refuses a file whose address does not follow from its keys.

**Gas.** The council address pays for its own transactions, from one coin. The tool sets a
gas budget of 5 SUI for a publish or an upgrade and 0.2 SUI for every other step, and the
coin must hold at least the budget. Only the gas actually used is charged.

## 2. How every step works

Every step has the same three parts. No step needs two members' keys on one machine.

**Prepare** (one member, any of them):

```sh
node scripts/deploy-robot.mjs prepare <step> --network testnet \
  --council $COUNCIL_DIR/council.json --deployment $COUNCIL_DIR/deployment.json \
  <step options> --out $COUNCIL_DIR/<step>.envelope.json
```

The tool builds the transaction and prints, in plain words, what it does. It also prints a
**transaction digest**. The preparer shares the envelope file and **announces, over the second
channel**, the step, its options and that digest.

**Inspect and sign** (each signing member, on their own machine):

```sh
node scripts/deploy-robot.mjs inspect $COUNCIL_DIR/<step>.envelope.json --network testnet \
  --council $COUNCIL_DIR/council.json --deployment $COUNCIL_DIR/deployment.json <step options>

node scripts/deploy-robot.mjs sign $COUNCIL_DIR/<step>.envelope.json --network testnet \
  --council $COUNCIL_DIR/council.json --deployment $COUNCIL_DIR/deployment.json <step options> \
  --address <your address> --approve <the announced digest> \
  --out $COUNCIL_DIR/<step>.<your name>.signature.json
```

You type the step options yourself (the fee amount, the next council's file). You do not
take them from the envelope. The tool then:

- rebuilds the same transaction **from your own data**: your council file, your own
  deployment record (read from the chain), your own build of the package from your checkout,
  and the options you typed. If one byte differs from the envelope, it refuses;
- checks that the bytes name **your network's chain**, are not expired, and that every coin
  and object they use exists on your network at exactly that version;
- refuses if the digest you typed after `--approve` is not the digest of these bytes;
- only then asks `sui keytool` to sign. It writes a signature file, which holds no key.

Send the signature file to whoever executes.

**Execute** (anyone with the envelope and enough signatures):

```sh
node scripts/deploy-robot.mjs execute $COUNCIL_DIR/<step>.envelope.json --network testnet \
  --council $COUNCIL_DIR/council.json --deployment $COUNCIL_DIR/deployment.json <step options> \
  --signature <file 1> --signature <file 2>
```

The tool does the same checks as `sign`. It also checks every signature against the bytes and
the council's keys, and refuses below the threshold, or a member who signed twice. Then it
combines the signatures and submits the transaction.

**Before you sign, check:**

1. The step and the options are the ones announced.
2. The digest you type after `--approve` is the one announced over the second channel. Type
   it from that announcement, not from the envelope.
3. The plain words printed by `inspect` say what you expect: the network, the package, the
   function and the amounts.
4. For a publish or an upgrade: the **package digest** matches the one the others announced
   from their own builds of the same commit.
5. You are not signing a second envelope for a step you already signed. If a step must be
   prepared again, say so to the council first (see [What can go wrong](#what-can-go-wrong)).

Signed bytes are valid only on the network they name, and only in the epoch they were
prepared in and the next one (on testnet, an epoch is about a day). After that, prepare again.

## 3. The steps

### Publish

The package must be the one CI tested. On a public network, the tool refuses to prepare,
sign or execute a publish unless:

- the checkout is clean (no uncommitted change in `move-robot/`, `scripts/` or the package files);
- the commit is on `main`, so it went through review;
- the robot workflow ran **on this exact commit**, as a push to `main` or a manual run, and its
  step "Role check on a throwaway local network" succeeded. A pull-request run does not count:
  it tests the merge of the branch into `main`, not this commit. To get a manual run:
  `gh workflow run robot-contracts.yml --ref main`, wait for it to pass, then prepare.

```sh
node scripts/deploy-robot.mjs prepare publish --network testnet \
  --council $COUNCIL_DIR/council.json --out $COUNCIL_DIR/publish.envelope.json
```

Members sign with the same command shape, without `--deployment`. Execute writes the new
deployment record:

```sh
node scripts/deploy-robot.mjs execute $COUNCIL_DIR/publish.envelope.json --network testnet \
  --council $COUNCIL_DIR/council.json --deployment $COUNCIL_DIR/deployment.json \
  --signature <file 1> --signature <file 2>
```

The executor announces the **publish transaction digest**. Every other member builds their
own record from it. Before the deposit, this verify fails, and that is expected:

```sh
node scripts/deploy-robot.mjs verify --network testnet --council $COUNCIL_DIR/council.json \
  --deployment $COUNCIL_DIR/deployment.json --from-publish <publish digest>
```

### The window between publish and deposit

Right after the publish, the registry is **closed**: every write to it is refused, for
everyone, until the upgrade key is deposited into `Config`. The publish sent the upgrade key to
the council's own address, loose. Until the deposit:

- **The deposit must be the council's very next transaction.** Do not prepare or sign anything
  else from the council address in between.
- **A mistake in this window costs a fresh publish.** If the loose key is transferred away,
  used for an upgrade, or the package is made immutable, the deposit becomes impossible and the
  registry stays closed for good. Nothing registered is lost, because nothing can be registered
  yet, but the package ID is spent and the council must publish again.
- The tool uses the loose key for the deposit and for nothing else. It refuses any other
  transaction that names it.

### Deposit the upgrade key

```sh
node scripts/deploy-robot.mjs prepare deposit --network testnet \
  --council $COUNCIL_DIR/council.json --deployment $COUNCIL_DIR/deployment.json \
  --out $COUNCIL_DIR/deposit.envelope.json
```

The tool checks the chain before it builds anything:

- `Config` has no key yet, and its admin is this council;
- the key is the one this publish created, still at version 1, and owned by the council;
- the key belongs to this package. Another package's key is refused, because depositing it
  would close this registry for good.

### Verify

**Every member runs verify themselves, on their own machine, after the deposit.** It is also the
gate for every later step: until it passes, the tool refuses every step except publish,
deposit and migrate, and says why.

```sh
node scripts/deploy-robot.mjs verify --network testnet \
  --council $COUNCIL_DIR/council.json --deployment $COUNCIL_DIR/deployment.json
```

It reads the chain and checks:

- `Config` exists and belongs to this package;
- `Config`'s admin is the council in **your** council file;
- `Config` holds an upgrade key, and it is the key this package's publish created;
- that key names the latest package, and the upgrade policy is still "compatible";
- the latest package on chain is **byte for byte the one your checkout builds**. The tool
  compares the code the publish or upgrade transaction put on chain with your own build;
- `Config`'s version is your checkout's `VERSION`, so migrate has run.

Verify records what it saw in your deployment file. Every later step checks the chain again
and refuses if the package, the admin or the version changed since your verify.

On a public network, a passing verify also writes `move-robot/deployments.<network>.json` in
the checkout. That file belongs in the pull request that records the publish. It is the only
file the tool ever writes inside the repository, and a local run never writes it.

### The old package's upgrade key

The old registry package (`move/`, the one that holds the four test-period entries) has its
own upgrade key, which the deployer holds today. If the same people hold both keys, **keep
the old package's key out of reach until verify has passed** on the new package: on another
machine, or at least out of the key directory you use for the council. The two keys look the
same. The tool refuses to deposit another package's key, but nothing stops a person from
using the old key by hand. What happens to the old package is a separate decision, with its
own runbook.

### Set a fee

```sh
node scripts/deploy-robot.mjs prepare set-fee --network testnet \
  --council $COUNCIL_DIR/council.json --deployment $COUNCIL_DIR/deployment.json \
  --kind certification --mist 2000000 --out $COUNCIL_DIR/fee.envelope.json
```

`--kind` is `certification` or `permit`. `--mist` is the fee in MIST (1 SUI = 1,000,000,000
MIST); the contract refuses more than 1 SUI. Signers type the same `--kind` and `--mist`.

### Upgrade, then migrate

An upgrade replaces the code; `migrate` then moves `Config` to the new version, which locks
out every older version. Before preparing an upgrade:

- the new commit must raise `VERSION` in `move-robot/sources/config.move` above the last
  published version. The tool refuses otherwise, and so does CI;
- the new commit must not change `authorize_upgrade`, `commit_upgrade`, `assert_admin` or
  `accept_admin`. These stay callable in every published version, so a mistake there would be
  permanent. The tool refuses such an upgrade, and so does CI;
- on a public network, the role check must have passed on the new commit, as for a publish.

Check out the new commit, then:

```sh
node scripts/deploy-robot.mjs prepare upgrade --network testnet \
  --council $COUNCIL_DIR/council.json --deployment $COUNCIL_DIR/deployment.json \
  --out $COUNCIL_DIR/upgrade.envelope.json
```

The transaction authorizes the upgrade through `Config`, publishes the new code, and commits
the upgrade, all at once. After it executes:

1. Every member runs verify on the new commit. It fails with "run migrate", and that is expected.
   It also brings your record to the new package.
2. Prepare, sign and execute `migrate` (same options as above, step `migrate`).
3. Every member runs verify again; it must pass before anything else.

Between the upgrade and the migrate, the old version keeps working and the new one refuses
writes, so nobody sees an outage.

### Hand the admin role to a new council

The admin role, and with it the upgrade key, moves in two steps. Form the new council first
(section 1), and fund its address.

1. **The current council proposes.** Each current member receives the new council's file and
   recomputes its address (section 1, step 4):
   ```sh
   node scripts/deploy-robot.mjs prepare propose-admin --network testnet \
     --council $COUNCIL_DIR/council.json --deployment $COUNCIL_DIR/deployment.json \
     --to-council $COUNCIL_DIR/next-council.json --out $COUNCIL_DIR/propose.envelope.json
   ```
   The tool refuses a single-key address as the next admin. A new proposal replaces an
   earlier one. To withdraw a proposal before it is accepted, use the step `cancel-admin`.
2. **Each member of the new council builds their own record and verifies it against the
   current council**:
   ```sh
   node scripts/deploy-robot.mjs verify --network testnet --council $COUNCIL_DIR/current-council.json \
     --deployment $COUNCIL_DIR/deployment.json --from-publish <publish digest>
   ```
3. **The new council accepts**, signed by its own members:
   ```sh
   node scripts/deploy-robot.mjs prepare accept-admin --network testnet \
     --council $COUNCIL_DIR/council.json --current-council $COUNCIL_DIR/current-council.json \
     --deployment $COUNCIL_DIR/deployment.json --out $COUNCIL_DIR/accept.envelope.json
   ```
4. Every member of the new council runs verify with their own council file. From then on the
   former council can do nothing: the tool refuses its steps, and the contract would too.

## What can go wrong

| Step | What can go wrong | What to do |
|---|---|---|
| Forming the council | Members get different addresses | Do not use it. Compare the key list and its order; every member must pass the same keys in the same order. |
| Any | `sign` refuses: "not what your own data gives" | Do not sign. Either you typed different options, your checkout is a different commit, your record is out of date (run verify), or the envelope was changed. Ask the preparer over the second channel. |
| Any | `sign` refuses: "not the bytes that were announced" | Do not sign. The envelope is not the one announced. Ask for the digest again over the second channel. |
| Any | "These bytes are for another network" | The envelope was made for another network, or your node is on another one. Check `--network` (and `--rpc`). Never sign bytes for a network you did not intend. |
| Any | "stale bytes: prepare again" | The council spent the coin the bytes pay with, or an object changed, or the bytes expired. Prepare again and announce the new digest. Destroy the old envelope and its signatures. |
| Any | Two envelopes for the same step were signed | Tell the council. Execute **one** of them; the other then fails as stale. Never submit two conflicting envelopes at the same time: the network can lock the council's gas coin until the end of the epoch. |
| Execute | "the council needs 2" | Not enough valid signatures. Collect another member's signature. Nothing was sent. |
| Execute | "it was made over other bytes" | A member signed another envelope. That member signs this one. |
| Publish | The role check evidence is missing | Run the robot workflow on that commit by hand (`gh workflow run robot-contracts.yml --ref main`), wait for it to pass, try again. Do not publish without it. |
| Publish → deposit | Anything else happens between the two | If the loose key is still with the council and unused, deposit it now. If it was moved, used or made immutable, the registry is closed for good: publish again, and tell the owner. |
| Deposit | "belongs to package …" | You named another package's key, possibly the old package's. Stop, and check which key is which. |
| Verify | "The latest package is the one built from this checkout" fails | Your checkout is not the commit that was published, or your Sui version differs. Check out the announced commit and check `sui --version`. If it still fails, stop: what is on chain is not what was reviewed. |
| Verify | "Config's admin is this council" fails | Either your council file is wrong, or the admin moved. Compare with the others before doing anything. |
| Upgrade | "Raise VERSION" | The new commit forgot to raise `VERSION`. Fix it in a pull request; do not work around it. |
| Upgrade | A frozen function changed | The new commit changes one of the four functions that stay callable forever. Stop; that change needs its own review. |
| Upgrade → migrate | The council stops after the upgrade | Nothing breaks: the old version keeps working. Run migrate when ready. |
| Hand-over | Members of the old council are unreachable after the proposal | The proposal waits. It can be cancelled by the current council, or accepted by the new one. |
| Keys | Enough members lose their keys that the threshold cannot be reached | The admin role, and with it the upgrade key, is stuck for good. Keep recovery phrases offline, and hand over to a new council before members leave. |

## What this procedure protects against, and what it does not

**It protects against:**

- **A member handed doctored bytes.** A member signs only bytes identical to what their own
  rebuild gives. The rebuild uses their own data and the options they typed, and the bytes
  must also match the digest announced over a second channel.
- **A preparer who swaps the package.** The publish and upgrade bytes must contain exactly the
  modules each member builds from the announced commit, and verify compares the code on chain
  with each member's own build.
- **A signature replayed on another network.** The bytes name their chain, and the validators
  of any other chain reject them. They also expire after the next epoch, and they spend
  objects that exist on one network only.
- **Two half-finished runs mixed up.** Each member's record is built from one publish digest.
  An envelope for another deployment does not rebuild the same, and the tool says "two runs
  mixed up". The deposit refuses any key the publish did not create.
- **One member acting alone.** The chain requires the threshold, and the tool refuses to submit
  below it.

**It does not protect against:**

- **A member whose own machine is compromised.** Their checks run on that machine. The others'
  checks still hold, and an attacker who controls one machine still holds only one key.
- **The whole council agreeing to the wrong thing.** The tool checks that the bytes match what
  members asked for. It cannot check that what they asked for is right. Review is still needed.
- **An announced digest sent through the same channel as the envelope.** Then the two checks
  are one. Use a separate channel.
- **A node that lies.** Each member reads the chain through a node (`--rpc`, or the network's
  public fullnode by default). A node that lies to one member can make that member's checks
  pass wrongly, though it cannot change the bytes that member signs. Use the public fullnode or
  one you run. If members use different nodes, one lying node shows up as a disagreement.
- **The window between publish and deposit**, described above. The tool narrows it but cannot
  close it. Closing it would need the upgrade-key holder in a separate, already-published
  package. That is a decision for before mainnet.

## What has been tested

`scripts/test-deploy-robot-localnet.mjs` runs this whole procedure on two throwaway local
networks: three members per council, each with their own key directory, and every step run
through the commands above. It covers forming the council, publish, deposit and verify by
every member; two upgrades, each followed by migrate; a hand-over to a second council
(propose, cancel, propose again, accept), which then upgrades; and every refusal listed on
this page. CI runs it on every pull request that touches the robot package or this tool.

It has **not** been run on devnet, testnet or mainnet. In particular, one thing local
networks cannot prove: that testnet accepts transactions which name their chain (a
`ValidDuring` expiration). The read-only protocol configuration of testnet and mainnet has
that feature turned on, but no rehearsal has used it there yet.
