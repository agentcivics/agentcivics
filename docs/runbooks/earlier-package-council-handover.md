---
title: Upgrade the earlier package and hand it to the council (owner steps)
description: "Not for running until reviewed. The owner's commands, in order, to upgrade the test-period package on testnet and hand its treasury admin role and its upgrade key to the council. Every value that can be read today is filled in."
---

# Not for running until reviewed

::: danger Not for running until reviewed
A second reviewer reads this page before the owner runs any command on it. Until that review
is recorded on the pull request that adds this page, do not paste anything from it.
:::

This page upgrades the **earlier package** (the test-period package `0xa0c4c393…c9ec`, the one
MCP server 3.0.0, the hosted endpoint and the dapp still call) on **testnet** to the code on
`main`. It then hands its two powers to the council, the 2-of-3 multisig that already
administers the robot package:

- the **treasury admin role** (`Treasury.admin`): set the four fees, withdraw, and start the
  next hand-over;
- the **upgrade key** (`UpgradeCap` `0xbbe9d7f5…c7b5`): publish a new version of the package.

Nothing here touches the robot package (`move-robot/`) or its record.

How the steps were proven before this page was written, and what was not proven, is under
[What was proven](#what-was-proven). The generic description of the hand-over functions is in
[the treasury hand-over runbook](./treasury-council-handover.md).

## How to use this page

- Paste each grey block whole into **zsh**. Nothing in a block needs editing, except the lines
  that read `NAME=PASTE_THE_…_HERE`. Those are always in a block of their own, headed
  **Run this first**, and the block that uses them is headed **Then run this**.
- After every step there is a read-only check, the output to expect, and when to stop.
  **Stop** means: run nothing more from this page, and keep the terminal open.
- No command on this page prints, reads or sends a private key or a recovery phrase. Never
  paste a key or a recovery phrase anywhere, including into a chat.
- Commands that can change the chain are only the ones marked **sends a transaction**. Every
  other command reads, builds or simulates.
- Every result of a sent transaction is saved under `~/tmp/agentcivics/results/`. Those files
  are public information (digests, object IDs, events). They hold no key.

## The order, and what each step cannot undo

| Step | Who signs | Sends | Cannot be undone |
|---|---|---|---|
| 0. Checks | nobody | nothing | — |
| 1. Upgrade the package to `main` | deployer | yes | Version 4 exists for ever. Versions 1–3 stay callable. |
| 2. Propose the council as treasury admin | deployer | yes | Nothing: the deployer can cancel, or propose again. |
| 3. The council accepts | 2 of 3 members | yes | Only the council (2 signatures) can hand the role on. The deployer cannot take it back. |
| 4. Send the upgrade key to the council | deployer | yes | **One-way.** Only the council (2 signatures) can move the key again. |
| 5. Prove the hand-over | nobody | nothing | — |
| 6. Record the result | nobody | nothing | — |

**The single-key window.** From the moment step 1 lands until step 3 lands, the deployer's key
alone can withdraw from the treasury, change the fees and propose another admin, because the
deployer is still `Treasury.admin` and the new code has `withdraw_from_treasury`. This window
cannot be closed to zero: the hand-over functions exist only once the upgrade is on chain, and
a transaction cannot call a package it is publishing. Keep it to minutes: run steps 1, 2 and 3
in one sitting. The treasury balance was 0 on 2026-12-15, so the window exposes only the fees
paid in those minutes.

The deployer can upgrade alone until step 4 lands, as it has since 2026-05.

**Why this order.** The other possible order sends the upgrade key to the council first and has
the council publish the upgrade. It does not shorten the treasury window (the deployer is still
treasury admin when the new code lands), and it would put the first testnet multisig upgrade on
the critical path. In the order above, the deployer's upgrade is proven by a testnet dry run,
and the council's ability to upgrade is proven by a dry run in step 5 before anything depends
on it.

## Setup: in every new terminal

mise is not switched on in zsh by default. Paste this block in **every** terminal you use for
this page, before any other block. It loads the council variables from
`~/tmp/agentcivics/.mise.toml` and defines the values and small read-only helpers used below.

```zsh
cd ~/tmp/agentcivics
eval "$(mise activate zsh)"
eval "$(mise hook-env -s zsh)"
WORK_DIR=$HOME/tmp/agentcivics
CHECKOUT_DIR=$WORK_DIR/checkout
RESULTS_DIR=$WORK_DIR/results
mkdir -p $RESULTS_DIR
SUI=/opt/homebrew/bin/sui
EXPECTED_SUI_VERSION=1.86.0
TESTNET_CHAIN_ID=4c78adac
PROVEN_COMMIT=038199f
DEPLOYER=0x358b0ce1d7bc4f6a83f9c1e4a6ed7d63b0207a623ad9e9531e0a70b87f6cfeab
COUNCIL=0xeab2e573ba3de1b401be8762d557e4284c89424352f9ce567d78cff4390b105a
TREASURY=0xa99388ee8f71cc799720e916b15ea0a3514b6a44f352ce0283d7b694f844c7e5
UPGRADE_CAP=0xbbe9d7f59c962068b764f97d2e99e4bfd8bfe85a8db77bc98fa53ab8a7d8c7b5
CURRENT_PACKAGE=0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec
ORIGINAL_PACKAGE=0xa3d976d69b15f3a01cb3e428c0f55ccb582392223b3e19f66baf69159553fd92
show_result() { node -e 'const raw=require("fs").readFileSync(0,"utf8");const jsonStart=raw.match(/^\{\s*$/m);const start=jsonStart===null?-1:jsonStart.index;let result=null;try{result=JSON.parse(raw.slice(start))}catch(error){}if(start<0||result===null||result.effects===undefined){console.log("NO RESULT. The command said:");console.log(raw.slice(-1500));process.exit(1)}console.log("status:",JSON.stringify(result.effects.status));if(result.digest)console.log("digest:",result.digest);for(const event of result.events||[])console.log("event:",event.type.split("::").slice(1).join("::"),JSON.stringify(event.parsedJson));for(const change of result.objectChanges||[]){if(change.type==="published")console.log("published package:",change.packageId,"version",change.version);if(String(change.objectType).endsWith("::package::UpgradeCap"))console.log("UpgradeCap",change.type,"owner",JSON.stringify(change.owner))}'; }
show_treasury() { $SUI client object $TREASURY --json | node -e 'const treasury=JSON.parse(require("fs").readFileSync(0,"utf8")).content;console.log("treasury admin:",treasury.admin);console.log("treasury balance:",treasury.balance,"fees:",treasury.attestation_fee,treasury.permit_fee,treasury.affiliation_fee,treasury.verification_fee)'; }
show_upgrade_cap() { $SUI client object $UPGRADE_CAP --json | node -e 'const cap=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log("upgrade key owner:",JSON.stringify(cap.owner));console.log("upgrade key package:",cap.content.package,"version",cap.content.version,"policy",cap.content.policy)'; }
show_gas() { $SUI client gas $1 --json | node -e 'const gas=JSON.parse(require("fs").readFileSync(0,"utf8"));const coinTotal=gas.gasCoins.reduce((total,coin)=>total+Number(coin.mistBalance),0);console.log("coins:",gas.gasCoins.length,"coin total MIST:",coinTotal,"address balance MIST:",gas.addressMistBalance||0)'; }
show_unsigned() { $SUI keytool decode-or-verify-tx --tx-bytes $1 --json | node -e 'const transaction=JSON.parse(require("fs").readFileSync(0,"utf8")).tx.V1;const call=transaction.kind.ProgrammableTransaction.commands.map(command=>Object.keys(command)[0]==="MoveCall"?"MoveCall "+command.MoveCall.package+"::"+command.MoveCall.module+"::"+command.MoveCall.function:Object.keys(command)[0]);console.log("sender:",transaction.sender);console.log("commands:",call.join(" | "));console.log("gas paid from:",transaction.gas_data.payment.length===0?"the address balance":"coin "+transaction.gas_data.payment[0][0],"budget MIST:",transaction.gas_data.budget);console.log("valid in epochs:",JSON.stringify(transaction.expiration))'; }
member_signature() { node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).suiSignature)'; }
combined_signature() { node -e 'const combined=JSON.parse(require("fs").readFileSync(0,"utf8"));console.error("signature is for:",combined.multisigAddress);console.log(combined.multisigSerialized)'; }
echo setup done
```

**Expect:** `setup done`, and no error. If zsh prints `command not found: mise` or
`command not found: node`, stop.

## Step 0. Checks before anything is sent (read-only)

### 0.1 The tools and the council variables

```zsh
$SUI --version
node --version
for variable_name in COUNCIL_DIR SUI_CONFIG_DIR MEMBER_1_KEYS MEMBER_2_KEYS MEMBER_3_KEYS MEMBER_1_ADDRESS MEMBER_2_ADDRESS MEMBER_3_ADDRESS MEMBER_1_PUBLIC_KEY MEMBER_2_PUBLIC_KEY MEMBER_3_PUBLIC_KEY; do if [[ -n ${(P)variable_name} ]]; then echo "OK $variable_name is set"; else echo "STOP $variable_name is empty"; fi; done
[[ $SUI_CONFIG_DIR == $MEMBER_1_KEYS ]] && echo "OK the default config is member 1" || echo "STOP SUI_CONFIG_DIR is not member 1"
```

**Expect:** `sui 1.86.0-…`, a Node version, eleven `OK … is set` lines and
`OK the default config is member 1`.
**Stop if** the Sui version is not 1.86.0, or any line starts with `STOP`.

### 0.2 The deployer's configuration

The deployer's key is not in `~/tmp/agentcivics`. You need the folder that holds the deployer's
`client.yaml` (the folder you would give as `SUI_CONFIG_DIR`; often `~/.sui/sui_config`). Only
its path is needed; nothing reads the key.

**Run this first** (replace only the text after `=`):

```zsh
DEPLOYER_SUI_CONFIG_DIR=PASTE_THE_FOLDER_THAT_HOLDS_THE_DEPLOYER_CLIENT_YAML_HERE
```

**Then run this:**

```zsh
if [[ -f $DEPLOYER_SUI_CONFIG_DIR/client.yaml ]]; then echo "OK client.yaml found"; else echo "STOP there is no client.yaml in $DEPLOYER_SUI_CONFIG_DIR"; fi
```

**Stop if** it prints `STOP`. Do not run the next block: without a `client.yaml`, `sui` starts
an interactive setup that would create a new key.

```zsh
SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI client addresses
[[ $(SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI client active-address) == $DEPLOYER ]] && echo "OK the active address is the deployer" || echo "STOP the active address is not the deployer"
[[ $(SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI client active-env) == testnet ]] && echo "OK deployer env is testnet" || echo "STOP deployer env is not testnet"
SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI client chain-identifier | /usr/bin/grep -q $TESTNET_CHAIN_ID && echo "OK deployer env is the testnet chain" || echo "STOP deployer env is not the testnet chain"
```

**Expect:** the address list contains `0x358b0ce1…feab`, then three `OK` lines.
**Stop if** `0x358b0ce1…feab` is not in the list. If it is in the list but the second line says
`STOP the active address is not the deployer`, this command only changes which address that
configuration uses by default, and sends nothing; run it, then run the block above again:

```zsh
SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI client switch --address $DEPLOYER
```

### 0.3 The three member configurations, and the council address

```zsh
for member_number in 1 2 3; do member_keys_variable=MEMBER_${member_number}_KEYS; member_address_variable=MEMBER_${member_number}_ADDRESS; member_public_key_variable=MEMBER_${member_number}_PUBLIC_KEY; SUI_CONFIG_DIR=${(P)member_keys_variable} $SUI keytool list --json | node -e 'const keys=JSON.parse(require("fs").readFileSync(0,"utf8"));const [address,publicKey,label]=process.argv.slice(1);const match=keys.find(key=>key.suiAddress===address);if(match===undefined){console.log("STOP",label,"has no key for",address)}else if(match.publicBase64Key===publicKey){console.log("OK",label,"holds",address,"with the expected public key")}else{console.log("STOP",label,"public key differs from .mise.toml")}' ${(P)member_address_variable} ${(P)member_public_key_variable} "member $member_number"; done
[[ $($SUI client active-env) == testnet ]] && echo "OK member 1 env is testnet" || echo "STOP member 1 env is not testnet"
$SUI client chain-identifier | /usr/bin/grep -q $TESTNET_CHAIN_ID && echo "OK member 1 env is the testnet chain" || echo "STOP member 1 env is not the testnet chain"
```

`sui keytool list` prints addresses and public keys only.

**Expect:** `OK member 1 holds 0xae731201…4d86`, `OK member 2 holds 0x4c690ea8…85c5`,
`OK member 3 holds 0xe8386301…28a1` (each "with the expected public key"), then two `OK`
lines. **Stop if** any line starts with `STOP`.

Now recompute the council address twice, from the public keys in `.mise.toml` and from the
council's own file in the checkout, and compare both with the address written on this page:

```zsh
ADDRESS_FROM_MISE=$($SUI keytool multi-sig-address --pks $MEMBER_1_PUBLIC_KEY $MEMBER_2_PUBLIC_KEY $MEMBER_3_PUBLIC_KEY --weights 1 1 1 --threshold 2 --json | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).multisigAddress')
COUNCIL_FILE_KEYS=($(node -e 'const council=require(process.argv[1]);for(const member of council.members)console.log(member.publicKey)' $CHECKOUT_DIR/move-robot/council.testnet.json))
COUNCIL_FILE_WEIGHTS=($(node -e 'const council=require(process.argv[1]);for(const member of council.members)console.log(member.weight)' $CHECKOUT_DIR/move-robot/council.testnet.json))
COUNCIL_FILE_THRESHOLD=$(node -pe 'require(process.argv[1]).threshold' $CHECKOUT_DIR/move-robot/council.testnet.json)
COUNCIL_FILE_ADDRESS=$(node -pe 'require(process.argv[1]).address' $CHECKOUT_DIR/move-robot/council.testnet.json)
ADDRESS_FROM_COUNCIL_FILE=$($SUI keytool multi-sig-address --pks $COUNCIL_FILE_KEYS --weights $COUNCIL_FILE_WEIGHTS --threshold $COUNCIL_FILE_THRESHOLD --json | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).multisigAddress')
echo "this page:         $COUNCIL"
echo "from .mise.toml:   $ADDRESS_FROM_MISE"
echo "council file says: $COUNCIL_FILE_ADDRESS"
echo "from council file: $ADDRESS_FROM_COUNCIL_FILE (threshold $COUNCIL_FILE_THRESHOLD, weights $COUNCIL_FILE_WEIGHTS)"
[[ $ADDRESS_FROM_MISE == $COUNCIL && $ADDRESS_FROM_COUNCIL_FILE == $COUNCIL && $COUNCIL_FILE_ADDRESS == $COUNCIL && $COUNCIL_FILE_THRESHOLD == 2 ]] && echo "OK all four agree, 2 of 3" || echo "STOP the council address does not agree"
```

**Expect:** four lines that all end in `0xeab2e573ba3de1b401be8762d557e4284c89424352f9ce567d78cff4390b105a`,
threshold 2, weights `1 1 1`, then `OK all four agree, 2 of 3`. **Stop if** it prints `STOP`.

If `$COUNCIL_DIR` also holds a copy of `council.testnet.json`, it must be the same file:

```zsh
if [[ -f $COUNCIL_DIR/council.testnet.json ]]; then cmp $COUNCIL_DIR/council.testnet.json $CHECKOUT_DIR/move-robot/council.testnet.json && echo "OK the council folder copy is identical"; else echo "no copy in the council folder, nothing to compare"; fi
```

**Stop if** `cmp` reports a difference.

### 0.4 The checkout holds exactly the code that was proven

The upgrade publishes what is in `~/tmp/agentcivics/checkout/move`. It must be the Move code of
commit `038199f` (the code dry-run against testnet, see [What was proven](#what-was-proven)),
with no local change.

```zsh
git -C $CHECKOUT_DIR fetch origin
git -C $CHECKOUT_DIR cat-file -e $PROVEN_COMMIT && echo "OK commit $PROVEN_COMMIT is present" || echo "STOP commit $PROVEN_COMMIT is missing"
git -C $CHECKOUT_DIR diff --quiet $PROVEN_COMMIT -- move/sources move/Move.toml move/Move.lock move/Published.toml && echo "OK the Move code matches $PROVEN_COMMIT" || echo "STOP the Move code differs from $PROVEN_COMMIT"
[[ -z $(git -C $CHECKOUT_DIR status --porcelain --untracked-files=all -- move) ]] && echo "OK no uncommitted or untracked file under move" || echo "STOP there are local changes under move"
/usr/bin/grep -E '^(published-at|version|upgrade-capability)' $CHECKOUT_DIR/move/Published.toml
```

**Expect:** three `OK` lines, then
`published-at = "0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec"`,
`version = 3` and
`upgrade-capability = "0xbbe9d7f59c962068b764f97d2e99e4bfd8bfe85a8db77bc98fa53ab8a7d8c7b5"`.
**Stop if** any line starts with `STOP` or a value differs.

### 0.5 What is on chain now

```zsh
show_treasury
show_upgrade_cap
$SUI client dynamic-field $TREASURY --json
echo deployer; show_gas $DEPLOYER
echo council; show_gas $COUNCIL
```

**Expect** (as read on 2026-12-15; the balance and fees may have moved if someone paid a fee):

- `treasury admin: 0x358b0ce1…feab`;
- `upgrade key owner: {"AddressOwner":"0x358b0ce1…feab"}`, package `0xa0c4c393…c9ec`, version
  `3`, policy `0`;
- the dynamic fields are empty (`{}`, or a list with no entry): no hand-over is pending;
- the deployer's coin total is at least `2100000000` (2.1 SUI). It was 3.75 SUI on 2026-12-15;
- the council's address balance is at least `100000000` (0.1 SUI). It was 12 SUI.

**Stop if** the admin or the key's owner is not `0x358b0ce1…feab`, the key is not at version
3, a dynamic field is listed, or the deployer has less than 2.1 SUI in coins. The upgrade alone
needs a 2 SUI gas budget, paid from coins (it costs about 1.32 SUI; the rest is returned).

## Step 1. The deployer upgrades the package

**What it does:** publishes version 4 of the package from `checkout/move`, with the upgrade key.
The shared objects (Treasury, Registry and the rest) stay the same. Calls through
`0xa0c4c393…c9ec` keep running version 3's code, and the fees they collect keep landing in
the same Treasury.

**Cannot be undone:** version 4 exists for ever. From the moment it lands, the deployer's key
alone can withdraw from the treasury until step 3. Go on to step 2 straight away.

**Do not** use `mise run upgrade` for this. It calls whichever `sui` comes first on your `PATH`
and does not choose the deployer's configuration. The record files are updated afterwards
from the saved result, in a pull request.

### 1.1 Dry run (sends nothing)

```zsh
SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI client upgrade $CHECKOUT_DIR/move --upgrade-capability $UPGRADE_CAP --gas-budget 2000000000 --dry-run --json 2>&1 | show_result
git -C $CHECKOUT_DIR status --short -- move
```

**Expect:** `status: {"status":"success"}`, a line `published package: 0x… version 4`, and an
`UpgradeCap mutated` line. The `git status` line prints nothing: a dry run changes no file.
On 2026-12-15 this dry run cost 1.32 SUI net and reported version 4.
**Stop if** the status is not success, or the version is not 4.

### 1.2 The upgrade (sends a transaction)

```zsh
SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI client upgrade $CHECKOUT_DIR/move --upgrade-capability $UPGRADE_CAP --gas-budget 2000000000 --json 2>&1 | tee $RESULTS_DIR/1-upgrade.json | show_result
```

**Expect:** `status: {"status":"success"}`, a `digest:` line and
`published package: 0x… version 4`. Note the package ID it prints.
**Stop if** the status is not success. If it failed, nothing changed on chain except the gas.

### 1.3 Check (read-only)

**Run this first:** paste the package ID that step 1.2 printed after `published package:`.

```zsh
NEW_PACKAGE=PASTE_THE_PUBLISHED_PACKAGE_ID_FROM_STEP_1_2_HERE
```

**Then run this:**

```zsh
show_upgrade_cap
[[ $($SUI client object $UPGRADE_CAP --json | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).content.package') == $NEW_PACKAGE ]] && echo "OK the upgrade key now points at $NEW_PACKAGE" || echo "STOP the pasted package is not the one the upgrade key points at"
show_treasury
/usr/bin/grep -E '^(published-at|version)' $CHECKOUT_DIR/move/Published.toml
```

**Expect:** the upgrade key is still owned by the deployer, at version `4`, package equal to
`NEW_PACKAGE`; `OK the upgrade key now points at …`; the treasury is unchanged (admin still the
deployer). `Published.toml` in the checkout should now show the new `published-at` and
`version = 4`, because the CLI records the upgrade there. If it still shows version 3, that is
not a reason to stop: the chain is the authority, and the follow-up pull request writes the
file. Either way, leave it as it is; do not commit or push it.
**Stop if** it prints `STOP`.

## Step 2. The deployer proposes the council as treasury admin

**What it does:** records the council as the proposed admin, inside the Treasury. Nothing moves
yet. **Can be undone:** the deployer can cancel with `cancel_treasury_admin_proposal`, or
propose again.

The **Then run this** blocks from here on use `NEW_PACKAGE`. If you opened a new terminal, paste
the setup block, then the `NEW_PACKAGE=` line from step 1.3 again.

### 2.1 Dry run, then the proposal (the second command sends a transaction)

```zsh
SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI client call --package $NEW_PACKAGE --module agent_registry --function propose_treasury_admin --args $TREASURY $COUNCIL --gas-budget 50000000 --dry-run --json 2>&1 | show_result
```

**Expect:** `status: {"status":"success"}` and an event `agent_registry::TreasuryAdminProposed`
with `"proposed_admin":"0xeab2e573…105a"`. **Stop if** not.

```zsh
SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI client call --package $NEW_PACKAGE --module agent_registry --function propose_treasury_admin --args $TREASURY $COUNCIL --gas-budget 50000000 --json 2>&1 | tee $RESULTS_DIR/2-propose.json | show_result
```

**Expect:** the same, with a `digest:` line.

### 2.2 Check (read-only)

The council's acceptance only succeeds if the pending admin is exactly the council address, so a
simulated acceptance with the council as sender checks the proposal:

```zsh
$SUI client call --package $NEW_PACKAGE --module agent_registry --function accept_treasury_admin --args $TREASURY --sender $COUNCIL --gas-budget 50000000 --dry-run --json 2>&1 | show_result
```

**Expect:** `status: {"status":"success"}` and an event `agent_registry::TreasuryAdminAccepted`
with `"new_admin":"0xeab2e573…105a"`. **Stop if** the status is a failure: an abort code `27`
means no proposal is pending, `28` means the pending address is not the council.

## Step 3. The council accepts (2 of 3 signatures)

**What it does:** the council becomes `Treasury.admin`. From then on, every fee change,
withdrawal and further hand-over needs 2 of the 3 member signatures.
**Cannot be undone by the deployer.** Only the council, with 2 signatures, can propose another
admin.

The council pays gas from its **address balance** (12 SUI on 2026-12-15). A transaction paid
that way is only valid for a short span of epochs (shown as `valid in epochs` below); a testnet
epoch lasts about a day. Build, sign and send in one sitting. If sending says the transaction
expired, build it again from 3.1 and sign again. The robot council tool cannot spend the
address balance, so nothing else competes for it.

### 3.1 Build the transaction (sends nothing)

```zsh
ACCEPT_BYTES=$($SUI client call --package $NEW_PACKAGE --module agent_registry --function accept_treasury_admin --args $TREASURY --sender $COUNCIL --gas-budget 50000000 --serialize-unsigned-transaction 2>/dev/null | tail -1)
show_unsigned $ACCEPT_BYTES
```

**Expect:** `sender: 0xeab2e573…105a`, one command
`MoveCall NEW_PACKAGE::agent_registry::accept_treasury_admin` (with your package ID),
`gas paid from: the address balance`, budget `50000000`. **Stop if** the sender, the package or
the function differs, or if it printed an error instead.

### 3.2 Two members sign, then send (the last command sends a transaction)

```zsh
SIGNATURE_1=$(SUI_CONFIG_DIR=$MEMBER_1_KEYS $SUI keytool sign --address $MEMBER_1_ADDRESS --data $ACCEPT_BYTES --json | member_signature)
SIGNATURE_2=$(SUI_CONFIG_DIR=$MEMBER_2_KEYS $SUI keytool sign --address $MEMBER_2_ADDRESS --data $ACCEPT_BYTES --json | member_signature)
COUNCIL_SIGNATURE=$($SUI keytool multi-sig-combine-partial-sig --pks $MEMBER_1_PUBLIC_KEY $MEMBER_2_PUBLIC_KEY $MEMBER_3_PUBLIC_KEY --weights 1 1 1 --threshold 2 --sigs $SIGNATURE_1 $SIGNATURE_2 --json | combined_signature)
```

**Expect:** one line, `signature is for: 0xeab2e573…105a`. **Stop if** the address differs or a
command printed an error. A signature is not a key; it is only valid for these exact bytes.

```zsh
$SUI client execute-signed-tx --tx-bytes $ACCEPT_BYTES --signatures $COUNCIL_SIGNATURE --json 2>&1 | tee $RESULTS_DIR/3-accept.json | show_result
```

**Expect:** `status: {"status":"success"}`, a `digest:` line and an event
`agent_registry::TreasuryAdminAccepted` with `"previous_admin":"0x358b0ce1…feab"` and
`"new_admin":"0xeab2e573…105a"`.

### 3.3 Check (read-only)

```zsh
show_treasury
$SUI client dynamic-field $TREASURY --json
```

**Expect:** `treasury admin: 0xeab2e573…105a`, and no dynamic field (the proposal was consumed).
**Stop if** the admin is not the council. Steps 4 to 6 depend on it.

## Step 4. The deployer sends the upgrade key to the council

**What it does:** the council address becomes the owner of the upgrade key. From then on, a new
version of the package needs 2 of the 3 member signatures.
**Cannot be undone by the deployer. This step is one-way.** If the address were wrong, the key
would be lost for ever and the package could never be upgraded again. The block below checks
the address three ways and sends only if all three agree.

### 4.1 Check the address, then dry run (sends nothing)

```zsh
ADDRESS_FROM_COUNCIL_FILE=$($SUI keytool multi-sig-address --pks $(node -e 'for(const member of require(process.argv[1]).members)console.log(member.publicKey)' $CHECKOUT_DIR/move-robot/council.testnet.json) --weights 1 1 1 --threshold 2 --json | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).multisigAddress')
TREASURY_ADMIN_ON_CHAIN=$($SUI client object $TREASURY --json | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).content.admin')
echo "recomputed from move-robot/council.testnet.json: $ADDRESS_FROM_COUNCIL_FILE"
echo "treasury admin on chain (signed by 2 members in step 3): $TREASURY_ADMIN_ON_CHAIN"
echo "address the key will be sent to: $COUNCIL"
if [[ $ADDRESS_FROM_COUNCIL_FILE == $COUNCIL && $TREASURY_ADMIN_ON_CHAIN == $COUNCIL ]]; then COUNCIL_ADDRESS_CHECKED=$COUNCIL; echo "OK all three agree"; else COUNCIL_ADDRESS_CHECKED=; echo "STOP they do not agree"; fi
SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI client transfer --object-id $UPGRADE_CAP --to $COUNCIL_ADDRESS_CHECKED --gas-budget 50000000 --dry-run --json 2>&1 | show_result
```

**Expect:** three addresses that are all `0xeab2e573ba3de1b401be8762d557e4284c89424352f9ce567d78cff4390b105a`,
`OK all three agree`, then `status: {"status":"success"}` and
`UpgradeCap mutated owner {"AddressOwner":"0xeab2e573…105a"}`.
The treasury admin on chain is the strongest of the three: two members' keys signed for that
address in step 3, so the address is one the council can sign for.
**Stop if** it prints `STOP`, or the dry run fails, or the owner in the dry run is anything else.

### 4.2 Send the key (sends a transaction)

The command only runs if the check in 4.1 set `COUNCIL_ADDRESS_CHECKED` in this terminal.

```zsh
[[ $COUNCIL_ADDRESS_CHECKED == 0xeab2e573ba3de1b401be8762d557e4284c89424352f9ce567d78cff4390b105a ]] && SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI client transfer --object-id $UPGRADE_CAP --to $COUNCIL_ADDRESS_CHECKED --gas-budget 50000000 --json 2>&1 | tee $RESULTS_DIR/4-transfer-upgrade-key.json | show_result
```

**Expect:** `status: {"status":"success"}`, a `digest:` line and
`UpgradeCap mutated owner {"AddressOwner":"0xeab2e573…105a"}`. If it prints nothing at all, the
check did not pass in this terminal: run 4.1 again.

### 4.3 Check (read-only)

```zsh
show_upgrade_cap
```

**Expect:** `upgrade key owner: {"AddressOwner":"0xeab2e573…105a"}`, package `NEW_PACKAGE`,
version `4`, policy `0`.

## Step 5. Prove the hand-over on testnet (sends nothing)

Each command below is a dry run: it shows what the chain would do, and sends nothing.

```zsh
echo "deployer tries to withdraw:"; SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI client call --package $NEW_PACKAGE --module agent_registry --function withdraw_from_treasury --args $TREASURY 1 $DEPLOYER --gas-budget 50000000 --dry-run --json 2>&1 | show_result
echo "deployer tries to change a fee:"; SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI client call --package $NEW_PACKAGE --module agent_registry --function set_attestation_fee --args $TREASURY 0 --gas-budget 50000000 --dry-run --json 2>&1 | show_result
echo "deployer tries to change a fee through the old package ID:"; SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI client call --package $CURRENT_PACKAGE --module agent_registry --function set_attestation_fee --args $TREASURY 0 --gas-budget 50000000 --dry-run --json 2>&1 | show_result
echo "council changes a fee (to its current value):"; $SUI client call --package $NEW_PACKAGE --module agent_registry --function set_attestation_fee --args $TREASURY $($SUI client object $TREASURY --json | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).content.attestation_fee') --sender $COUNCIL --gas-budget 50000000 --dry-run --json 2>&1 | show_result
```

**Expect:** the three deployer attempts each show a failure status that contains
`MoveAbort` and ends in `22)` (`ENotTreasury`: the sender is not the treasury admin). The
council's fee change shows `status: {"status":"success"}`. **Stop and report if** any deployer
attempt succeeds.

Then the upgrade key. The deployer can no longer use it, and the council can:

```zsh
echo "deployer tries to upgrade:"; SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI client upgrade $CHECKOUT_DIR/move --upgrade-capability $UPGRADE_CAP --gas-budget 2000000000 --dry-run --json 2>&1 | show_result
echo "council upgrades (same code again, simulated):"; $SUI client upgrade $CHECKOUT_DIR/move --upgrade-capability $UPGRADE_CAP --sender $COUNCIL --gas-budget 2000000000 --dry-run --json 2>&1 | show_result
git -C $CHECKOUT_DIR status --short -- move
```

**Expect:** the deployer's attempt prints `NO RESULT` followed by an error saying the object is
owned by `0xeab2e573…105a`, not by the deployer. The council's simulated upgrade shows
`status: {"status":"success"}` and `published package: 0x… version 5` (nothing is published: it
is a dry run). `git status` lists `move/Published.toml` (changed in step 1) or nothing.
**Stop and report if** the deployer's attempt succeeds, or the council's fails.

The council cannot withdraw today because the treasury balance is 0; withdrawals by the council
were proven on a local network (see below).

## Step 6. Record the result (sends nothing)

```zsh
for result_file in $RESULTS_DIR/1-upgrade.json $RESULTS_DIR/2-propose.json $RESULTS_DIR/3-accept.json $RESULTS_DIR/4-transfer-upgrade-key.json; do echo $result_file; show_result < $result_file | /usr/bin/grep -E '^(status|digest|published)'; done
```

**Expect:** four `status: {"status":"success"}` lines, four digests and the new package ID.
These four digests and the package ID are public. Hand them over (paste them in the pull
request, or send the four files in `results/`); a follow-up pull request updates the records
and the pages listed in it. Do not send anything from the key folders.

## Later: council actions on this package

Every council action is the same three moves: build the bytes with `--sender $COUNCIL`, have
two members sign, combine and send. Paste the setup block and the `NEW_PACKAGE=` line first.
Change the two members in the `SIGNATURE_` lines if member 1 or 2 is not available; any two
of the three work, in any order. The `--pks` list in the combine command stays the same three
keys in the same order.

### Withdraw

**Run this first:**

```zsh
WITHDRAW_AMOUNT_MIST=PASTE_THE_AMOUNT_IN_MIST_HERE
WITHDRAW_RECIPIENT=PASTE_THE_RECIPIENT_ADDRESS_HERE
```

**Then run this** (the last command sends a transaction):

```zsh
show_treasury
COUNCIL_BYTES=$($SUI client call --package $NEW_PACKAGE --module agent_registry --function withdraw_from_treasury --args $TREASURY $WITHDRAW_AMOUNT_MIST $WITHDRAW_RECIPIENT --sender $COUNCIL --gas-budget 50000000 --serialize-unsigned-transaction 2>/dev/null | tail -1)
show_unsigned $COUNCIL_BYTES
SIGNATURE_1=$(SUI_CONFIG_DIR=$MEMBER_1_KEYS $SUI keytool sign --address $MEMBER_1_ADDRESS --data $COUNCIL_BYTES --json | member_signature)
SIGNATURE_2=$(SUI_CONFIG_DIR=$MEMBER_2_KEYS $SUI keytool sign --address $MEMBER_2_ADDRESS --data $COUNCIL_BYTES --json | member_signature)
COUNCIL_SIGNATURE=$($SUI keytool multi-sig-combine-partial-sig --pks $MEMBER_1_PUBLIC_KEY $MEMBER_2_PUBLIC_KEY $MEMBER_3_PUBLIC_KEY --weights 1 1 1 --threshold 2 --sigs $SIGNATURE_1 $SIGNATURE_2 --json | combined_signature)
$SUI client execute-signed-tx --tx-bytes $COUNCIL_BYTES --signatures $COUNCIL_SIGNATURE --json 2>&1 | show_result
```

**Expect:** `show_unsigned` shows the council as sender and `withdraw_from_treasury`; the
result shows an event `agent_registry::TreasuryWithdrawal` with the amount, the recipient,
`withdrawn_by` the council and the remaining balance. To stop before sending, run every line
but the last one.

### Change a fee

The four setters are `set_attestation_fee`, `set_permit_fee`, `set_affiliation_fee` and
`set_verification_fee`, each taking the treasury and the new fee in MIST.

**Run this first:**

```zsh
FEE_FUNCTION=PASTE_ONE_OF_THE_FOUR_SETTER_NAMES_HERE
NEW_FEE_MIST=PASTE_THE_NEW_FEE_IN_MIST_HERE
```

**Then run this** (the last command sends a transaction):

```zsh
COUNCIL_BYTES=$($SUI client call --package $NEW_PACKAGE --module agent_registry --function $FEE_FUNCTION --args $TREASURY $NEW_FEE_MIST --sender $COUNCIL --gas-budget 50000000 --serialize-unsigned-transaction 2>/dev/null | tail -1)
show_unsigned $COUNCIL_BYTES
SIGNATURE_1=$(SUI_CONFIG_DIR=$MEMBER_1_KEYS $SUI keytool sign --address $MEMBER_1_ADDRESS --data $COUNCIL_BYTES --json | member_signature)
SIGNATURE_2=$(SUI_CONFIG_DIR=$MEMBER_2_KEYS $SUI keytool sign --address $MEMBER_2_ADDRESS --data $COUNCIL_BYTES --json | member_signature)
COUNCIL_SIGNATURE=$($SUI keytool multi-sig-combine-partial-sig --pks $MEMBER_1_PUBLIC_KEY $MEMBER_2_PUBLIC_KEY $MEMBER_3_PUBLIC_KEY --weights 1 1 1 --threshold 2 --sigs $SIGNATURE_1 $SIGNATURE_2 --json | combined_signature)
$SUI client execute-signed-tx --tx-bytes $COUNCIL_BYTES --signatures $COUNCIL_SIGNATURE --json 2>&1 | show_result
show_treasury
```

### Upgrade the package with the council's key

Check out the reviewed commit to publish in `checkout/`, keeping the `Published.toml` that step 1
wrote (it must show the latest `published-at` and `version`). An upgrade needs a 2 SUI budget.
Simulate first, then build, sign and send:

```zsh
/usr/bin/grep -E '^(published-at|version)' $CHECKOUT_DIR/move/Published.toml
show_upgrade_cap
$SUI client upgrade $CHECKOUT_DIR/move --upgrade-capability $UPGRADE_CAP --sender $COUNCIL --gas-budget 2000000000 --dry-run --json 2>&1 | show_result
```

**Expect:** the `published-at` and `version` in `Published.toml` match the upgrade key's
package and version, and the simulation succeeds with the next version number. **Stop if** not.

```zsh
COUNCIL_BYTES=$($SUI client upgrade $CHECKOUT_DIR/move --upgrade-capability $UPGRADE_CAP --sender $COUNCIL --gas-budget 2000000000 --serialize-unsigned-transaction 2>/dev/null | tail -1)
show_unsigned $COUNCIL_BYTES
SIGNATURE_1=$(SUI_CONFIG_DIR=$MEMBER_1_KEYS $SUI keytool sign --address $MEMBER_1_ADDRESS --data $COUNCIL_BYTES --json | member_signature)
SIGNATURE_2=$(SUI_CONFIG_DIR=$MEMBER_2_KEYS $SUI keytool sign --address $MEMBER_2_ADDRESS --data $COUNCIL_BYTES --json | member_signature)
COUNCIL_SIGNATURE=$($SUI keytool multi-sig-combine-partial-sig --pks $MEMBER_1_PUBLIC_KEY $MEMBER_2_PUBLIC_KEY $MEMBER_3_PUBLIC_KEY --weights 1 1 1 --threshold 2 --sigs $SIGNATURE_1 $SIGNATURE_2 --json | combined_signature)
$SUI client execute-signed-tx --tx-bytes $COUNCIL_BYTES --signatures $COUNCIL_SIGNATURE --json 2>&1 | show_result
show_upgrade_cap
```

**Expect:** `show_unsigned` shows the council as sender and the commands
`MoveCall 0x2::package::authorize_upgrade | Upgrade | MoveCall 0x2::package::commit_upgrade`
(the package address may print in full). The result shows `published package: 0x…` with the
next version, and the key stays with the council at that version. Building the bytes does not
update `Published.toml`; after a successful council upgrade, the new `published-at` and
`version` must be written into it by hand in the follow-up pull request.

### Gas from a coin instead of the address balance

If the council's address balance is empty, add `--gas` with one of the council's coins to the
build command (for example `--gas 0x387f4997cc75b29f69d8d6db7055dcb98f8fda5a10d09ee9351993a0e06e525b`,
the council's coin on 2026-12-15; `show_gas $COUNCIL` lists them). A coin-paid transaction does
not expire by epoch, but it names the coin's current version: if anything spends from that coin
between building and sending (for example the robot council tool), the send fails and the bytes
must be built and signed again.

### Hand the role to another council

Use the hand-over in [the treasury hand-over runbook](./treasury-council-handover.md#_5-rotate-a-member-council-→-new-council):
the current council proposes the new address (2 signatures), the new council accepts (its own
threshold). Send the upgrade key to the new council only after it has accepted, with the same
three-way address check as step 4.

## What was proven

Before this page was written (2026-12-15), with no transaction sent to testnet:

1. **The live code is commit `ffe1257`, byte for byte.** Built with Sui 1.72.2 (the toolchain
   recorded in `Published.toml`), `ffe1257` produces the five modules exactly as stored on
   testnet in package `0xa0c4c393…c9ec`, compared with the bytes served by the testnet GraphQL
   endpoint. `main` at `038199f` differs from it only in `agent_registry` (the withdrawal and
   hand-over functions of #100); the other four modules build identically.
2. **The upgrade is compatible.** The function lists of the live package and of `main` are
   identical except for six new functions (`withdraw_from_treasury`, `propose_treasury_admin`,
   `accept_treasury_admin`, `cancel_treasury_admin_proposal`, `treasury_admin`,
   `pending_treasury_admin`). A testnet dry run of step 1, as the deployer
   (`--sender 0x358b…feab`, nothing signed), succeeded with Sui 1.86.0: version 4, the upgrade
   key mutated, net cost 1.32 SUI. With a 1 SUI budget it is refused (testnet's minimum for this
   upgrade is 1.071 SUI), so 2 SUI is used.
3. **Step 4's transfer**, dry-run on testnet as the deployer, succeeds and leaves the key owned
   by `0xeab2e573…105a`.
4. **The council address** recomputed from the three public keys in
   `move-robot/council.testnet.json` (weights 1, threshold 2) is `0xeab2e573…105a`.
5. **The whole sequence on a local network**, with a deployer key and a 2-of-3 council built
   from three separate key folders the way the real council is:
   - the deployer publishes `ffe1257` and upgrades to `main`;
   - after the upgrade, `verify_agent`, `issue_attestation_entry`, `issue_permit_entry`,
     `register_affiliation_entry`, `donate`, `agent_memory::gift` and `register_agent`, all
     called through the **old** package ID, still succeed, and every fee lands in the same
     Treasury;
   - the deployer proposes; an acceptance with one signature is refused by the chain
     (`Insufficient weight=1 threshold=2`); with two it succeeds, gas paid from the council's
     address balance only;
   - the deployer sends the upgrade key to the council;
   - the deployer is then refused on every power: withdraw, set a fee (through the new and the
     old package ID), propose itself back (all abort 22) and upgrade (the key is not its own);
   - the council changes a fee and withdraws with two signatures, gas from the address balance;
     a withdrawal signed by one member is refused, and so is a member's plain signature;
   - the council withdraws again with gas from a coin (`--gas`);
   - the council publishes a new version with the upgrade key it now owns (two signatures; one
     is refused), and calls through the oldest package ID still work afterwards.

   Script: `scripts/rehearse-earlier-package-upgrade.sh`.
6. **This page, block by block, on a local network.** Every grey block above, in page order,
   was pasted as written into an interactive zsh started with no startup files, with mise
   loading a `.mise.toml` laid out as described, three member key folders, a deployer key
   folder and a checkout at `038199f`. The only substitutions: the testnet IDs, the chain ID
   and the council address became those of the local network and a throwaway council; the
   `PASTE_THE_…_HERE` values were filled in; and `sui client upgrade` became
   `sui client test-upgrade --build-env testnet --pubfile-path …`, because a local network
   cannot use the testnet entry of `Published.toml`. Every step printed what this page says to
   expect, including the council's later withdrawal, fee change and upgrade, each paid from the
   address balance. Script: `scripts/rehearse-earlier-package-runbook.sh`. That run found and
   fixed one fault: the result reader mistook a `{` in the compiler's warnings for the start of
   the result, and reported a successful upgrade as `NO RESULT`.

**Not proven, and cannot be without a real testnet transaction:**

- signing on the owner's machine with the real member key folders and `.mise.toml` (the
  variable names and the member order were taken from the task, and step 0 checks them);
- a council-signed transaction on **this** package on testnet: step 3 is the first one;
- `sui client upgrade` (not `test-upgrade`) built with a multisig sender and executed on
  testnet. Step 5 simulates it; it has run only on a local network, through `test-upgrade`;
- the real `sui client upgrade` rewriting `Published.toml` (step 1.3 expects it to; the local
  runs used a separate publication file);
- how long a transaction paid from the address balance stays valid on testnet (its bytes name
  an epoch span and a set of allowed validators; on the local network it was signed and sent
  within the same epoch).
