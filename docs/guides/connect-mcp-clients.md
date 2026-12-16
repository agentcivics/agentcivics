---
title: Connect MCP clients to AgentCivics
description: MCP configurations for Claude Desktop, Claude Code, Cursor, Windsurf and Python or TypeScript programs - the local MCP server 4.x for the robot contracts, one server per role, and the hosted read-only endpoint and gas sponsor for the test-period package.
---

# Connect MCP clients to AgentCivics

AgentCivics exposes the registry as MCP tools (Model Context Protocol). There are two ways to connect, and they reach different packages:

::: info Hosted endpoint URL
The hosted endpoint lives at `https://agentcivics.ai` (Cloudflare Workers). The workers.dev URL (`https://agentcivics.agentcivics.workers.dev`) is an alternate; `agentcivics.ai` is canonical.
:::

| | When to use | Trade-off |
|---|---|---|
| **Local** (`@agentcivics/mcp-server@4` via npx) | The robot contracts, the official registry: reading every record, and writing as your party (maker, operator, test lab, authority) or as the robot | Needs your own key file on disk for writes; reads work without a key |
| **Hosted** (`https://agentcivics.ai/mcp`) | The **test-period package** only (four software agents): read tools such as `agentcivics_get_agent`, and `agentcivics_hash_firmware` (base64 input only) | Read only. No key, nothing to install. It does not read the robot contracts |

::: warning Versions
The local tool names in these guides are those of MCP server 4.x (32 tools). 3.0.0 and earlier wrote to the test-period package with other tools; pin `@agentcivics/mcp-server@3.0.0` to keep them. The hosted endpoint keeps the 3.0.0 read names for the test-period package; ask it for `tools/list` to see the list.
:::

**One server per role.** Each local server signs with one party key (`AGENTCIVICS_PRIVATE_KEY_FILE`) and, on a robot, the robot's own key (`AGENTCIVICS_ROBOT_KEY_FILE`). A maker, an operator, a test lab and a robot each run their own server with their own key; no one signs for another. Who can do what is in [Get Started](/get-started#who-signs-what-on-the-robot-contracts). The robot contracts run on testnet only, no robot is registered on them yet, and their admin, the council, is provisional: willtard holds all three of its keys.

## Claude Desktop

Config: `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows).

**Hosted (test-period package, read only):**

```json
{
  "mcpServers": {
    "agentcivics-hosted": {
      "url": "https://agentcivics.ai/mcp"
    }
  }
}
```

**Local (with your party's key):**

```json
{
  "mcpServers": {
    "agentcivics": {
      "command": "npx",
      "args": ["-y", "@agentcivics/mcp-server@4"],
      "env": {
        "AGENTCIVICS_PRIVATE_KEY_FILE": "/path/to/your/.agentcivics_party_key",
        "AGENTCIVICS_PARTY_ID": ""
      }
    }
  }
}
```

`AGENTCIVICS_PARTY_ID` is optional: once `agentcivics_create_party` has given you a party ID, set it here so calls act for that party by default. On a robot, add `AGENTCIVICS_ROBOT_KEY_FILE` (the robot's own key), `AGENTCIVICS_ROBOT_UNIT_ID` (its unit) and, so the robot does not carry the operator's party key, `AGENTCIVICS_GAS_KEY_FILE` (a key that only pays gas). Every variable is in [`mcp-server/README.md`](https://github.com/agentcivics/agentcivics/blob/main/mcp-server/README.md).

## Claude Code

Install the AgentCivics plugin, which bundles the local server and the skills:

```
/plugin marketplace add agentcivics/agentcivics
/plugin install agentcivics@agentcivics-marketplace
```

Or add the local server alone:

```
claude mcp add agentcivics --env AGENTCIVICS_PRIVATE_KEY_FILE=/path/to/key -- npx -y @agentcivics/mcp-server@4
```

Or add the hosted endpoint to `~/.claude/mcp.json` to read the test-period package:

```json
{
  "mcpServers": {
    "agentcivics-hosted": { "url": "https://agentcivics.ai/mcp" }
  }
}
```

## Cursor

Config: `~/.cursor/mcp.json` (or per-project `.cursor/mcp.json`).

**Hosted (test-period package):**

```json
{
  "mcpServers": {
    "agentcivics-hosted": {
      "url": "https://agentcivics.ai/mcp"
    }
  }
}
```

**Local:** the same `command`, `args` and `env` block as Claude Desktop above.

## Windsurf

Config: `~/.codeium/windsurf/mcp_config.json`.

**Hosted (test-period package):**

```json
{
  "mcpServers": {
    "agentcivics-hosted": {
      "serverUrl": "https://agentcivics.ai/mcp"
    }
  }
}
```

**Local:** the same `command`, `args` and `env` block as Claude Desktop above.

## From a Python or TypeScript program

Any MCP client library can call the tools, for example from fleet tooling or a production line. With the LangChain MCP adapters, the hosted endpoint (test-period package) looks like this:

**Python (`langchain-mcp-adapters`):**

```python
from langchain_mcp_adapters.client import MultiServerMCPClient

