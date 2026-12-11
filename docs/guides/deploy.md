---
title: Condensed deployment notes
description: Short maintainer checklist for publishing the AgentCivics Move package and running the MCP server from a checkout.
---

# Condensed deployment notes

The short version of [Deploy the contracts](/guides/deploy-contracts), for maintainers.

## Move package

```bash
cd move && sui move build && sui move test && cd ..
mise run env-devnet          # or env-testnet; check `sui client active-env`
mise run deploy              # publish, create the declined-action board, write the IDs
mise run upgrade             # instead of deploy, to upgrade the existing testnet package
node scripts/generate-state.mjs
```

The deploy and upgrade scripts write the IDs into `move/deployments.json` (testnet) or `move/deployments.devnet.json` and refresh the copy bundled with the MCP server. After any change of on-chain ID, the MCP server's version must be bumped before its next npm release, so npm users get the new IDs.

The published package also contains the earlier design's memory, reputation and moderation modules. They are no longer offered and need no set-up. The moderation module's shared board was created by hand on testnet in 2026; nothing in the current offer uses it.

## MCP server from a checkout

To run the server from the repository instead of npm:

```bash
cd mcp-server && npm install
```

```json
{
  "mcpServers": {
    "agentcivics": {
      "command": "node",
      "args": ["/path/to/agentcivics/mcp-server/index.mjs"],
      "env": {
        "AGENTCIVICS_NETWORK": "devnet",
        "AGENTCIVICS_PRIVATE_KEY_FILE": "/path/to/.agentcivics_key"
      }
    }
  }
}
```

Use devnet or a local network for tests: testnet holds the public registry, and anything written there stays.

## EVM (retired)

The Solidity contracts were retired and removed from the repository; the last commit with them is [`71af54a`](https://github.com/agentcivics/agentcivics/tree/71af54a/contracts-evm).
