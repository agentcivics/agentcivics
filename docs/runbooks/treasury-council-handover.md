---
title: Treasury council hand-over runbook
description: Operator-facing. How the registry Treasury admin role moves from one address to a council multisig, how the council signs withdrawals, and how to rotate a member. On testnet the hand-over to the council was done on 2026-12-16.
---

# Treasury council hand-over runbook

::: info Done on testnet on 2026-12-16
The `agent_registry` functions from
[#100](https://github.com/agentcivics/agentcivics/pull/100) are on chain in the test-period
package's version 4 (`0xbbd850073bfabba142cff16620ec211c379c274c6064b996891ea66b9963e627`),
and only under that ID. On 2026-12-16 the deployer proposed the council
(`0xeab2e573…105a`, 2 of 3) and the council accepted; the deployer then sent it the
`UpgradeCap`. The council is provisional: its three keys are held by one person, willtard.
Steps 1–3 below are therefore done for testnet. The commands as they were run, with every
value filled in, and the council's later actions (withdraw, change a fee, upgrade) are in
[the owner steps](./earlier-package-council-handover.md).
:::

## What the admin role controls

`Treasury.admin` is one address. Every function below checks it, so whoever holds it holds
all of them, and a hand-over moves all of them together:

- `set_attestation_fee`, `set_permit_fee`, `set_affiliation_fee`, `set_verification_fee`
- `withdraw_from_treasury`
- `propose_treasury_admin`, `cancel_treasury_admin_proposal` (the next hand-over)

The goal is to make that address a Sui native multisig whose members are the council, for
example 2 of 3. Then no single key can withdraw, change a fee or move the role again.

Out of scope for this runbook:

- **The moderation board** has its own `admin` and its own `council` list in
  `agent_moderation.move`. This hand-over does not touch them.
- **The `UpgradeCap`** is not moved by these functions. Whoever holds it can publish an upgrade
  that changes these rules, so the council's control of the treasury is only as strong as the
  custody of the `UpgradeCap`. The cap has `store`, so it can be sent to the same multisig
  address with an ordinary transfer. On testnet that was done on 2026-12-16, after the
  council had accepted: see [the owner steps](./earlier-package-council-handover.md).

## How the hand-over works

It takes two steps, so that a mistyped or unusable address cannot capture the role:

1. The current admin calls `propose_treasury_admin(treasury, proposed_admin)`. This stores the
   proposal as a dynamic field on the Treasury object and emits `TreasuryAdminProposed`.
   Nothing moves yet, and the current admin keeps every power.
2. The proposed address signs `accept_treasury_admin(treasury)`. For a multisig, that means its
   threshold of members. The role moves and `TreasuryAdminAccepted` is emitted.

Before acceptance, the current admin can call `cancel_treasury_admin_proposal`, which emits
`TreasuryAdminProposalCancelled`. A new proposal replaces a pending one.

## Variables

```sh
# The version 4 ID (latestUpgrade.packageId in move/deployments.json): the only one with these functions
PACKAGE=0xbbd850073bfabba142cff16620ec211c379c274c6064b996891ea66b9963e627
TREASURY=0xa99388ee8f71cc799720e916b15ea0a3514b6a44f352ce0283d7b694f844c7e5
```

All `sui client` commands below run against testnet: `sui client switch --env testnet`.

## 1. Build the council address

Each member runs `sui keytool list` on their own machine and sends **only** their
`publicBase64Key`, which is the `flag || public key` value starting with `A…` for ed25519.
No private key leaves its owner.

```sh
PK_1=<member 1 publicBase64Key>
PK_2=<member 2 publicBase64Key>
PK_3=<member 3 publicBase64Key>

sui keytool multi-sig-address --pks $PK_1 $PK_2 $PK_3 --weights 1 1 1 --threshold 2
COUNCIL=<multisigAddress from the output>
```

The keys, their **order**, the weights and the threshold together define the address. Record
them exactly. Every later signature combination must pass the same list in the same order.

The council address pays gas for its own transactions, so give it a little SUI:

```sh
sui client ptb --split-coins gas "[200000000]" --assign council_gas \
  --transfer-objects "[council_gas]" @$COUNCIL --gas-budget 10000000
```

## 2. Propose (deployer, single key)

```sh
sui client switch --address <deployer address>
sui client call --package $PACKAGE --module agent_registry --function propose_treasury_admin \
  --args $TREASURY $COUNCIL --gas-budget 10000000
```

Check the `TreasuryAdminProposed` event in the output.

## 3. Accept (council, 2 of 3)

Build the unsigned transaction with the council as sender:

```sh
TX_BYTES=$(sui client call --package $PACKAGE --module agent_registry --function accept_treasury_admin \
  --args $TREASURY --sender $COUNCIL --gas-budget 10000000 --serialize-unsigned-transaction | tail -1)
```

Send `TX_BYTES` to two members. Each signs on their own machine:

```sh
sui keytool sign --address <member address> --data $TX_BYTES   # prints suiSignature
```

Combine the two signatures and submit:

```sh
COMBINED=$(sui keytool multi-sig-combine-partial-sig \
  --pks $PK_1 $PK_2 $PK_3 --weights 1 1 1 --threshold 2 \
  --sigs <suiSignature 1> <suiSignature 2> --json | jq -r .multisigSerialized)
sui client execute-signed-tx --tx-bytes $TX_BYTES --signatures $COMBINED
```

Check: the output shows `TreasuryAdminAccepted`, and `sui client object $TREASURY` shows
`admin` equal to `$COUNCIL`.

The transaction bytes pin a specific gas coin version. If the council address spends from
that coin before the signed transaction executes, rebuild `TX_BYTES` and sign again.

`multi-sig-combine-partial-sig` does **not** refuse fewer signatures than the threshold. The
chain does: a transaction carrying one signature is rejected with
`Insufficient weight=1 threshold=2`.

## 4. Withdraw (council, 2 of 3)

This is the same flow as step 3 with a different call:

```sh
TX_BYTES=$(sui client call --package $PACKAGE --module agent_registry --function withdraw_from_treasury \
  --args $TREASURY <amount in MIST> <recipient address> \
  --sender $COUNCIL --gas-budget 10000000 --serialize-unsigned-transaction | tail -1)
# two members: sui keytool sign --address <member> --data $TX_BYTES
# combine, then: sui client execute-signed-tx --tx-bytes $TX_BYTES --signatures $COMBINED
```

Every withdrawal emits `TreasuryWithdrawal` with the amount, the recipient,
`withdrawn_by` (the council address) and the remaining balance.

Fee changes follow the same flow, for example `set_attestation_fee` with
`--args $TREASURY <fee in MIST>`.

## 5. Rotate a member (council → new council)

Rotating is a hand-over from the current council address to a new multisig address.

1. Build the new address with the new key list:
   ```sh
   sui keytool multi-sig-address --pks $PK_1 $PK_2 $PK_4 --weights 1 1 1 --threshold 2
   ```
   Then fund it with gas, as in step 1.
2. The **current** council proposes. Build the transaction with `--sender $COUNCIL`, have 2 of
   the current members sign it, and combine with the **current** key list:
   ```sh
   TX_BYTES=$(sui client call --package $PACKAGE --module agent_registry --function propose_treasury_admin \
     --args $TREASURY $NEW_COUNCIL --sender $COUNCIL --gas-budget 10000000 --serialize-unsigned-transaction | tail -1)
   ```
3. The **new** council accepts. Build `accept_treasury_admin` with `--sender $NEW_COUNCIL`,
   have 2 of the new members sign it, and combine with the **new** key list
   (`--pks $PK_1 $PK_2 $PK_4`).

After acceptance, the old council address can do nothing. To withdraw a pending rotation,
the current council signs `cancel_treasury_admin_proposal` with `--args $TREASURY`.

## If keys are lost

If enough members lose their keys that the threshold can no longer be reached, the admin
role is stuck: no function can move it. Only an upgrade by the `UpgradeCap` holder could
add a recovery path. That is one more reason to decide the `UpgradeCap`'s custody together
with the council's.

## Rehearsed

This whole flow ran on an isolated local network before #100 was opened for review:

1. Publish `main`, then upgrade to the branch.
2. Create a 2-of-3 council from three throwaway keys, then propose and accept with 2 signatures.
3. Withdraw with 2 of 3: accepted. Withdraw with 1 of 3: rejected by the chain.
4. Withdraw or set a fee with the old deployer key: aborted with code 22.
5. Rotate to a new council; the old council address was then aborted with code 22.