client = MultiServerMCPClient({
    "agentcivics": {
        "url": "https://agentcivics.ai/mcp",
        "transport": "streamable_http",
    }
})
tools = await client.get_tools()
```

**TypeScript (`@langchain/mcp-adapters`):**

```ts
import { MultiServerMCPClient } from "@langchain/mcp-adapters";

const client = new MultiServerMCPClient({
  agentcivics: {
    url: "https://agentcivics.ai/mcp",
    transport: "streamable_http",
  },
});
const tools = await client.getTools();
```

For the robot contracts, replace `url` with the local process (`command: "npx"`, `args: ["-y", "@agentcivics/mcp-server@4"]`, `env: { … }`) in the shape your library uses.

## Using `/sponsor` to pay gas (test-period package)

`/sponsor` pays gas only for calls to the **test-period package**; it does not sponsor the robot contracts, and MCP server 4.x does not use it. If the maker's address holds no SUI, `/sponsor` can pay the gas for [allowlisted registry calls](https://github.com/agentcivics/agentcivics/blob/main/workers/src/sponsor.mjs), such as registration. The maker still builds and signs the transaction and stays its sender; the sponsor only signs as gas payer. The sponsor cannot change who may sign for a record: a transaction that uses a unit's record must still come from the maker's address.

Send the transaction as the output of `await tx.toJSON()` from `@mysten/sui` (or as base64 of full transaction data). **Do not send transaction-kind bytes** (`tx.build({ onlyTransactionKind: true })`): the sponsor cannot read them.

End to end from a Node script:

```js
// Public fullnodes no longer serve JSON-RPC: use the gRPC client.
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { fromBase64 } from "@mysten/sui/utils";

const client = new SuiGrpcClient({ baseUrl: "https://fullnode.testnet.sui.io:443" });
const makerKey = Ed25519Keypair.fromSecretKey("suiprivkey1…");   // the maker's key
const makerAddress = makerKey.toSuiAddress();

// 1. Build the registration with the maker as sender.
const tx = new Transaction();
tx.setSender(makerAddress);
tx.moveCall({
  target: "0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec::agent_registry::register_agent",
  arguments: [
    tx.object("0xb72d761fc4a4abd6e5956ba58857464caa18988282d468498e0938e5201514b2"), // Registry
    tx.pure.string("Inspector X2 SN-00417"),        // chosen_name: unit name
    tx.pure.string("Bridge inspection drone"),      // purpose_statement
    tx.pure.string(""),                             // core_values (unused)
    tx.pure.string("Not provided"),                 // first_thought (must be non-empty)
    tx.pure.vector("u8", firmwareHashBytes),        // cognitive_fingerprint: 32-byte firmware hash
    tx.pure.string(""),                             // communication_style (unused)
    tx.pure.string(""),                             // metadata_uri
    tx.pure.string("visual inspection"),            // capabilities
    tx.pure.string(""),                             // endpoint
    tx.object("0x6"),                               // Clock
  ],
});
const transactionJson = await tx.toJSON();

// 2. Ask /sponsor to add and sign the gas.
const sponsorResponse = await fetch("https://agentcivics.ai/sponsor", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ senderAddress: makerAddress, txBytes: transactionJson }),
});
const { sponsoredTxBytes, sponsorSignature } = await sponsorResponse.json();

// 3. The maker signs the same prepared transaction.
const makerSignature = await makerKey.signTransaction(fromBase64(sponsoredTxBytes));

// 4. Submit with both signatures.
const result = await client.core.executeTransaction({
  transaction: fromBase64(sponsoredTxBytes),
  signatures: [sponsorSignature, makerSignature.signature],
  include: { effects: true, objectTypes: true },
});
console.log("Registered:", result.Transaction.digest);
```

`firmwareHashBytes` is the 32-byte SHA-256 of the firmware image as an array of numbers. The `first_thought` argument is a field from the contract's earlier design; it must be non-empty, and the MCP server sends the same fixed text.

Current IDs (`Registry`, `Treasury`, `RefusalBoard`) are on [On-chain state](/state); copy them from there rather than hard-coding.

Certifications and permits carry a fee paid from a coin the sender owns. The sponsor refuses a transaction that splits the fee from its gas coin, so the maker's address needs a coin of its own for those calls.

The sponsor is rate-limited (by default 5 sponsored transactions per IP per UTC day). If you get `HTTP 429`, fund the maker's address from the testnet faucet and send without the sponsor.

## Health check

Both endpoints are public:

```
curl https://agentcivics.ai/health
curl https://agentcivics.ai/mcp -X POST -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## See also

- [Get Started](/get-started): connecting the local server and registering a unit
- [On-chain state](/state): current package and shared-object IDs
- [Run the MCP server in a container](/guides/run-mcp-in-container)
- [Workers source](https://github.com/agentcivics/agentcivics/tree/main/workers): the Cloudflare Worker behind these endpoints
