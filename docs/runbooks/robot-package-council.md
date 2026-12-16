---
title: Robot package council procedure
description: For the members of the council that publishes and controls the robot package. How the council address is formed, how each member checks and signs on their own machine, and every step from publish to hand-over. The package was published on testnet on 2026-12-13 with this procedure.
---

# Robot package: the council's procedure

::: info Published on testnet on 2026-12-13
The council published the robot package (`move-robot/`) on Sui testnet on 2026-12-13 with
this procedure, from commit `5410cf4`, and deposited the upgrade key into `Config`. Its IDs are
in the council's public record, [`move-robot/deployments.testnet.json`](https://github.com/agentcivics/agentcivics/blob/main/move-robot/deployments.testnet.json),
and on the [on-chain state](/state) page. It is not on mainnet or devnet. Version 4.0.0 and
later of the MCP server (`@agentcivics/mcp-server@4`) read and write it, from a copy of that
public record bundled in the npm package. The hosted endpoint, the dapp and MCP server 3.0.0
and earlier run on the earlier test-period package; a hosted endpoint and a dapp for the robot
package are planned.

**An upgrade or an admin hand-over stops every installed MCP server 4.x** until a new server
version with the new record is published: see the last step of
[Upgrade, then migrate](#upgrade-then-migrate) and of
[Hand the admin role to a new council](#hand-the-admin-role-to-a-new-council).

**The council is provisional.** Its three keys are held today by one person, willtard, who
maintains the project. Two of the three signatures are needed for any step. The council will
be handed over to separate key holders with the admin hand-over below
([Hand the admin role to a new council](#hand-the-admin-role-to-a-new-council)); no date is set.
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
| A council folder **outside** the checkout, for example `~/robot-council/` | Your council file, your deployment record, envelopes and signatures go here. You exchange files from this folder with the others. The tool refuses to write them inside the repository. |
| Your own key directory, set with `SUI_CONFIG_DIR`, **outside the council folder**, for example `~/robot-council-key/` | The tool asks `sui keytool` to sign with the key in that directory. It never reads the key itself. Keep it apart from the folder whose files you send to others, so a key file is never shared by mistake. |
| A second channel to the other members (a call, a chat you trust) | To compare the council address, the next council's address and every transaction digest, outside the files you exchange. |
| For a publish or an upgrade on a public network, **every member** (whoever prepares, inspects, signs or executes): the GitHub command-line tool (`gh`), logged in with `gh auth login` | The tool asks GitHub itself, with your login, whether the commit is on `main` of `agentcivics/agentcivics` and whether the role check passed on it. Without `gh`, or with a login GitHub refuses, it refuses. If GitHub is unavailable, wait and try again; there is no way around this check. |

All commands below run from the root of the checkout.

```sh
export SUI_CONFIG_DIR=~/robot-council-key           # your own key directory, never shared
COUNCIL_DIR=~/robot-council                         # your council folder, whose files you exchange
```

On a public network, name it every time: `--network testnet`. The tool has no default
network, never reads it from `sui client active-env`, and **refuses mainnet outright**.

## 1. Forming the council

1. **Each member makes a key** on their own machine, in their own key directory, and keeps the
   recovery phrase offline:
   ```sh
   sui client new-address ed25519 council-member
   ```
   In an empty key directory, this command first asks to create a configuration. Answering
   yes creates **two** keys and prints **two** recovery phrases: first a key with an automatic
   name, then the one named `council-member`. **Your address is the one named
   `council-member`**: `sui client addresses` lists each name with its address. The other key
   is not used for the council. Its phrase controls only that unused key; keep it apart from
   your council phrase so the two are never mixed up.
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

Each member keeps **their own** `council.json`. The tool recomputes the address from the keys
every time it loads a council file, and refuses a file whose address does not follow from its
keys. That check proves only that the file is consistent, **not whose keys are in it**: anyone
can make a consistent file from their own keys. So a council file you receive from someone
else (the next council's, for a hand-over) is never trusted on its own. Its address is read out
to you by that council's own members over the second channel, and you type it (see
[Hand the admin role to a new council](#hand-the-admin-role-to-a-new-council)).

**Gas.** The council address pays for its own transactions, with **every coin it holds**. That
is deliberate: a step that executes spends all of them, so it makes stale every envelope
prepared before it, including one that was signed and then dropped (see
[How every step works](#_2-how-every-step-works)). The tool sets a gas budget of 5 SUI for a
publish or an upgrade and 0.2 SUI for every other step, and refuses to prepare a step when the
council's coins together hold less. Only the gas actually used is charged. Before the publish,
**fund the council address with at least 5.2 SUI** (the publish's budget, then the deposit's),
from any wallet, in one transfer or several.

**Fund the council with a coin object, not through the faucet.** The faucet at faucet.sui.io
and `sui client send-funds` pay into an address's **address balance**, not into coin objects.
The tool cannot spend an address balance: it pays gas with every coin the council holds, which
is what makes earlier envelopes stale, and an address balance is not a coin. SUI sent that way
shows on the explorer at the council's address, yet the tool refuses to prepare and says how
much sits in the address balance. Send the council a coin instead, from a member's own wallet
on the same network (the faucet may fund that wallet; the command below turns its SUI into a
coin for the council). Replace `YOUR_MEMBER_ADDRESS` with your own address and `COUNCIL_ADDRESS`
with the council's. In zsh, keep the quotes:

```sh
sui client ptb --sender @YOUR_MEMBER_ADDRESS \
  --split-coins gas "[6000000000]" --assign council_coin \
  --transfer-objects "[council_coin]" @COUNCIL_ADDRESS --gas-budget 50000000
```

That sends 6 SUI (6,000,000,000 MIST) and costs the sender a few thousandths of a SUI in gas. Add `--dry-run`
first to see it succeed without sending anything. Send the coin **before** anyone prepares:
a coin that arrives after a prepare makes that envelope stale. An address balance does no
harm to the steps; the tool ignores it, and it stays where it is.

After a publish and a deposit on testnet, the coin left holds about 4.75 SUI. That is below
an upgrade's 5-SUI budget, so **send the council another coin before preparing an upgrade**.

A payment holds at most 200 coins. If the council ever holds more (anyone can send it coins),
the tool refuses every step and says so; then prepare, sign and execute the step
`merge-coins`, which takes only `--council`, until it holds at most 200. Anyone can also send
the council a coin between a prepare and a sign: the members' rebuild then no longer matches,
and the tool says "a coin arrived after the bytes were prepared". Prepare again. Someone who
keeps doing this can delay the council, at the cost of a transaction each time; they cannot
make it sign anything else.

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
  and the options you typed. If one byte of the commands differs from the envelope, it refuses;
- checks that the bytes name **your network's chain**; that they have a start epoch no later
  than the current one and an end epoch **no later than the next one**; that their gas price
  is the network's reference price and their gas budget the step's; and that they pay gas
  with **every coin the council holds now**, at its current version, in the tool's order
  (largest first), no more and no fewer;
- checks that every object they use exists on your network at exactly that version;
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
5. For a hand-over: the address you type after `--next-council-address` is the one the next
   council's members read out to you, not one copied from a file.
6. You are not signing a second envelope for a step you already signed. If a step must be
   prepared again, say so to the council first (see [What can go wrong](#what-can-go-wrong)).

Signed bytes are valid only on the network they name, and at most until the end of the epoch
after the one they were prepared in (on testnet, an epoch is about a day, so up to about two
days). **Until then, anyone who holds the bytes and enough signatures can submit them**, with
or without this tool, even if the council has given up on the step. Two things end them
sooner: the end epoch, and **any step the council executes**. Every envelope pays gas with
every coin the council held when it was prepared; those coins are still there when a later
step is prepared, so the later step pays with them too, and executing it spends them all.
A coin that arrives in between changes nothing: the later step pays with it as well. To drop a
step that already has enough signatures, execute any other step (if there is none to run, set
a fee to its current value), or wait out the end epoch, before anything else depends on it not
happening. If the epoch changes between prepare and sign, the
reference gas price may change with it: then prepare again.

## 3. The steps

### Publish

The package must be the one CI tested. On a public network, the tool refuses to prepare,
sign or execute a publish unless:

- the checkout is clean (no uncommitted change in `move-robot/`, `scripts/` or the package
  files; the council's public record `move-robot/deployments.<network>.json` is left out);
- GitHub says the commit is on `main` of `agentcivics/agentcivics`, so it went through review.
  The tool asks GitHub, not your local copy, whose remote could point anywhere;
- the robot workflow ran **on this exact commit**, as a push to `main` or a manual run, and its
  step "Role check on a throwaway local network" succeeded. A pull-request run does not count:
  it tests the merge of the branch into `main`, not this commit.

The preparer announces the **commit** with the step. Every member checks it out by its hash
(`git checkout <commit>`) before inspecting. The push run of the merge commit that changed the
robot package normally carries the evidence. If the workflow skipped the role check on the
announced commit (because no robot file changed in it), start a manual run **while that commit
is still the tip of `main`**: `gh workflow run robot-contracts.yml --ref main`. Then check that
the run is on the announced commit (`gh run list --workflow robot-contracts.yml --limit 1
--json headSha,status,conclusion`), and wait for it to pass. A manual run started after `main`
moved tests another commit, and the tool will not accept it.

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

**The council's public record.** The tool writes nothing inside the checkout. After the publish,
and after each upgrade and migrate, **the member who executed the step** runs verify with
`--public-record`, which writes the record outside the checkout:

```sh
node scripts/deploy-robot.mjs verify --network testnet \
  --council $COUNCIL_DIR/council.json --deployment $COUNCIL_DIR/deployment.json \
  --public-record $COUNCIL_DIR/deployments.testnet.json
```

That member copies it to `move-robot/deployments.testnet.json` on a new branch from `main`,
commits it, and opens a pull request. Another member runs the same verify with
`--public-record` on their own machine and compares the two files: at the same commit they are
identical. The record names only the **latest** published version (`latestVersion`), not every
version before it: a member who joined in a hand-over cannot list the earlier ones from their
own data, and the upgrade-rules check needs only the latest. Once merged, CI's upgrade-rules check reads the published version from it. Until it
is merged, the council can keep working: the clean-checkout check ignores this one file, so a
member may hold it uncommitted. Go back to the announced commit (`git checkout <commit>`)
before preparing or signing the next step.

**The council's file, next to the record.** For a public network, the council's own file is
committed next to the record after the publish, unchanged, as
`move-robot/council.<network>.json` (on testnet:
[`move-robot/council.testnet.json`](https://github.com/agentcivics/agentcivics/blob/main/move-robot/council.testnet.json)).
It holds only public values: the address, the threshold, and each member's public key, weight
and address. With it anyone can recompute the council's address and see that it is a 2-of-3
multisig, without decoding a transaction. It does not show who holds the keys. CI fails if its
address is not the record's `admin`, or does not follow from its keys, weights and threshold.
Unlike the record, it is not left out of the clean-checkout check: commit it through its pull
request before the next step, rather than holding it uncommitted.

### The old package's upgrade key

The old registry package (`move/`, the one that holds the four test-period entries) has its
own upgrade key. The deployer held it until 2026-12-16; since then it is owned by the council's
address itself, not held inside the robot package's `Config`, so the same 2 of 3 signatures
upgrade the old package, with [its own steps](./earlier-package-council-handover.md#later-council-actions-on-this-package).
The two keys look the same. The tool refuses to deposit another package's key into `Config`.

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
- **every member reads the diff of `move-robot/sources/config.move`** between the published
  commit and the new one, before signing. That reading is the real control over who can become
  admin or take the upgrade key in the new version. The check below is a net under it, not a
  replacement: it reads source text, and no list of patterns covers every way Move code can
  reach a field. Ask, for every changed line, whether it lets anyone but the council change the
  admin, the pending admin, the version or the upgrade key, or call something that does;
- `scripts/check-robot-upgrade-rules.mjs` catches the known ways to do that. The tool refuses
  an upgrade it fails, and so does CI. It requires that:
  - `authorize_upgrade`, `commit_upgrade` and `deposit_upgrade_cap` (callable in every published
    version), `accept_admin`, `propose_admin` and `cancel_admin_handover` (the only writers of
    the admin and the pending admin), and `assert_admin`, `assert_current_version`, `now` and
    `this_package_address` (which those rely on) do not change; and `migrate`, also callable in
    every version, still opens with the admin check and the version comparison;
  - only `accept_admin` writes the admin; only those three write the pending admin; only
    `migrate` writes the version; only `deposit_upgrade_cap` puts the upgrade key in and only
    `authorize_upgrade` and `commit_upgrade` borrow it mutably; nothing else builds or unpacks a
    `Config`;
  - every other function in `config.move` that can be called from outside the module and takes
    `Config` other than as `&Config` (in any spelling: `Config`, `Self::Config`, the full path)
    opens with the version guard and then the admin check. A function that takes only `&Config`
    is a read-only accessor and is not checked: nothing can be written through `&Config`;
  - `config.move` has no `macro fun`, no `use fun` and no other name for `Config`, and no item
    the check cannot classify; no attribute in the package holds a string literal (a string can
    carry text that looks like a `#[test_only]` attribute);
  - the compiler agrees with the check: the package is built, and the functions the compiler
    publishes in `config` (name, visibility, entry) must be exactly those the check read as
    published, and each must be compiled from exactly the source bytes the check read under that
    name. This catches source text that makes the check look at other functions or other bytes
    than the compiler does, whatever the trick; it does not catch the rules misjudging what the
    right bytes do, which is what your reading of the diff is for;
  - `VERSION` is declared exactly once (a second one in a comment is ignored);
- on a public network, the role check must have passed on the new commit, as for a publish.

An upgrade's gas budget is 5 SUI. If the council's coins hold less (after the publish and
deposit on testnet they hold about 4.75 SUI), send it another coin first, as under **Gas** in
[Forming the council](#_1-forming-the-council).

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

Between the upgrade and the migrate, the old version keeps working on chain and the new one
refuses writes.

4. On a public network, a member writes the public record (verify with `--public-record`) and
   opens the pull request that commits `move-robot/deployments.<network>.json`.
5. **Publish a new MCP server version with the new record.** Every installed MCP server 4.x
   compares the chain with the record bundled in its npm package; once the upgrade executes, the
   package the upgrade key names no longer matches, and the server refuses every robot read and
   write (only `agentcivics_server_status`, `agentcivics_hash_firmware` and
   `agentcivics_get_test_period_entry` still answer). A server started before the upgrade keeps
   its earlier check until it restarts. This lasts until a new version, built after step 4 has
   merged (`copy-deployments.mjs` bundles the record at publish), is on npm and users move to
   it. If the new version changes what a tool calls, it must also be tested against the new
   code. Plan this release before the upgrade; users see the outage from the upgrade on, not
   from the migrate.

### Hand the admin role to a new council

The admin role, and with it the upgrade key, moves in two steps. Form the new council first
(section 1), and fund its address (at least 0.2 SUI).

1. **The next council's address reaches each current member over the second channel.** At
   least two members of the next council read out its full address (all 66 characters, never a
   prefix) to each current member, by voice or in a chat that is not the channel the files
   travel through. Each current member writes it down from what they heard. **If two of them
   read out different addresses, stop**: nobody prepares or signs. The next council's members
   first compare their own council files with each other (each runs `council-address` with the
   same keys and the same order), agree on one address, and read it out again.
2. **The current council proposes.** Each current member also receives the next council's file.
   Everyone, the preparer and every signer, types the address they heard after
   `--next-council-address`:
   ```sh
   node scripts/deploy-robot.mjs prepare propose-admin --network testnet \
     --council $COUNCIL_DIR/council.json --deployment $COUNCIL_DIR/deployment.json \
     --to-council $COUNCIL_DIR/next-council.json --next-council-address <the address read out to you> \
     --out $COUNCIL_DIR/propose.envelope.json
   ```
   The tool refuses if the file does not give exactly that address. This is the check that
   matters: a file made from someone else's keys is consistent, so recomputing its address from
   its keys would pass, and the role would go to them. The tool shows every member of the
   proposed council with their full address, never a prefix, because a prefix can be matched by
   a key made for the purpose. It also refuses a single-key address as the next admin.

   A proposal **replaces** any proposal still pending when it executes: the tool says which one
   is pending when you prepare. `cancel-admin` withdraws **whichever proposal is pending when it
   executes**; its bytes name no address, so check the pending proposal (verify prints it) right
   before you sign a cancel.
3. **Each member of the new council builds their own record and verifies it against the
   current council.** First check out the commit of the **latest published version** (the
   current council announces it; it is the `verifiedCommit` of
   `move-robot/deployments.<network>.json` on `main`), because verify compares the code on chain
   with your build:
   ```sh
   node scripts/deploy-robot.mjs verify --network testnet --council $COUNCIL_DIR/current-council.json \
     --deployment $COUNCIL_DIR/deployment.json --from-publish <publish digest>
   ```
   The current council's file reaches you the way the next council's file reached them: its
   address is read out to you by at least two of its members, and verify then checks that this
   address is the admin on chain. **Check that the admin address verify prints is the one read
   out to you**, character by character; if it is not, stop.
4. **The new council accepts**, signed by its own members. The preparer **and every signer**
   name the current council's file with `--current-council`, because the step is checked against
   the council that is admin today:
   ```sh
   node scripts/deploy-robot.mjs prepare accept-admin --network testnet \
     --council $COUNCIL_DIR/council.json --current-council $COUNCIL_DIR/current-council.json \
     --deployment $COUNCIL_DIR/deployment.json --out $COUNCIL_DIR/accept.envelope.json
   ```
5. Every member of the new council runs verify with their own council file. From then on the
   former council can do nothing: the tool refuses its steps, and the contract would too.
6. On a public network, a member of the new council writes the public record (verify with
   `--public-record`) and replaces `move-robot/council.<network>.json` with the new council's
   own file, unchanged, in the **same** pull request. CI fails while the record names the new
   council and the file is still the old one's.
7. **Publish a new MCP server version with the new record.** Every installed MCP server 4.x
   checks that the admin on chain is the one in the record bundled in its npm package. From the
   moment the new council accepts, it refuses every robot read and write (only
   `agentcivics_server_status`, `agentcivics_hash_firmware` and
   `agentcivics_get_test_period_entry` still answer; a server started earlier keeps its check
   until it restarts). This lasts until a new version, published after step 6 has merged
   (`copy-deployments.mjs` bundles the record at publish), is on npm and users move to it. Plan
   this release before the accept.

## What can go wrong

| Step | What can go wrong | What to do |
|---|---|---|
| Forming the council | Members get different addresses | Do not use it. Compare the key list and its order; every member must pass the same keys in the same order. |
| Any | `sign` refuses: "not what your own data gives" | Do not sign. Either you typed different options, your checkout is a different commit, your record is out of date (run verify), or the envelope was changed. Ask the preparer over the second channel. |
| Any | `sign` refuses: "not the bytes that were announced" | Do not sign. The envelope is not the one announced. Ask for the digest again over the second channel. |
| Any | "These bytes are for another network" | The envelope was made for another network, or your node is on another one. Check `--network` (and `--rpc`). Never sign bytes for a network you did not intend. |
| Any | "stale bytes: prepare again" | A step was executed since (it spent the coins the bytes pay with), a coin arrived, an object changed, or the bytes expired. Prepare again and announce the new digest. Destroy the old envelope and its signatures. |
| Any | "a coin arrived after the bytes were prepared, or the preparer left it out" | Someone sent the council a coin between the prepare and your sign (or the preparer left a coin out). Do not sign. Prepare again. If it keeps happening, someone is delaying the council on purpose: prepare and sign within a short, agreed window. |
| Any | "signs nothing valid past epoch", "no end epoch", "not the network's reference price", "in another order than the tool does" | The bytes would stay valid longer than the tool allows, or pay differently from what your own tool computes. Do not sign. If the epoch changed since the bytes were prepared, prepare again; otherwise the envelope was changed. |
| Any | "The council's coins together hold … less than this step's gas budget" | Send the council the missing SUI, as a coin object (see **Gas** in [Forming the council](#_1-forming-the-council)). |
| Any | "holds no SUI to pay for gas", or "holds no SUI coin … The council does hold … in its address balance", while the explorer shows SUI at the council | The SUI came from the faucet or `sui client send-funds`, which pay into the address balance; the tool cannot spend it. A member sends the council a coin with the `sui client ptb` command the refusal prints, with `YOUR_MEMBER_ADDRESS` replaced by their own address (also under **Gas** in [Forming the council](#_1-forming-the-council)). Then prepare again. |
| Any | "The council holds N coins … Merge them first" | Prepare, sign and execute `merge-coins` (it takes only `--council`), until the council holds at most 200 coins. Then prepare the step again. |
| Any | Two envelopes for the same step were signed | Tell the council. Execute **one** of them; the other then fails as stale. Never submit two conflicting envelopes at the same time: the network can lock the council's gas coin until the end of the epoch. |
| Execute | "the council needs 2" | Not enough valid signatures. Collect another member's signature. Nothing was sent. |
| Execute | "it was made over other bytes" | A member signed another envelope. That member signs this one. |
| Publish, upgrade | The role check evidence is missing | While the announced commit is the tip of `main`, run the robot workflow by hand (`gh workflow run robot-contracts.yml --ref main`), check the run is on that commit, wait for it to pass, try again. Do not publish without it. |
| Publish, upgrade | "is not on main", "GitHub does not know commit" | The checked-out commit is not the reviewed one on `main`. Check out the announced commit. |
| Publish, upgrade | "gh is not installed", "Log in again", "wait and try again" | Install the GitHub command-line tool and run `gh auth login`. If GitHub is unavailable, wait; do not work around the check. |
| Publish → deposit | Anything else happens between the two | If the loose key is still with the council and unused, deposit it now. If it was moved, used or made immutable, the registry is closed for good: publish again, and tell the owner. |
| Deposit | "belongs to package …" | You named another package's key, possibly the old package's. Stop, and check which key is which. |
| Verify | "The latest package is the one built from this checkout" fails | Your checkout is not the commit that was published, or your Sui version differs. Check out the announced commit and check `sui --version`. If it still fails, stop: what is on chain is not what was reviewed. |
| Verify | "Config's admin is this council" fails | Either your council file is wrong, or the admin moved. Compare with the others before doing anything. |
| Upgrade | "Raise VERSION" | The new commit forgot to raise `VERSION`. Fix it in a pull request; do not work around it. |
| Upgrade | A frozen function changed | The new commit changes one of the ten pinned functions (the three that stay callable in every version, the three that write the admin or the pending admin, and the four they rely on), or the opening of `migrate`. Stop; that change needs its own review, and a change of the pin in the check itself, in the same pull request. |
| Upgrade | The check passes, but your reading of the `config.move` diff finds a way for someone other than the council to change the admin, the pending admin, the version or the upgrade key | Do not sign. Your reading wins over the check. Say so to the council, and open an issue so the check learns the new way. |
| Upgrade → migrate | The council stops after the upgrade | Nothing breaks: the old version keeps working. Run migrate when ready. |
| Hand-over | "This is not their council file" | The file you were given does not give the address the next council's members read out to you. Do not sign. Ask the next council's members for their address again, over the second channel, and ask where the file came from. |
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
  of any other chain reject them. They also spend objects that exist on one network only.
- **Signed bytes kept for later.** Members sign only bytes that end at most one epoch after the
  current one and pay gas with every coin the council holds, so any later step the council
  executes spends their coins and voids them, even if a coin arrived in between. Until then,
  signed bytes can still be submitted by anyone who holds them (see
  [How every step works](#_2-how-every-step-works)).
- **A council file made from someone else's keys.** For a hand-over, every member types the
  next council's address as its members read it out, and the tool refuses a file that does not
  give it.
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
- **A new version that hands control away in a way the upgrade-rules check does not know.** The
  check reads source text and cannot be complete; the council's own reading of the
  `config.move` diff is the control (see [Upgrade, then migrate](#upgrade-then-migrate)).
- **Someone sending the council coins to delay it.** Each coin that arrives between a prepare
  and a sign forces a new prepare. It cannot make the council sign anything else.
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

On testnet, the council ran publish, deposit and verify on 2026-12-13. A second verify, run
from a separate clean checkout of the same commit with `--from-publish`, passed every check and
wrote a public record identical to the council's. Upgrade, migrate, fees and the hand-over have
not been run on testnet.

`scripts/test-deploy-robot-localnet.mjs` runs this whole procedure on two throwaway local
networks: three members per council, each with their own key directory, and every step run
through the commands above. It covers forming the council, publish, deposit and verify by
every member; two upgrades, each followed by migrate; a hand-over to a second council
(propose, cancel, propose again, accept), which then upgrades; and the refusals in its result
table. Each refusal row passes only if the tool refused for the stated reason. They include a
consistent council file made from other keys, bytes rewritten to last 1000 epochs, to have no
end epoch, to pay with fewer coins, in another order or at another gas price, a coin arriving
between prepare and sign, a fully signed fee dropped and then a coin arriving before the next
step (it is refused by the tool and by the network after that step), a merge of more than 200
coins, a verify against code that differs from the chain's, and a council funded only
through `sui client send-funds` (the refusal names the address balance; after a member runs the
command it prints, prepare passes). The upgrade-rules check is run
on packages that break each rule, including the seven of the second review and variants tried
afterwards.

It also rehearses the public-network gates on a local network (`--rehearse-public-gates yes`),
from a clean clone of the checkout, with GitHub's answers given by a stand-in for `gh`: a
commit GitHub does not know, one not on `main`, one with no role check, `gh` missing, a refused
login, GitHub not answering; then a publish, the public record written outside the checkout,
and a fee set afterwards with the record in the checkout. The stand-in means the rehearsal
tests the tool's handling of GitHub's answers, not GitHub itself. CI runs the whole test on every
pull request that touches the robot package or this tool.

Not every refusal on this page has a row: for example, losing keys or a lying node cannot be
rehearsed this way.

It has **not** been run on devnet, testnet or mainnet. In particular, local networks cannot
prove that testnet accepts transactions which name their chain (a `ValidDuring` expiration),
or how many epochs ahead it accepts. The read-only protocol configuration of testnet and
mainnet has that feature turned on, but no rehearsal has used it there yet. The tool's own
limit (at most one epoch ahead) holds whatever the network accepts.
