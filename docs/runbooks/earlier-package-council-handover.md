---
title: Hand the earlier package to the council (owner steps)
description: "Done on testnet on 2026-12-16. One setup block, then one command per step: upgrade the test-period package on testnet and hand its treasury admin role and its upgrade key to the council. Council actions on the package are at the end."
---

# Hand the earlier package to the council (owner steps)

::: info Done on testnet on 2026-12-16
The owner ran the setup block and the six commands on testnet on 2026-12-16, and `prove`
printed `DONE`. **Do not run them again**: `status` now prints `NEXT: nothing`, and every
sending command refuses with `ALREADY DONE`.

| Step | Transaction | Signed by | Landed (UTC) |
|---|---|---|---|
| `upgrade` | [`FBwYvHYQ…`](https://testnet.suivision.xyz/txblock/FBwYvHYQcbmVFfXGQetEdEk7xDzM5NnvnZueVfaJp8Py) | the deployer | 11:03:32 |
| `propose` | [`8wbVwSoU…`](https://testnet.suivision.xyz/txblock/8wbVwSoUPDRZJqEtRBvaJH3fxP6Z1gYrvhucJbSr7Aqm) | the deployer | 11:04:15 |
| `accept` | [`7FfoL1e4…`](https://testnet.suivision.xyz/txblock/7FfoL1e4Jt6KLBU8tFZZkUZHcgYkmfEE8bGXmti5TzCy) | the council (2 of 3) | 11:04:49 |
| `send-key` | [`2xvUhLrN…`](https://testnet.suivision.xyz/txblock/2xvUhLrNsVW5LJLh8HrEEskuorKetacrCXAn8nU93Fad) | the deployer | 11:05:17 |

The result, read on testnet the same day: the package is at version 4,
`0xbbd850073bfabba142cff16620ec211c379c274c6064b996891ea66b9963e627` (built from `038199f`,
checked with `sui client verify-source`); the upgrade key and the treasury admin role belong to
the council, `0xeab2e573…105a`; the treasury holds 0 SUI. The council is provisional: its three
keys are held by one person, willtard. All six proofs of `prove` passed (listed under
[What was proven](#what-was-proven)). The records are `move/deployments.json`,
`move/Published.toml` and [On-chain state](/state).

What is still to use on this page: [Later: council actions](#later-council-actions-on-this-package).
:::

This upgrades the **earlier package** (the test-period package `0xa0c4c393…c9ec`, which MCP
server 3.0.0, the hosted endpoint and the dapp still call) on **testnet** to the code on `main`,
then hands two of its powers to the council, the 2-of-3 multisig that already administers the
robot package:

- the **treasury admin role**: set the fees, withdraw, hand the role on;
- the **upgrade key** (`0xbbe9d7f5…c7b5`): publish a new version of the package.

The moderation board's admin role stays with the deployer. Nothing here touches the robot
package or its record.

You paste **one setup block, once**, then type **six commands**. The commands are
`scripts/earlier-package-handover.mjs`. They read the chain before each step, show what a step
will send and its dry run, and send only after you type the step's name. The block-by-block
version they replace is kept as [the manual fallback](./earlier-package-council-handover-manual.md).

## What will happen, and what cannot be undone

| Command | Who signs | Sends | Cannot be undone |
|---|---|---|---|
| `check` | nobody | nothing | — |
| `upgrade` | deployer | yes | Version 4 exists for ever. Versions 1–3 stay callable. |
| `propose` | deployer | yes | Nothing: until `accept`, the deployer can cancel or propose again. |
| `accept` | the council (members 1 and 2) | yes | Only the council, with 2 of 3 signatures, can hand the role on. |
| `send-key` | deployer | yes | **One-way.** Only the council can move the key again. |
| `prove` | nobody | nothing | — |

From the moment `upgrade` lands until `accept` lands, the deployer's key alone can withdraw from
the treasury. Run `upgrade`, `propose` and `accept` one after the other, in one sitting. The
treasury held 0 SUI on 2026-12-15.

## Setup (once)

Open a terminal and paste this block. Its first line names the folder that holds the
deployer's `client.yaml`; if yours is elsewhere, change that line before pasting. Only the path
is used; nothing reads the key. Its second line is the fingerprint of the reviewed commands:
leave it as it is.

```zsh
DEPLOYER_SUI_CONFIG_DIR=~/.sui/sui_config
REVIEWED_COMMANDS=00d4f9b284140420cf45322f83b806831a56bdd6
cd ~/tmp/agentcivics
reviewed_files_hash() { (cd checkout && git hash-object -- scripts/earlier-package-handover.mjs scripts/deploy-robot.mjs scripts/check-robot-upgrade-rules.mjs package.json package-lock.json 2>/dev/null) | git hash-object --stdin; }
if [[ $(reviewed_files_hash) == $REVIEWED_COMMANDS ]]; then echo "OK the checkout already holds the reviewed commands; it was not moved"
elif [[ -n $(git -C checkout status --porcelain --untracked-files=all) ]]; then echo "STOP the checkout has local changes: nothing was changed"; false
elif ! { git -C checkout fetch --quiet origin && git -C checkout checkout --quiet --detach origin/main; }; then echo "STOP the checkout could not be moved to origin/main: nothing was changed"; false
elif [[ $(reviewed_files_hash) != $REVIEWED_COMMANDS ]]; then echo "STOP origin/main does not hold the reviewed commands: the checkout was moved to it, and nothing else was changed"; false
else echo "OK the checkout was moved to origin/main"; fi && git --no-pager -C checkout log -1 --format='checkout: %H %s' && (cd checkout && npm ci --ignore-scripts --omit=optional --no-audit --no-fund --loglevel=error) && echo "OK node modules installed" && print -r -- "DEPLOYER_SUI_CONFIG_DIR=$DEPLOYER_SUI_CONFIG_DIR" >| deployer.env && cat deployer.env && print -r -- $REVIEWED_COMMANDS >| reviewed-commands.txt && echo "OK the commands are the reviewed ones"
```

**Expect:** `OK the checkout was moved to origin/main` (or, when pasted again, `OK the checkout
already holds the reviewed commands`), the commit it is at, `OK node modules installed`,
`DEPLOYER_SUI_CONFIG_DIR=` with the full path, and last `OK the commands are the reviewed ones`.
If it prints `STOP`, nothing after it ran: run nothing more and report the lines. Pasting it
again is harmless: once the checkout holds the reviewed commands it is never moved again.

What the second line checks: the files that run with your keys (the commands, the
`deploy-robot.mjs` code they reuse, the rules file it loads, and the two files `npm ci` installs
from) must have exactly the content that was reviewed, by git's own hash of each file. A newer
`main` that changed any of them gives `STOP`. `npm ci` runs no install script
(`--ignore-scripts`) and skips the optional image library the commands do not use.

The setup writes two files, `~/tmp/agentcivics/deployer.env` and
`~/tmp/agentcivics/reviewed-commands.txt`; each command refuses to run if the checkout's files no
longer match the second. The commands read the council's values from
`~/tmp/agentcivics/.mise.toml` themselves, so mise does not need to be switched on in the
terminal. Nothing else needs pasting, in this terminal or a new one.

## The commands

Type each one in any terminal. Each starts by checking everything again, so a new terminal,
an interruption or a command typed twice is safe. Type the step's word only once its question
is on the screen: anything typed earlier is thrown away. The sending commands refuse to run with
piped input.

### Where am I (any time, sends nothing)

```zsh
node ~/tmp/agentcivics/checkout/scripts/earlier-package-handover.mjs status
```

It prints the upgrade key and the treasury admin as they are on chain, which results are saved,
and a line `NEXT:` with the command to type.

### 0. Check (sends nothing)

```zsh
node ~/tmp/agentcivics/checkout/scripts/earlier-package-handover.mjs check
```

**Prints when it goes well:** lines starting with `OK` for Sui 1.86, the commands (the reviewed
ones, as the setup block confirmed), each member's folder and the deployer's folder (testnet,
the expected address), the council address recomputed two ways, the checkout (the Move code is
the proven commit `038199f`, with no ignored or untracked file under `move/`), then the upgrade key at version 3
and the deployer as treasury admin, the SUI each holds, and
`OK every check passed. NEXT: … upgrade`.

### 1. Upgrade (sends a transaction)

```zsh
node ~/tmp/agentcivics/checkout/scripts/earlier-package-handover.mjs upgrade
```

It prints what it will send (the deployer signs; version 4 from `checkout/move`; the upgrade
key; a 2 SUI gas budget), the dry run (`status: success`, `published package: 0x… version 4`),
`modules: agent_memory, agent_moderation, agent_refusal, agent_registry, agent_reputation`
(exactly these five), then asks you to type `upgrade`. It checks `move/` again after you type the
word, because `sui` compiles it again when it sends. **Prints when it goes well:**
`status: success`, a digest, `new package: 0x… (version 4)`, `OK move/Published.toml now names
it` and `NEXT: … propose`.

`sui client upgrade` rewrites `checkout/move/Published.toml`; leave it as it is. If it prints
`WARN` instead (the file was not rewritten as expected, or the upgrade changed other files), go
on: from here no command uses the local `move/` files. `check` and `prove` print the same `WARN`
line and carry on, and `prove` compiles a fresh copy of the proven tree. Report the `WARN` lines
with the results.

### 2. Propose (sends a transaction)

```zsh
node ~/tmp/agentcivics/checkout/scripts/earlier-package-handover.mjs propose
```

Type `propose` when asked. **Prints when it goes well:** `status: success`, a digest, an event
`TreasuryAdminProposed` naming `0xeab2e573…105a`, and `NEXT: … accept`.

### 3. Accept (sends a transaction; the council signs)

```zsh
node ~/tmp/agentcivics/checkout/scripts/earlier-package-handover.mjs accept
```

It runs the dry run, builds the transaction and shows what members 1 and 2 will sign (sender
the council, one call `…::agent_registry::accept_treasury_admin`, gas from the council's address
balance, the epochs it is valid in). Type `accept` when asked; the two members then sign on
this machine, each with their own folder. **Prints when it goes well:** `member 1 signed`,
`member 2 signed`, `combined: 2 of 3`, `status: success`, a digest, an event
`TreasuryAdminAccepted` and `NEXT: … send-key`.

### 4. Send the upgrade key (sends a transaction; one-way)

```zsh
node ~/tmp/agentcivics/checkout/scripts/earlier-package-handover.mjs send-key
```

It prints the council address three ways (from the council file, the treasury admin on chain,
and the one written in the script) and refuses unless all three agree; then the dry run. Type
`send-key` when asked. **Prints when it goes well:** `status: success`, a digest, `upgrade key
mutated, owner {"AddressOwner":"0xeab2e573…105a"}` and `NEXT: … prove`.

### 5–6. Prove and record (sends nothing)

```zsh
node ~/tmp/agentcivics/checkout/scripts/earlier-package-handover.mjs prove
```

Dry runs only. **Prints when it goes well:** `OK` for each of: the deployer refused a withdrawal
and a fee change through the new and the old package ID (abort 22), the council's fee change
succeeds, the deployer's upgrade is refused because the key is the council's, the council's
upgrade succeeds (version 5, simulated); the four saved digests; `record saved:
…/results/handover-record.json` and `DONE`. After it, `status` prints `NEXT: nothing`.

Hand over the files in `~/tmp/agentcivics/results/` (digests, IDs and events; no key). A
follow-up pull request updates the records from them.

## When a command refuses

- `REFUSED:` then what is wrong, `What to do:` and `Nothing was sent.` Do what it says, or stop
  and report the lines. A refused command never sends anything.
- `ALREADY DONE:` the step has landed; the line `NEXT:` names the command to type.
- Typing anything other than the step's name at the question is a refusal: nothing is sent; type
  the command again when ready.
- `FAILED:` something was sent and did not land as expected. Run `status` and report the lines
  before anything else.
- **Interrupted while sending** (Ctrl-C, a closed terminal, a lost connection after you typed the
  word): the transaction may or may not have landed. Run `status`: it reads the chain and names
  the next command. Do not type the step again before `status` says so.
- If a step landed without its result being saved (for example after such an interruption),
  `prove` lists it as `MISSING` and the record holds `"digest": null` for it. The hand-over is
  not affected: `status` and `prove` read the chain. Report it; the digest is then found on the
  chain from the upgrade key's or the treasury's history.

The commands refuse, among others, when: `.mise.toml` is not trusted by mise (it says how to
trust it); a key folder holds no `client.yaml`; a folder's active address is not the expected one
(it gives the `sui client switch` line when the folder holds the right key); a folder is not on
testnet (mainnet and devnet included); the council file, `council/council.json` and `.mise.toml`
do not give the same council; the checkout's commands are not the reviewed ones; the checkout has
a local change, an ignored file under `move/`, or Move code that is not the proven commit's
(before the upgrade only); the deployer has too little SUI in coins (2.1 SUI for the upgrade) or the council too
little to pay its transaction; or the step before has not landed.

Results go to `~/tmp/agentcivics/results/`. A file that holds a success is never overwritten.

## Later: council actions on this package

**New terminal?** Paste the [setup block of the manual page](./earlier-package-council-handover-manual.md#setup-in-every-new-terminal)
first: these blocks use its helpers. The council actions below do not use the
deployer, so that page's step 0.2 is not needed for them; the setup block sets `NEW_PACKAGE` to the latest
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

The commands run the same `sui` commands the [manual fallback](./earlier-package-council-handover-manual.md)
ran, and everything listed under its [What was proven](./earlier-package-council-handover-manual.md#what-was-proven)
holds for them. In addition, on a local network laid out like `~/tmp/agentcivics` (checkout at
`5410cf4`, the council folder holding `council.json`, three member folders and a deployer folder),
the setup block and the six commands, typed exactly as above in a real terminal, ran the whole
hand-over, and every wrong path listed in `scripts/rehearse-earlier-package-handover-commands.sh`
was refused with nothing sent. Script: `scripts/rehearse-earlier-package-handover-commands.sh`.
On testnet, reads and dry runs only (`scripts/rehearse-earlier-package-handover-testnet-reads.sh`):
`status` and `check`, from a copy of that layout whose folders hold throwaway keys, refuse at
member 1's folder with nothing sent and no key prompt; and the deployer's upgrade of `main`,
simulated as `0x358b0ce1…cfeab`, succeeds, gives version 4 and publishes exactly the five
modules, both from the checkout and from a copy of the proven tree outside it (as `prove` does);
and the setup block, as written above, finds the reviewed commands at the commit it was run on.

**Shown by the real run on 2026-12-16** (before it, these could not be proven):

- the owner's real key folders and `.mise.toml` passed every check of the commands;
- the first council-signed transaction on this package on testnet, `accept`, succeeded with two
  of the three signatures, its gas paid from the council's address balance (the transaction
  names no gas coin);
- a real `sui client upgrade` executed on testnet and published version 4. It rewrote only
  `move/Published.toml` in the checkout, as expected (`localMoveFiles: "as expected"` in the
  record, no `WARN`); `Move.lock` did not change;
- the six proofs of `prove`, as dry runs on testnet after the hand-over: the deployer's
  withdrawal and fee changes (through the version 4 and the version 3 ID) abort with 22; the
  council's fee change succeeds; the deployer's upgrade is refused because the key is the
  council's; the council's upgrade of the same code succeeds as version 5;
- the version 4 code on chain is what `038199f` builds: `sui client verify-source` (Sui 1.86.0,
  read only) passed on a copy of that tree with the new `Published.toml`, and failed when one
  constant in `agent_registry` was changed.

**Still not proven:** a council upgrade or withdrawal executed on testnet (only simulated, and
the treasury holds 0 SUI); how long a transaction paid from the address balance stays valid on
testnet (not measured).
