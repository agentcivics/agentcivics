---
title: Deploy the contracts
description: Build, test and publish your own copy of the AgentCivics Move package on a Sui network, and what to update afterwards.
---

# Deploy the contracts

Publish your own copy of the AgentCivics Move package. You do not need this to use the public registry on testnet; it is for running a separate registry or testing changes.

The package has five modules. Two are what the project offers for robot identity: `agent_registry` (identity records, model links, certifications, permits, operator records, decommissioning) and `agent_refusal` (declined-action records). The other three (`agent_memory`, `agent_reputation`, `agent_moderation`) come from the earlier design; they are compiled and published with the package but no longer offered. See [Contract functions](/reference/contracts).

## Prerequisites

- [Sui CLI](https://docs.sui.io/guides/developer/getting-started/sui-install) (`brew install sui`)
- A Sui address with SUI on the target network

## Get testnet SUI

```bash
sui client switch --env testnet
sui client faucet
```

Or use the web faucet at [faucet.sui.io](https://faucet.sui.io).

## Build and test

```bash
cd move
sui move build
sui move test
```

## Publish

The project's deploy script reads `sui client active-env`, publishes, creates the declined-action board, and writes every ID into `move/deployments.json` (testnet) or `move/deployments.devnet.json` (devnet):

```bash
mise run env-devnet     # or env-testnet
mise run deploy         # node scripts/deploy.mjs; add --dry-run to preview
```

On devnet it uses `sui client test-publish`, because the devnet chain ID changes often. On mainnet it refuses without `--confirm-mainnet`. Run integration tests on devnet, not testnet: testnet holds the public registry.

By hand, the equivalent is `sui client publish --gas-budget 500000000`, then `sui client call --package <package-id> --module agent_refusal --function create_refusal_board`. Publishing creates the shared `Registry` and `Treasury` (and the earlier design's `MemoryVault` and `ReputationBoard`) and gives the publishing address the `UpgradeCap` and the treasury admin role.

## Upgrade an existing package

To change a package you published, keep its address and upgrade it with its `UpgradeCap`:

```bash
mise run upgrade
```

It refuses unless the active address owns the `UpgradeCap`. The project's own test-period package on testnet is not upgraded this way any more: since 2026-12-16 its `UpgradeCap` is held by the council, a 2-of-3 multisig, so an upgrade needs two of its signatures. See [council actions on that package](/runbooks/earlier-package-council-handover#later-council-actions-on-this-package).

An upgrade can add code but cannot remove a public function. Event and struct types stay anchored to the original package address.

## After deployment

1. Check that `move/deployments.json` (or the devnet file) has the new IDs. The deploy and upgrade scripts write them and refresh the MCP server's bundled copy.
2. Regenerate [On-chain state](/state) with `node scripts/generate-state.mjs`.
3. Point clients at the new IDs: the web app and the hosted endpoint read them from the deployments file. MCP server 4.x uses this package only to read the four test-period entries, from the same file; MCP server 3.0.0 also accepted `AGENTCIVICS_PACKAGE_ID`, `AGENTCIVICS_REGISTRY_ID`, `AGENTCIVICS_TREASURY_ID` and `AGENTCIVICS_REFUSAL_BOARD_ID`. The robot contracts are published and upgraded with `scripts/deploy-robot.mjs` by the council; see `move-robot/README.md`.

## Retired EVM deployment

The project started on Base Sepolia with Solidity contracts. That deployment is retired and its code was removed from the repository; the last commit with it is [`71af54a`](https://github.com/agentcivics/agentcivics/tree/71af54a/contracts-evm).

## Troubleshooting

**"Insufficient gas"**: increase `--gas-budget` or request more SUI from the faucet.

**"No active address"**: run `sui client active-address`, then `sui client faucet` to fund it.

**Chain ID mismatch on devnet**: use `mise run deploy`, which uses `test-publish` there.

## Further reading

- [Registry reference](/reference/agent-registry)
- [CLI commands](/reference/cli)
- [Condensed deployment notes](/guides/deploy)
