---
title: Upgrade the earlier package and hand it to the council (manual fallback)
description: "Done on testnet on 2026-12-16, with the one-command-per-step page. This is the reviewed block-by-block version of the earlier package's hand-over; its setup block and council actions stay usable."
---

# Upgrade the earlier package and hand it to the council (manual fallback)

::: info Done on testnet on 2026-12-16
The hand-over was run on 2026-12-16 with [the owner steps](./earlier-package-council-handover.md)
(one command per step), not with this page; the digests are there. **Do not run steps 0 to 6
again.** The package is at version 4 (`0xbbd850073bfabba142cff16620ec211c379c274c6064b996891ea66b9963e627`),
and the upgrade key and the treasury admin role belong to the council, `0xeab2e573…105a`, whose
three keys are held by one person, willtard, while it is provisional.

What stays in use: the [setup block](#setup-in-every-new-terminal) (it now sets `NEW_PACKAGE`
to the version 4 ID, read from the upgrade key) and [Later: council actions](#later-council-actions-on-this-package).
`where_am_i` prints `NEXT the hand-over is complete`.

This page is the manual version the owner steps replaced, kept unchanged so nothing that was
reviewed is lost. A second worker reviewed it in three passes, the last on commit `4948928`.
:::

This page upgrades the **earlier package** (the test-period package `0xa0c4c393…c9ec`, the one
MCP server 3.0.0, the hosted endpoint and the dapp still call) on **testnet** to the code on
`main`. It then hands two of its powers to the council, the 2-of-3 multisig that already
administers the robot package:

- the **treasury admin role** (`Treasury.admin`): set the four fees, withdraw, and start the
  next hand-over;
- the **upgrade key** (`UpgradeCap` `0xbbe9d7f5…c7b5`): publish a new version of the package.

The moderation board's admin role (`ModerationBoard.admin`, `0x13670965…fedb`) stays with the
deployer and is not part of this hand-over. Nothing here touches the robot package
(`move-robot/`) or its record.

How the steps were proven before this page was written, and what was not proven, is under
[What was proven](#what-was-proven). The generic description of the hand-over functions is in
[the treasury hand-over runbook](./treasury-council-handover.md).

## How to use this page

- Paste each grey block whole into **zsh**. Nothing in a block needs editing, except the lines
  that read `NAME=PASTE_THE_…_HERE`. Those are always in a block of their own, headed
  **Run this first**, and the block that uses them is headed **Then run this**.
- After every step there is a read-only check, the output to expect, and when to stop.
  **Stop** means: run nothing more from this page, and keep the terminal open.
- **In every new terminal**, paste the [setup block](#setup-in-every-new-terminal) and then
  both blocks of [step 0.2](#_0-2-the-deployer-s-configuration) before anything else. Every
  command that uses the deployer's key refuses to run until step 0.2 has been pasted in that
  terminal.
- **If you lost your place** (a new terminal, an interruption, a block pasted twice), run
  [If you lost your place](#if-you-lost-your-place). It reads the chain and names the next step.
- No command on this page prints, reads or sends a private key or a recovery phrase, and none
  can start Sui's "create a new key" prompt: every `sui` command goes through a helper that
  first checks its key folder holds a `client.yaml`. Never paste a key or a recovery phrase
  anywhere, including into a chat.
- Commands that can change the chain are only the ones marked **sends a transaction**. Every
  other command reads, builds or simulates.
- Every result of a sent transaction is saved under `~/tmp/agentcivics/results/`. Those files
  are public information (digests, object IDs, events). They hold no key. A file that already
  holds a successful result is never overwritten: if a block is pasted again, its new output
  goes beside it, in a file ending in `.not-saved`, and a `NOTE` line says so.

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
this page, before any other block, then both blocks of step 0.2. It loads the council variables
from `~/tmp/agentcivics/.mise.toml` and defines the values and small helpers used below:

- `as_deployer` runs `sui` with the deployer's folder, and refuses unless step 0.2 was pasted in
  this terminal;
- `as_reader` runs `sui` with member 1's folder, for reads, simulations and building the
  council's transactions; `as_member 1`, `as_member 2` and `as_member 3` run `sui` with that
  member's folder, for signing. Each refuses if its folder holds no `client.yaml`;
- the `show_…` helpers and `where_am_i` only read.

It also sets `NEW_PACKAGE` from the upgrade key once step 1 has landed, so you never paste a
package ID.

```zsh
cd ~/tmp/agentcivics
eval "$(mise activate zsh)"
eval "$(mise hook-env -s zsh)"
WORK_DIR=$HOME/tmp/agentcivics
CHECKOUT_DIR=$WORK_DIR/checkout
RESULTS_DIR=$WORK_DIR/results
mkdir -p $RESULTS_DIR
SUI=/opt/homebrew/bin/sui
TESTNET_CHAIN_ID=4c78adac
PROVEN_COMMIT=038199f6825d80ea2707a2a15e8e2e3b9d40b2b0
DEPLOYER=0x358b0ce1d7bc4f6a83f9c1e4a6ed7d63b0207a623ad9e9531e0a70b87f6cfeab
COUNCIL=0xeab2e573ba3de1b401be8762d557e4284c89424352f9ce567d78cff4390b105a
TREASURY=0xa99388ee8f71cc799720e916b15ea0a3514b6a44f352ce0283d7b694f844c7e5
UPGRADE_CAP=0xbbe9d7f59c962068b764f97d2e99e4bfd8bfe85a8db77bc98fa53ab8a7d8c7b5
CURRENT_PACKAGE=0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec
ORIGINAL_PACKAGE=0xa3d976d69b15f3a01cb3e428c0f55ccb582392223b3e19f66baf69159553fd92
as_deployer() { if [[ -n $DEPLOYER_SUI_CONFIG_DIR && -f $DEPLOYER_SUI_CONFIG_DIR/client.yaml ]]; then SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR $SUI "$@"; else echo "STOP the deployer folder is not set in this terminal: paste both blocks of step 0.2 first. Nothing was run." >&2; return 1; fi; }
as_reader() { if [[ -n $MEMBER_1_KEYS && -f $MEMBER_1_KEYS/client.yaml ]]; then SUI_CONFIG_DIR=$MEMBER_1_KEYS $SUI "$@"; else echo "STOP member 1 folder is not set in this terminal: paste the setup block in ~/tmp/agentcivics first. Nothing was run." >&2; return 1; fi; }
as_member() { local member_number=$1; shift; local keys_variable=MEMBER_${member_number}_KEYS; local keys_folder=${(P)keys_variable}; if [[ -n $keys_folder && -f $keys_folder/client.yaml ]]; then SUI_CONFIG_DIR=$keys_folder $SUI "$@"; else echo "STOP member $member_number folder is not set in this terminal: paste the setup block first. Nothing was signed." >&2; return 1; fi; }
show_result() { node -e 'const raw=require("fs").readFileSync(0,"utf8");const jsonStart=raw.match(/^\{\s*$/m);const start=jsonStart===null?-1:jsonStart.index;let result=null;try{result=JSON.parse(raw.slice(start))}catch(error){}if(start<0||result===null||result.effects===undefined){console.log("NO RESULT. The command said:");console.log(raw.slice(-1500));process.exit(1)}console.log("status:",JSON.stringify(result.effects.status));if(result.digest)console.log("digest:",result.digest);for(const event of result.events||[])console.log("event:",event.type.split("::").slice(1).join("::"),JSON.stringify(event.parsedJson));for(const change of result.objectChanges||[]){if(change.type==="published")console.log("published package:",change.packageId,"version",change.version);if(String(change.objectType).endsWith("::package::UpgradeCap"))console.log("UpgradeCap",change.type,"owner",JSON.stringify(change.owner))}'; }
save_result() { local result_file=$1 command_output; command_output=$(cat); if [[ -f $result_file ]] && show_result < $result_file | /usr/bin/grep -q '^status: {"status":"success"}'; then print -r -- "$command_output" >| $result_file.not-saved; echo "NOTE $result_file already holds a successful result and was kept; this output went to $result_file.not-saved" >&2; else print -r -- "$command_output" >| $result_file; fi; print -r -- "$command_output"; }
read_field() { node -e 'let value="";try{const object=JSON.parse(require("fs").readFileSync(0,"utf8"));const field=process.argv[1];value=field==="owner"?(object.owner.AddressOwner||JSON.stringify(object.owner)):object.content[field]}catch(error){}console.log(value===undefined?"":value)' $1; }
upgrade_key_field() { as_reader client object $UPGRADE_CAP --json | read_field $1; }
treasury_field() { as_reader client object $TREASURY --json | read_field $1; }
show_treasury() { as_reader client object $TREASURY --json | node -e 'const treasury=JSON.parse(require("fs").readFileSync(0,"utf8")).content;console.log("treasury admin:",treasury.admin);console.log("treasury balance:",treasury.balance,"fees:",treasury.attestation_fee,treasury.permit_fee,treasury.affiliation_fee,treasury.verification_fee)'; }
show_upgrade_cap() { as_reader client object $UPGRADE_CAP --json | node -e 'const cap=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log("upgrade key owner:",JSON.stringify(cap.owner));console.log("upgrade key package:",cap.content.package,"version",cap.content.version,"policy",cap.content.policy)'; }
show_gas() { as_reader client gas $1 --json | node -e 'const gas=JSON.parse(require("fs").readFileSync(0,"utf8"));const coinTotal=gas.gasCoins.reduce((total,coin)=>total+Number(coin.mistBalance),0);console.log("coins:",gas.gasCoins.length,"coin total MIST:",coinTotal,"address balance MIST:",gas.addressMistBalance||0)'; }
show_unsigned() { as_reader keytool decode-or-verify-tx --tx-bytes $1 --json | node -e 'const transaction=JSON.parse(require("fs").readFileSync(0,"utf8")).tx.V1;const programmable=transaction.kind.ProgrammableTransaction;const call=programmable.commands.map(command=>Object.keys(command)[0]==="MoveCall"?"MoveCall "+command.MoveCall.package+"::"+command.MoveCall.module+"::"+command.MoveCall.function:Object.keys(command)[0]);console.log("sender:",transaction.sender);console.log("commands:",call.join(" | "));programmable.inputs.forEach((input,index)=>{if(input.Pure){const bytes=input.Pure;if(bytes.length===8){const number=bytes.reduce((total,byte,position)=>total+BigInt(byte)*(256n**BigInt(position)),0n);console.log("input",index+":","number",number.toString(),"= as MIST",(Number(number)/1e9).toString(),"SUI")}else if(bytes.length===32){console.log("input",index+":","address 0x"+bytes.map(byte=>byte.toString(16).padStart(2,"0")).join(""))}else{console.log("input",index+":","pure value of",bytes.length,"bytes")}}else{console.log("input",index+":",JSON.stringify(input).slice(0,200))}});console.log("gas paid from:",transaction.gas_data.payment.length===0?"the address balance":"coin "+transaction.gas_data.payment[0][0],"budget MIST:",transaction.gas_data.budget);console.log("valid in epochs:",JSON.stringify(transaction.expiration))'; }
member_signature() { node -e 'let signature="";try{signature=JSON.parse(require("fs").readFileSync(0,"utf8")).suiSignature||""}catch(error){}if(signature){console.log(signature)}else{console.error("STOP no signature was produced")}'; }
combined_signature() { node -e 'let combined=null;try{combined=JSON.parse(require("fs").readFileSync(0,"utf8"))}catch(error){}if(combined&&combined.multisigSerialized){console.error("signature is for:",combined.multisigAddress);console.log(combined.multisigSerialized)}else{console.error("STOP the signatures could not be combined")}'; }
load_new_package() { local key_version=$(upgrade_key_field version); if [[ -n $key_version ]] && (( key_version >= 4 )); then NEW_PACKAGE=$(upgrade_key_field package); echo "NEW_PACKAGE=$NEW_PACKAGE (the upgrade key is at version $key_version)"; else NEW_PACKAGE=; echo "NEW_PACKAGE is not set yet: the upgrade key is at version ${key_version:-unknown}, so step 1 has not landed"; fi; }
where_am_i() { local key_version=$(upgrade_key_field version) key_owner=$(upgrade_key_field owner) treasury_admin=$(treasury_field admin) accept_check; echo "upgrade key: version ${key_version:-unknown}, owner ${key_owner:-unknown}"; echo "treasury admin: ${treasury_admin:-unknown}"; if [[ -z $key_version || -z $key_owner || -z $treasury_admin ]]; then echo "STOP the chain could not be read"; return 1; fi; if [[ $key_version == 3 && $key_owner == $DEPLOYER && $treasury_admin == $DEPLOYER ]]; then echo "NEXT nothing has landed yet: step 0, then step 1"; return 0; fi; if (( key_version >= 4 )) && [[ $key_owner == $DEPLOYER && $treasury_admin == $DEPLOYER ]]; then load_new_package >/dev/null; accept_check=$(as_reader client call --package $NEW_PACKAGE --module agent_registry --function accept_treasury_admin --args $TREASURY --sender $COUNCIL --gas-budget 50000000 --dry-run --json 2>&1 | show_result); if [[ $accept_check == *'"status":"success"'* ]]; then echo "NEXT the council is the proposed admin: step 3"; elif [[ $accept_check == *', 27) in command'* ]]; then echo "NEXT the upgrade has landed and nothing is proposed: step 2"; else echo "STOP another address is proposed, or the check failed:"; echo $accept_check; fi; return 0; fi; if [[ $key_owner == $DEPLOYER && $treasury_admin == $COUNCIL ]]; then echo "NEXT the council is treasury admin and the deployer still holds the upgrade key: step 4"; return 0; fi; if [[ $key_owner == $COUNCIL && $treasury_admin == $COUNCIL ]]; then echo "NEXT the hand-over is complete: step 5, then step 6"; return 0; fi; echo "STOP this state is not one this page expects: run nothing more and report the lines above"; }
load_new_package
echo setup done
```

**Expect:** a line about `NEW_PACKAGE` (since 2026-12-16: `NEW_PACKAGE=0xbbd85007…e627 (the
upgrade key is at version 4)`, or a higher version after a council upgrade), then `setup done`, and no other error. If zsh prints
`command not found: mise` or `command not found: node`, or a line starting with `STOP`, stop.

## If you lost your place

Paste the setup block and both blocks of step 0.2 first, then this read-only block:

```zsh
show_upgrade_cap
show_treasury
where_am_i
```

`where_am_i` reads the upgrade key and the treasury admin, simulates the council's acceptance
when that tells the steps apart, and prints a line starting with `NEXT` or `STOP`:

| Upgrade key | Treasury admin | Proposed admin | Next |
|---|---|---|---|
| version 3, the deployer's | the deployer | — | step 0, then step 1 |
| version 4, the deployer's | the deployer | nobody | step 2 |
| version 4, the deployer's | the deployer | the council | step 3 |
| version 4, the deployer's | the council | — | step 4 (start with 4.1) |
| the council's | the council | — | step 5, then step 6 |
| anything else | | | **stop** and report |

Steps 2 to 4 need nothing from earlier terminals: the setup block reads `NEW_PACKAGE` from the
upgrade key, and step 4.1 recomputes the council address itself. Step 0's checks are for before
step 1 only; once the upgrade has landed, `Published.toml` and the upgrade key have changed, and
0.3 and 0.5 say so.

## Step 0. Checks before anything is sent (read-only)

Already sent something? Go to [If you lost your place](#if-you-lost-your-place) instead.

### 0.1 The tools and the council variables

```zsh
$SUI --version
node --version
for variable_name in COUNCIL_DIR SUI_CONFIG_DIR MEMBER_1_KEYS MEMBER_2_KEYS MEMBER_3_KEYS MEMBER_1_ADDRESS MEMBER_2_ADDRESS MEMBER_3_ADDRESS MEMBER_1_PUBLIC_KEY MEMBER_2_PUBLIC_KEY MEMBER_3_PUBLIC_KEY; do if [[ -n ${(P)variable_name} ]]; then echo "OK $variable_name is set"; else echo "STOP $variable_name is empty"; fi; done
[[ -n $MEMBER_1_KEYS && $SUI_CONFIG_DIR == $MEMBER_1_KEYS ]] && echo "OK the default config is member 1" || echo "STOP SUI_CONFIG_DIR is not member 1"
for member_number in 1 2 3; do keys_variable=MEMBER_${member_number}_KEYS; if [[ -f ${(P)keys_variable}/client.yaml ]]; then echo "OK member $member_number folder holds a client.yaml"; else echo "STOP member $member_number folder holds no client.yaml"; fi; done
```

**Expect:** `sui 1.86.0-…`, a Node version, eleven `OK … is set` lines,
`OK the default config is member 1` and three `OK member … holds a client.yaml` lines.
**Stop if** the Sui version is not 1.86.0, or any line starts with `STOP`.

### 0.2 The deployer's configuration

The deployer's key is not in `~/tmp/agentcivics`. You need the folder that holds the deployer's
`client.yaml` (the folder you would give as `SUI_CONFIG_DIR`; often `~/.sui/sui_config`). Only
its path is needed; nothing reads the key. Paste both blocks of this step **in every new
terminal**, after the setup block.

**Run this first** (replace only the text after `=`):

```zsh
DEPLOYER_SUI_CONFIG_DIR=PASTE_THE_FOLDER_THAT_HOLDS_THE_DEPLOYER_CLIENT_YAML_HERE
```

**Then run this:**

```zsh
if [[ -f $DEPLOYER_SUI_CONFIG_DIR/client.yaml ]]; then echo "OK client.yaml found"; else echo "STOP there is no client.yaml in $DEPLOYER_SUI_CONFIG_DIR"; fi
as_deployer client addresses
[[ -n $DEPLOYER && $(as_deployer client active-address) == $DEPLOYER ]] && echo "OK the active address is the deployer" || echo "STOP the active address is not the deployer"
[[ $(as_deployer client active-env) == testnet ]] && echo "OK deployer env is testnet" || echo "STOP deployer env is not testnet"
as_deployer client chain-identifier | /usr/bin/grep -q $TESTNET_CHAIN_ID && echo "OK deployer env is the testnet chain" || echo "STOP deployer env is not the testnet chain"
```

**Expect:** `OK client.yaml found`, the address list contains `0x358b0ce1…feab`, then three
`OK` lines. **Stop if** the first line says `STOP` (the folder is wrong, or the `PASTE_…` text
was left in; nothing else ran, and nothing was created), or if `0x358b0ce1…feab` is not in the
list. If it is in the list but a line says `STOP the active address is not the deployer`, this
command only changes which address that configuration uses by default, and sends nothing; run
it, then run the block above again:

```zsh
as_deployer client switch --address $DEPLOYER
```

### 0.3 Move the checkout to the proven commit

The upgrade publishes what is in `~/tmp/agentcivics/checkout/move`, and step 0.4 reads the
council's file from the same checkout. Both must come from commit `038199f` (the code dry-run
against testnet, see [What was proven](#what-was-proven)), with no local change. This block
fetches, refuses to move a checkout that has local changes, moves it to that commit by its full
hash (a "detached" checkout: no branch is changed), and prints where it now is. Pasting it again
is harmless: once the checkout is there, it stays there.

```zsh
git -C ${CHECKOUT_DIR:-NOT_SET} fetch --quiet origin && echo "OK fetched" || echo "WARNING the fetch failed; the lines below say whether the commit is present anyway"
CHECKOUT_CHANGES=$(git -C ${CHECKOUT_DIR:-NOT_SET} status --porcelain --untracked-files=all 2>&1) && CHECKOUT_READ=yes || CHECKOUT_READ=no
if [[ $CHECKOUT_READ == no ]]; then echo "STOP git could not read the checkout (was the setup block pasted?), so nothing was moved:"; echo $CHECKOUT_CHANGES; elif [[ -n $CHECKOUT_CHANGES ]]; then echo "STOP the checkout has local changes, so it was not moved:"; echo $CHECKOUT_CHANGES; elif [[ -n $PROVEN_COMMIT ]] && git -C $CHECKOUT_DIR cat-file -e "$PROVEN_COMMIT^{commit}" 2>/dev/null; then git -C $CHECKOUT_DIR -c advice.detachedHead=false checkout --quiet --detach $PROVEN_COMMIT && echo "OK the checkout was moved to $PROVEN_COMMIT"; else echo "STOP commit ${PROVEN_COMMIT:-unknown} is not in the checkout, even after the fetch: nothing was moved"; fi
echo "the checkout is now at: $(git -C ${CHECKOUT_DIR:-NOT_SET} log -1 --format='%H %s' 2>&1)"
[[ -n $PROVEN_COMMIT && $(git -C ${CHECKOUT_DIR:-NOT_SET} rev-parse HEAD 2>/dev/null) == $PROVEN_COMMIT && -z $(git -C ${CHECKOUT_DIR:-NOT_SET} status --porcelain --untracked-files=all 2>&1) ]] && echo "OK the checkout is at $PROVEN_COMMIT with no local change" || echo "STOP the checkout is not at $PROVEN_COMMIT with no local change"
/usr/bin/grep -E '^(published-at|version|upgrade-capability)' $CHECKOUT_DIR/move/Published.toml
```

**Expect:** `OK fetched`, `OK the checkout was moved to 038199f6825d…` (pasted again, it prints
the same line and nothing changes),
`the checkout is now at: 038199f6825d80ea2707a2a15e8e2e3b9d40b2b0 Council tool: name the address
balance in gas refusals; …`, `OK the checkout is at 038199f6825d… with no local change`, then
`published-at = "0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec"`,
`version = 3` and
`upgrade-capability = "0xbbe9d7f59c962068b764f97d2e99e4bfd8bfe85a8db77bc98fa53ab8a7d8c7b5"`.

**Stop if** any line starts with `STOP` or a value differs. If it says
`STOP the checkout has local changes`, nothing was moved, and the list below it says what:

- only ` M move/Published.toml`: step 1 has already landed (it rewrites that file). Go to
  [If you lost your place](#if-you-lost-your-place); do not change that file.
- anything else: the checkout holds work this page does not know about. Do not delete, discard,
  stash or commit it. Run nothing more, and report the list. Once it is dealt with, paste this
  block again.

### 0.4 The three member configurations, and the council address

```zsh
for member_number in 1 2 3; do member_address_variable=MEMBER_${member_number}_ADDRESS; member_public_key_variable=MEMBER_${member_number}_PUBLIC_KEY; as_member $member_number keytool list --json | node -e 'let keys=[];try{keys=JSON.parse(require("fs").readFileSync(0,"utf8"))}catch(error){}const [address,publicKey,label]=process.argv.slice(1);const match=keys.find(key=>key.suiAddress===address);if(match===undefined){console.log("STOP",label,"has no key for",address)}else if(match.publicBase64Key===publicKey){console.log("OK",label,"holds",address,"with the expected public key")}else{console.log("STOP",label,"public key differs from .mise.toml")}' ${(P)member_address_variable} ${(P)member_public_key_variable} "member $member_number"; done
[[ $(as_reader client active-env) == testnet ]] && echo "OK member 1 env is testnet" || echo "STOP member 1 env is not testnet"
as_reader client chain-identifier | /usr/bin/grep -q $TESTNET_CHAIN_ID && echo "OK member 1 env is the testnet chain" || echo "STOP member 1 env is not the testnet chain"
```

`sui keytool list` prints addresses and public keys only.

**Expect:** `OK member 1 holds 0xae731201…4d86`, `OK member 2 holds 0x4c690ea8…85c5`,
`OK member 3 holds 0xe8386301…28a1` (each "with the expected public key"), then two `OK`
lines. **Stop if** any line starts with `STOP`.

Now recompute the council address twice, from the public keys in `.mise.toml` and from the
council's own file in the checkout, and compare both with the address written on this page:

```zsh
ADDRESS_FROM_MISE=$(as_reader keytool multi-sig-address --pks $MEMBER_1_PUBLIC_KEY $MEMBER_2_PUBLIC_KEY $MEMBER_3_PUBLIC_KEY --weights 1 1 1 --threshold 2 --json | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).multisigAddress')
COUNCIL_FILE_KEYS=($(node -e 'const council=require(process.argv[1]);for(const member of council.members)console.log(member.publicKey)' $CHECKOUT_DIR/move-robot/council.testnet.json))
COUNCIL_FILE_WEIGHTS=($(node -e 'const council=require(process.argv[1]);for(const member of council.members)console.log(member.weight)' $CHECKOUT_DIR/move-robot/council.testnet.json))
COUNCIL_FILE_THRESHOLD=$(node -pe 'require(process.argv[1]).threshold' $CHECKOUT_DIR/move-robot/council.testnet.json)
COUNCIL_FILE_ADDRESS=$(node -pe 'require(process.argv[1]).address' $CHECKOUT_DIR/move-robot/council.testnet.json)
ADDRESS_FROM_COUNCIL_FILE=$(as_reader keytool multi-sig-address --pks $COUNCIL_FILE_KEYS --weights $COUNCIL_FILE_WEIGHTS --threshold $COUNCIL_FILE_THRESHOLD --json | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).multisigAddress')
echo "this page:         $COUNCIL"
echo "from .mise.toml:   $ADDRESS_FROM_MISE"
echo "council file says: $COUNCIL_FILE_ADDRESS"
echo "from council file: $ADDRESS_FROM_COUNCIL_FILE (threshold $COUNCIL_FILE_THRESHOLD, weights $COUNCIL_FILE_WEIGHTS)"
[[ -n $COUNCIL && $ADDRESS_FROM_MISE == $COUNCIL && $ADDRESS_FROM_COUNCIL_FILE == $COUNCIL && $COUNCIL_FILE_ADDRESS == $COUNCIL && $COUNCIL_FILE_THRESHOLD == 2 ]] && echo "OK all four agree, 2 of 3" || echo "STOP the council address does not agree"
```

**Expect:** four lines that all end in `0xeab2e573ba3de1b401be8762d557e4284c89424352f9ce567d78cff4390b105a`,
threshold 2, weights `1 1 1`, then `OK all four agree, 2 of 3`. **Stop if** it prints `STOP`.

The council's own copy of that file, `council.json` in `$COUNCIL_DIR`, must be the same file,
byte for byte:

```zsh
if [[ -f $COUNCIL_DIR/council.json && -f $CHECKOUT_DIR/move-robot/council.testnet.json ]]; then cmp $COUNCIL_DIR/council.json $CHECKOUT_DIR/move-robot/council.testnet.json && echo "OK the council folder copy is identical" || echo "STOP the council folder copy differs from the checkout"; else echo "STOP council.json or move-robot/council.testnet.json is missing: was step 0.3 pasted?"; fi
```

**Expect:** `OK the council folder copy is identical`. **Stop if** it prints `STOP`: a
difference means one of the two files is not the council's, and nothing below may rely on it.

### 0.5 What is on chain now

```zsh
show_treasury
show_upgrade_cap
as_reader client dynamic-field $TREASURY --json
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

**Stop if** the admin or the key's owner is not `0x358b0ce1…feab`, a dynamic field is listed,
or the deployer has less than 2.1 SUI in coins. The upgrade alone needs a 2 SUI gas budget,
paid from coins (it costs about 1.32 SUI; the rest is returned). If the key is already at
version 4 or more, step 1 has landed: go to [If you lost your place](#if-you-lost-your-place).

## Step 1. The deployer upgrades the package

**What it does:** publishes version 4 of the package from `checkout/move`, with the upgrade key.
The shared objects (Treasury, Registry and the rest) stay the same. Calls through
`0xa0c4c393…c9ec` keep running version 3's code, and the fees they collect keep landing in
the same Treasury.

**Cannot be undone:** version 4 exists for ever. From the moment it lands, the deployer's key
alone can withdraw from the treasury until step 3. Go on to step 2 straight away.

Both blocks below run only while the upgrade key is at version 3, so pasting one twice cannot
publish a second version.

**Do not** use `mise run upgrade` for this. It calls whichever `sui` comes first on your `PATH`
and does not choose the deployer's configuration. The record files are updated afterwards
from the saved result, in a pull request.

### 1.1 Dry run (sends nothing)

```zsh
UPGRADE_KEY_VERSION=$(upgrade_key_field version)
if [[ $UPGRADE_KEY_VERSION == 3 ]]; then as_deployer client upgrade $CHECKOUT_DIR/move --upgrade-capability $UPGRADE_CAP --gas-budget 2000000000 --dry-run --json 2>&1 | show_result; else echo "STOP the upgrade key is at version ${UPGRADE_KEY_VERSION:-unknown}, not 3: step 1 has already landed or the chain could not be read. Go to If you lost your place."; fi
git -C $CHECKOUT_DIR status --short -- move
```

**Expect:** `status: {"status":"success"}`, a line `published package: 0x… version 4`, and an
`UpgradeCap mutated` line. The `git status` line prints nothing: a dry run changes no file.
On 2026-12-15 this dry run cost 1.32 SUI net and reported version 4.
**Stop if** the status is not success, or the version is not 4.

### 1.2 The upgrade (sends a transaction)

```zsh
UPGRADE_KEY_VERSION=$(upgrade_key_field version)
if [[ $UPGRADE_KEY_VERSION == 3 ]]; then as_deployer client upgrade $CHECKOUT_DIR/move --upgrade-capability $UPGRADE_CAP --gas-budget 2000000000 --json 2>&1 | save_result $RESULTS_DIR/1-upgrade.json | show_result; else echo "STOP the upgrade key is at version ${UPGRADE_KEY_VERSION:-unknown}, not 3: nothing was sent. Go to If you lost your place."; fi
```

**Expect:** `status: {"status":"success"}`, a `digest:` line and
`published package: 0x… version 4`.
**Stop if** the status is not success. If it failed, nothing changed on chain except the gas.

### 1.3 Check (read-only)

```zsh
load_new_package
show_upgrade_cap
show_treasury
/usr/bin/grep -E '^(published-at|version)' $CHECKOUT_DIR/move/Published.toml
```

**Expect:** `NEW_PACKAGE=0x… (the upgrade key is at version 4)`, with the same ID that step 1.2
printed after `published package:`; the upgrade key is still owned by the deployer, at version
`4`; the treasury is unchanged (admin still the deployer). `Published.toml` in the checkout now
shows the new `published-at` and `version = 4`: the CLI records a real upgrade there. Leave
that file as it is; do not commit or push it.
**Stop if** `NEW_PACKAGE` is not set, or is not the ID step 1.2 printed.

## Step 2. The deployer proposes the council as treasury admin

**What it does:** records the council as the proposed admin, inside the Treasury. Nothing moves
yet. **Can be undone:** the deployer can cancel with `cancel_treasury_admin_proposal`, or
propose again. Pasting the proposal twice before step 3 sends a second proposal for the same
address, which replaces the first; nothing else changes. `2-propose.json` keeps the first result
and the second is saved beside it, in `2-propose.json.not-saved`. Once step 3 has landed the
deployer is no longer treasury admin, and the proposal block sends nothing.

**New terminal?** Paste the setup block, then both blocks of step 0.2, then go on here. The
setup block sets `NEW_PACKAGE` from the upgrade key.

### 2.1 Dry run, then the proposal (the second block sends a transaction)

```zsh
load_new_package
as_deployer client call --package $NEW_PACKAGE --module agent_registry --function propose_treasury_admin --args $TREASURY $COUNCIL --gas-budget 50000000 --dry-run --json 2>&1 | show_result
```

**Expect:** the `NEW_PACKAGE=` line, `status: {"status":"success"}` and an event
`agent_registry::TreasuryAdminProposed` with `"proposed_admin":"0xeab2e573…105a"`. **Stop if**
not.

```zsh
TREASURY_ADMIN_NOW=$(treasury_field admin)
if [[ -n $DEPLOYER && $TREASURY_ADMIN_NOW == $DEPLOYER ]]; then as_deployer client call --package $NEW_PACKAGE --module agent_registry --function propose_treasury_admin --args $TREASURY $COUNCIL --gas-budget 50000000 --json 2>&1 | save_result $RESULTS_DIR/2-propose.json | show_result; else echo "STOP the treasury admin is ${TREASURY_ADMIN_NOW:-unknown}, not the deployer: nothing was sent. Go to If you lost your place."; fi
```

**Expect:** the same, with a `digest:` line. **Stop if** it prints
`STOP the treasury admin is …`: go to [If you lost your place](#if-you-lost-your-place).

### 2.2 Check (read-only)

The council's acceptance only succeeds if the proposed admin is exactly the council address, so
a simulated acceptance with the council as sender checks the proposal:

```zsh
as_reader client call --package $NEW_PACKAGE --module agent_registry --function accept_treasury_admin --args $TREASURY --sender $COUNCIL --gas-budget 50000000 --dry-run --json 2>&1 | show_result
```

**Expect:** `status: {"status":"success"}` and an event `agent_registry::TreasuryAdminAccepted`
with `"new_admin":"0xeab2e573…105a"`. **Stop if** the status is a failure: an abort code `27`
means no proposal is pending, `28` means the proposed address is not the council.

## Step 3. The council accepts (2 of 3 signatures)

**What it does:** the council becomes `Treasury.admin`. From then on, every fee change,
withdrawal and further hand-over needs 2 of the 3 member signatures.
**Cannot be undone by the deployer.** Only the council, with 2 signatures, can propose another
admin. Sending the same signed bytes twice is harmless: the chain runs a transaction once, and
the second send prints the same result and digest again.

**New terminal?** Paste the setup block, then both blocks of step 0.2, then go on here.

The council pays gas from its **address balance** (12 SUI on 2026-12-15). A transaction paid
that way is only valid for a short span of epochs (shown as `valid in epochs` below); a testnet
epoch lasts about a day. Build, sign and send in one sitting. If sending says the transaction
expired, build it again from 3.1 and sign again. The robot council tool cannot spend the
address balance, so nothing else competes for it.

### 3.1 Build the transaction and check it (sends nothing)

```zsh
load_new_package
ACCEPT_BYTES=$(as_reader client call --package $NEW_PACKAGE --module agent_registry --function accept_treasury_admin --args $TREASURY --sender $COUNCIL --gas-budget 50000000 --serialize-unsigned-transaction 2>/dev/null | tail -1)
show_unsigned $ACCEPT_BYTES
```

**Expect:** `sender: 0xeab2e573…105a`, one command
`MoveCall NEW_PACKAGE::agent_registry::accept_treasury_admin` (with your package ID), one input
(the Treasury), `gas paid from: the address balance`, budget `50000000`. **Stop if** the
sender, the package or the function differs, or if it printed an error instead.

### 3.2 Two members sign, then send (the last block sends a transaction)

```zsh
SIGNATURE_1=$(as_member 1 keytool sign --address $MEMBER_1_ADDRESS --data $ACCEPT_BYTES --json | member_signature)
SIGNATURE_2=$(as_member 2 keytool sign --address $MEMBER_2_ADDRESS --data $ACCEPT_BYTES --json | member_signature)
COUNCIL_SIGNATURE=$(as_reader keytool multi-sig-combine-partial-sig --pks $MEMBER_1_PUBLIC_KEY $MEMBER_2_PUBLIC_KEY $MEMBER_3_PUBLIC_KEY --weights 1 1 1 --threshold 2 --sigs $SIGNATURE_1 $SIGNATURE_2 --json | combined_signature)
```

**Expect:** one line, `signature is for: 0xeab2e573…105a`. **Stop if** the address differs or a
line starts with `STOP`. A signature is not a key; it is only valid for these exact bytes.

```zsh
as_reader client execute-signed-tx --tx-bytes $ACCEPT_BYTES --signatures $COUNCIL_SIGNATURE --json 2>&1 | save_result $RESULTS_DIR/3-accept.json | show_result
```

**Expect:** `status: {"status":"success"}`, a `digest:` line and an event
`agent_registry::TreasuryAdminAccepted` with `"previous_admin":"0x358b0ce1…feab"` and
`"new_admin":"0xeab2e573…105a"`. If you paste this block again by mistake, it prints the same
digest again and nothing changes; `3-accept.json` keeps the first result.

### 3.3 Check (read-only)

```zsh
show_treasury
as_reader client dynamic-field $TREASURY --json
```

**Expect:** `treasury admin: 0xeab2e573…105a`, and no dynamic field (the proposal was consumed).
**Stop if** the admin is not the council. Steps 4 to 6 depend on it.

## Step 4. The deployer sends the upgrade key to the council

**What it does:** the council address becomes the owner of the upgrade key. From then on, a new
version of the package needs 2 of the 3 member signatures.
**Cannot be undone by the deployer. This step is one-way.** If the address were wrong, the key
would be lost for ever and the package could never be upgraded again. The block below checks
the address three ways and sends only if all three agree. Pasting the send again after it landed
sends nothing: the block first checks that the deployer still owns the key.

**New terminal?** Paste the setup block, then both blocks of step 0.2, then go on here.

### 4.1 Check the address, then dry run (sends nothing)

```zsh
ADDRESS_FROM_COUNCIL_FILE=$(as_reader keytool multi-sig-address --pks $(node -e 'for(const member of require(process.argv[1]).members)console.log(member.publicKey)' $CHECKOUT_DIR/move-robot/council.testnet.json) --weights 1 1 1 --threshold 2 --json | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).multisigAddress')
TREASURY_ADMIN_ON_CHAIN=$(treasury_field admin)
echo "recomputed from move-robot/council.testnet.json: $ADDRESS_FROM_COUNCIL_FILE"
echo "treasury admin on chain (signed by 2 members in step 3): $TREASURY_ADMIN_ON_CHAIN"
echo "address the key will be sent to: $COUNCIL"
if [[ -n $COUNCIL && -n $ADDRESS_FROM_COUNCIL_FILE && -n $TREASURY_ADMIN_ON_CHAIN && $ADDRESS_FROM_COUNCIL_FILE == $COUNCIL && $TREASURY_ADMIN_ON_CHAIN == $COUNCIL ]]; then COUNCIL_ADDRESS_CHECKED=$COUNCIL; echo "OK all three agree"; else COUNCIL_ADDRESS_CHECKED=; echo "STOP they do not agree, or one is empty"; fi
as_deployer client transfer --object-id $UPGRADE_CAP --to $COUNCIL_ADDRESS_CHECKED --gas-budget 50000000 --dry-run --json 2>&1 | show_result
```

**Expect:** three addresses that are all `0xeab2e573ba3de1b401be8762d557e4284c89424352f9ce567d78cff4390b105a`,
`OK all three agree`, then `status: {"status":"success"}` and
`UpgradeCap mutated owner {"AddressOwner":"0xeab2e573…105a"}`.
The treasury admin on chain is the strongest of the three: two members' keys signed for that
address in step 3, so the address is one the council can sign for.
**Stop if** it prints `STOP`, or the dry run fails, or the owner in the dry run is anything else.

### 4.2 Send the key (sends a transaction)

The command only runs if the check in 4.1 set `COUNCIL_ADDRESS_CHECKED` in this terminal, and
only while the deployer still owns the upgrade key.

```zsh
UPGRADE_KEY_OWNER=$(upgrade_key_field owner)
if [[ $COUNCIL_ADDRESS_CHECKED == 0xeab2e573ba3de1b401be8762d557e4284c89424352f9ce567d78cff4390b105a && -n $DEPLOYER && $UPGRADE_KEY_OWNER == $DEPLOYER ]]; then as_deployer client transfer --object-id $UPGRADE_CAP --to $COUNCIL_ADDRESS_CHECKED --gas-budget 50000000 --json 2>&1 | save_result $RESULTS_DIR/4-transfer-upgrade-key.json | show_result; elif [[ $COUNCIL_ADDRESS_CHECKED == 0xeab2e573ba3de1b401be8762d557e4284c89424352f9ce567d78cff4390b105a ]]; then echo "STOP the upgrade key is owned by ${UPGRADE_KEY_OWNER:-unknown}, not the deployer: nothing was sent. Go to If you lost your place."; else echo "STOP the check in 4.1 did not pass in this terminal: nothing was sent. Run 4.1 again."; fi
```

**Expect:** `status: {"status":"success"}`, a `digest:` line and
`UpgradeCap mutated owner {"AddressOwner":"0xeab2e573…105a"}`. If it prints
`STOP the check in 4.1 did not pass`, run 4.1 again. If it prints `STOP the upgrade key is owned
by 0xeab2e573…105a`, the key was already sent: nothing was sent again, and
`4-transfer-upgrade-key.json` still holds the first result.

### 4.3 Check (read-only)

```zsh
show_upgrade_cap
```

**Expect:** `upgrade key owner: {"AddressOwner":"0xeab2e573…105a"}`, package `NEW_PACKAGE`,
version `4`, policy `0`.

## Step 5. Prove the hand-over on testnet (sends nothing)

**New terminal?** Paste the setup block, then both blocks of step 0.2, then go on here.

Each command below is a dry run: it shows what the chain would do, and sends nothing.

```zsh
load_new_package
echo "deployer tries to withdraw:"; as_deployer client call --package $NEW_PACKAGE --module agent_registry --function withdraw_from_treasury --args $TREASURY 1 $DEPLOYER --gas-budget 50000000 --dry-run --json 2>&1 | show_result
echo "deployer tries to change a fee:"; as_deployer client call --package $NEW_PACKAGE --module agent_registry --function set_attestation_fee --args $TREASURY 0 --gas-budget 50000000 --dry-run --json 2>&1 | show_result
echo "deployer tries to change a fee through the old package ID:"; as_deployer client call --package $CURRENT_PACKAGE --module agent_registry --function set_attestation_fee --args $TREASURY 0 --gas-budget 50000000 --dry-run --json 2>&1 | show_result
echo "council changes a fee (to its current value):"; as_reader client call --package $NEW_PACKAGE --module agent_registry --function set_attestation_fee --args $TREASURY $(treasury_field attestation_fee) --sender $COUNCIL --gas-budget 50000000 --dry-run --json 2>&1 | show_result
```

**Expect:** the three deployer attempts each show a failure status that contains
`MoveAbort` and ends in `22)` (`ENotTreasury`: the sender is not the treasury admin). The
council's fee change shows `status: {"status":"success"}`. **Stop and report if** any deployer
attempt succeeds.

Then the upgrade key. The deployer can no longer use it, and the council can:

```zsh
echo "deployer tries to upgrade:"; as_deployer client upgrade $CHECKOUT_DIR/move --upgrade-capability $UPGRADE_CAP --gas-budget 2000000000 --dry-run --json 2>&1 | show_result
echo "council upgrades (same code again, simulated):"; as_reader client upgrade $CHECKOUT_DIR/move --upgrade-capability $UPGRADE_CAP --sender $COUNCIL --gas-budget 2000000000 --dry-run --json 2>&1 | show_result
git -C $CHECKOUT_DIR status --short -- move
```

**Expect:** the deployer's attempt prints `NO RESULT` followed by an error saying the object is
owned by `0xeab2e573…105a`, not by the deployer. The council's simulated upgrade shows
`status: {"status":"success"}` and `published package: 0x… version 5` (nothing is published: it
is a dry run). `git status` lists only `move/Published.toml` (changed in step 1).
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

**New terminal?** Paste the setup block first. The council actions below do not use the
deployer, so step 0.2 is not needed for them; the setup block sets `NEW_PACKAGE` to the latest
version, read from the upgrade key.

Every council action is the same two blocks: **build and check** (prints what will be signed:
the function, the amount or fee, the recipient, the sender), then **sign and send**. Read the
first block's output before pasting the second. Change the two members in the `SIGNATURE_`
lines if member 1 or 2 is not available; any two of the three work, in any order. The `--pks`
list in the combine command stays the same three keys in the same order.

### Withdraw

**Run this first:**

```zsh
WITHDRAW_AMOUNT_MIST=PASTE_THE_AMOUNT_IN_MIST_HERE
WITHDRAW_RECIPIENT=PASTE_THE_RECIPIENT_ADDRESS_HERE
```

**Then build and check** (sends nothing):

```zsh
show_treasury
node -e 'console.log("you asked to withdraw",process.argv[1],"MIST =",(Number(process.argv[1])/1e9).toString(),"SUI, to",process.argv[2])' $WITHDRAW_AMOUNT_MIST $WITHDRAW_RECIPIENT
COUNCIL_BYTES=$(as_reader client call --package $NEW_PACKAGE --module agent_registry --function withdraw_from_treasury --args $TREASURY $WITHDRAW_AMOUNT_MIST $WITHDRAW_RECIPIENT --sender $COUNCIL --gas-budget 50000000 --serialize-unsigned-transaction 2>/dev/null | tail -1)
show_unsigned $COUNCIL_BYTES
```

**Expect:** `you asked to withdraw … SUI, to 0x…`, then `show_unsigned` with the council as
sender, `withdraw_from_treasury`, `input 1: number … = as MIST … SUI` with the same amount and
`input 2: address 0x…` with the same recipient. **Stop if** the amount in SUI or the recipient
is not what you meant: fix the two lines above and build again. Nothing has been signed.

**Then sign and send** (the last line sends a transaction):

```zsh
SIGNATURE_1=$(as_member 1 keytool sign --address $MEMBER_1_ADDRESS --data $COUNCIL_BYTES --json | member_signature)
SIGNATURE_2=$(as_member 2 keytool sign --address $MEMBER_2_ADDRESS --data $COUNCIL_BYTES --json | member_signature)
COUNCIL_SIGNATURE=$(as_reader keytool multi-sig-combine-partial-sig --pks $MEMBER_1_PUBLIC_KEY $MEMBER_2_PUBLIC_KEY $MEMBER_3_PUBLIC_KEY --weights 1 1 1 --threshold 2 --sigs $SIGNATURE_1 $SIGNATURE_2 --json | combined_signature)
as_reader client execute-signed-tx --tx-bytes $COUNCIL_BYTES --signatures $COUNCIL_SIGNATURE --json 2>&1 | show_result
```

**Expect:** `signature is for: 0xeab2e573…105a`, then an event
`agent_registry::TreasuryWithdrawal` with the amount, the recipient, `withdrawn_by` the council
and the remaining balance.

### Change a fee

The four setters are `set_attestation_fee`, `set_permit_fee`, `set_affiliation_fee` and
`set_verification_fee`, each taking the treasury and the new fee in MIST.

**Run this first:**

```zsh
FEE_FUNCTION=PASTE_ONE_OF_THE_FOUR_SETTER_NAMES_HERE
NEW_FEE_MIST=PASTE_THE_NEW_FEE_IN_MIST_HERE
```

**Then build and check** (sends nothing):

```zsh
show_treasury
node -e 'console.log("you asked",process.argv[1],"to set the fee to",process.argv[2],"MIST =",(Number(process.argv[2])/1e9).toString(),"SUI")' $FEE_FUNCTION $NEW_FEE_MIST
COUNCIL_BYTES=$(as_reader client call --package $NEW_PACKAGE --module agent_registry --function $FEE_FUNCTION --args $TREASURY $NEW_FEE_MIST --sender $COUNCIL --gas-budget 50000000 --serialize-unsigned-transaction 2>/dev/null | tail -1)
show_unsigned $COUNCIL_BYTES
```

**Expect:** the fee you asked for in SUI, then the council as sender, the setter's name in the
`MoveCall` line, and `input 1: number …` with the same fee. **Stop if** not.

**Then sign and send** (the last line sends a transaction):

```zsh
SIGNATURE_1=$(as_member 1 keytool sign --address $MEMBER_1_ADDRESS --data $COUNCIL_BYTES --json | member_signature)
SIGNATURE_2=$(as_member 2 keytool sign --address $MEMBER_2_ADDRESS --data $COUNCIL_BYTES --json | member_signature)
COUNCIL_SIGNATURE=$(as_reader keytool multi-sig-combine-partial-sig --pks $MEMBER_1_PUBLIC_KEY $MEMBER_2_PUBLIC_KEY $MEMBER_3_PUBLIC_KEY --weights 1 1 1 --threshold 2 --sigs $SIGNATURE_1 $SIGNATURE_2 --json | combined_signature)
as_reader client execute-signed-tx --tx-bytes $COUNCIL_BYTES --signatures $COUNCIL_SIGNATURE --json 2>&1 | show_result
show_treasury
```

**Expect:** an event `agent_registry::FeeUpdated` with the new amount, and the treasury showing
it.

### Upgrade the package with the council's key

Check out the reviewed commit to publish in `checkout/`. Its `move/Published.toml` must show the
latest `published-at` and `version`: on `main` it names version 4 since the record of
2026-12-16. An upgrade needs a 2 SUI budget.

**Build and check** (sends nothing):

```zsh
/usr/bin/grep -E '^(published-at|version)' $CHECKOUT_DIR/move/Published.toml
show_upgrade_cap
git -C $CHECKOUT_DIR log -1 --format='commit to publish: %H %s'
as_reader client upgrade $CHECKOUT_DIR/move --upgrade-capability $UPGRADE_CAP --sender $COUNCIL --gas-budget 2000000000 --dry-run --json 2>&1 | show_result
COUNCIL_BYTES=$(as_reader client upgrade $CHECKOUT_DIR/move --upgrade-capability $UPGRADE_CAP --sender $COUNCIL --gas-budget 2000000000 --serialize-unsigned-transaction 2>/dev/null | tail -1)
show_unsigned $COUNCIL_BYTES
```

**Expect:** the `published-at` and `version` in `Published.toml` match the upgrade key's
package and version; the commit is the reviewed one; the simulation succeeds with the next
version number; `show_unsigned` shows the council as sender and the commands
`MoveCall 0x…02::package::authorize_upgrade | Upgrade | MoveCall 0x…02::package::commit_upgrade`.
**Stop if** any of these differs.

**Then sign and send** (the last line sends a transaction):

```zsh
SIGNATURE_1=$(as_member 1 keytool sign --address $MEMBER_1_ADDRESS --data $COUNCIL_BYTES --json | member_signature)
SIGNATURE_2=$(as_member 2 keytool sign --address $MEMBER_2_ADDRESS --data $COUNCIL_BYTES --json | member_signature)
COUNCIL_SIGNATURE=$(as_reader keytool multi-sig-combine-partial-sig --pks $MEMBER_1_PUBLIC_KEY $MEMBER_2_PUBLIC_KEY $MEMBER_3_PUBLIC_KEY --weights 1 1 1 --threshold 2 --sigs $SIGNATURE_1 $SIGNATURE_2 --json | combined_signature)
as_reader client execute-signed-tx --tx-bytes $COUNCIL_BYTES --signatures $COUNCIL_SIGNATURE --json 2>&1 | show_result
show_upgrade_cap
```

**Expect:** `published package: 0x…` with the next version, and the key stays with the council at
that version. Building the bytes does not update `Published.toml`; after a successful council
upgrade, the new `published-at` and `version` must be written into it by hand in the follow-up
pull request, together with `latestUpgrade` in `move/deployments.json`: the drift check
(`scripts/check-id-drift.mjs`) fails while the two disagree.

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
6. **This page, block by block, on a local network.** Every grey block above was pasted as
   written into interactive zsh sessions started with no startup files, with mise loading a
   `.mise.toml` laid out as described, three member key folders, a deployer key folder and a
   checkout at `038199f`. The only substitutions: the testnet IDs, the chain ID and the council
   address became those of the local network and a throwaway council; the `PASTE_THE_…_HERE`
   values were filled in; and `sui client upgrade` became
   `sui client test-upgrade --build-env testnet --pubfile-path …`, because a local network
   cannot use the testnet entry of `Published.toml`. The run covers:
   - the whole page in order, with steps 2 to 6 and the council actions in a **new terminal**
     (setup block and step 0.2 pasted again), and `where_am_i` at every state of the table;
   - pasting twice: 1.1 and 1.2 after the upgrade (refused, no second version), 2.1, the send
     of step 3 and 4.2 (no change), and step 0 after step 1 (pointed to "If you lost your
     place");
   - the new-terminal mistakes: a deployer block without step 0.2, step 0.2 with its `PASTE_…`
     line left in, and every kind of block with the setup block not pasted. Each printed
     `STOP`, Sui's "create a new key" prompt never appeared, and no file appeared in the
     working folder.

   Script: `scripts/rehearse-earlier-package-runbook.sh`.

A reviewer reproduced points 1 to 3 and 6 independently, and also proved on a local network
that a real `sui client upgrade` (Sui 1.86) rewrites `Published.toml`, while `--dry-run` and
`--serialize-unsigned-transaction` do not.

**Not proven before the real run, and what the run of 2026-12-16 showed** (it used
[the owner steps](./earlier-package-council-handover.md#what-was-proven), which run the same
`sui` commands):

- signing on the owner's machine with the real member key folders and `.mise.toml`: shown; every
  check passed and two members signed `accept`;
- a council-signed transaction on **this** package on testnet: shown; `accept` succeeded with 2 of
  3 signatures, gas paid from the council's address balance;
- `sui client upgrade` built with a multisig sender and executed on testnet: **still not
  proven**. `prove` simulated it (success, version 5); it has run only on a local network,
  through `test-upgrade`. The deployer's own upgrade (single key) did execute on testnet and
  rewrote only `Published.toml`;
- how long a transaction paid from the address balance stays valid on testnet: **still not
  measured**.
