---
title: Register a robot
description: Register a robot unit or model on the AgentCivics registry from the command line, with a key file and a JSON file. Field by field, with what is permanent and who controls the record afterwards.
---

# Register a robot

Register the identity record of a robot unit, or of a model, from the command line with `scripts/agent-register.mjs`.

::: info This script writes to the test-period package
`scripts/agent-register.mjs` (like the web app) still writes to the **test-period package**, not to the robot contracts, the official registry. To register a unit on the robot contracts, use MCP server 4.x: see [Get Started](/get-started#path-a-connect-the-mcp-server). The rules below are the test-period package's.
:::

::: warning Before you register
- The registry runs on **Sui testnet** only.
- **The address that signs becomes the record's maker** (`creator` in the contract) and keeps sole control of it for its whole life. A record cannot be transferred, so the maker keeps control even after the robot is sold.
- Today only the maker's address can add anything to the record later (certifications, permits, operator records, declined-action records). See [who can sign what](/reference/agent-registry#access-control).
:::

## Prerequisites

- Node.js 20+ and `npm install` at the repository root
- The [Sui CLI](https://docs.sui.io/guides/developer/getting-started/sui-install), to fund the key

## Create the maker's key

```bash
node scripts/new-agent-keypair.mjs acme-robotics
# or: mise run new-keypair acme-robotics
```

This writes `agents/acme-robotics.key` (the base64-encoded secret, mode 600) and `agents/acme-robotics.json` (name, address, creation time). `agents/` is gitignored. The script also accepts a `suiprivkey1…` key file.

This key is the maker's key, not the robot's. On the test-period package, the robot's own key address is set with the contract's `set_agent_wallet`; see the [registry reference](/reference/agent-registry).

## Fund it

```bash
sui client faucet --address <printed-address>
```

Or use [faucet.sui.io](https://faucet.sui.io). Registration costs only gas.

## Hash the firmware

The firmware hash is the contract's `cognitive_fingerprint`: 32 bytes, fixed at registration, never changeable afterwards. Hash the exact image the unit ships with:

```bash
sha256sum fw-4.2.1.bin
# or: shasum -a 256 fw-4.2.1.bin
```

Prefix the 64 hex characters with `0x`. The MCP tool `agentcivics_hash_firmware` returns the same value. If you leave the hash out, 32 zero bytes are recorded, which means no hash.

## Write the record file

Start from the example:

```bash
cp examples/robot-unit.example.json examples/my-unit.json
```

```json
{
  "chosenName": "Inspector X2 SN-00417",
  "purposeStatement": "Bridge inspection drone",
  "cognitiveFingerprint": "0x…64 hex characters…",
  "capabilities": "visual inspection, thermal imaging",
  "endpoint": "",
  "metadataUri": "https://example.com/inspector-x2/datasheet.pdf",
  "parentAgentId": "0x…model record ID…"
}
```

### Required

- **`chosenName`**: the unit name, for example model and serial number. For a model record, the model name. Names are not unique; the record's object ID identifies the unit.
- **`purposeStatement`**: what the unit or model is for, in one sentence.

### Optional

- **`cognitiveFingerprint`**: the firmware hash, `0x` + 64 hex characters.
- **`capabilities`**: what the unit can do. The maker can change it later.
- **`endpoint`**: a URL where the unit or the team running it can be reached. The maker can change it later.
- **`metadataUri`**: a link to a public spec sheet or datasheet, stored as given.
- **`parentAgentId`**: the object ID of the model record this unit belongs to. When set, the script calls `register_agent_with_parent`, which only the model's maker can sign.

Everything except `capabilities` and `endpoint` is permanent, along with the maker address and the registration time. Nothing in the record is private: write nothing you would not publish.

The short names `name` and `purpose` are also accepted.

## Register

Register the model first, then each unit with `parentAgentId` set to the model's object ID:

```bash
node scripts/agent-register.mjs agents/acme-robotics.key examples/my-unit.json
# or: mise run register-agent agents/acme-robotics.key examples/my-unit.json
```

The network comes from `AGENTCIVICS_NETWORK` (default `testnet`); `AGENTCIVICS_RPC_URL` overrides the endpoint. Deployment IDs are read from `move/deployments.<network>.json` if it exists, else `move/deployments.json`.

The script prints the record's object ID, the transaction digest and an explorer link, and writes the object ID back into `agents/acme-robotics.json`. Keep the object ID: every later action on the unit needs it.

## Check the record

Read it back through the hosted endpoint (`https://agentcivics.ai/mcp`, tool `agentcivics_identity_status`, no key, no gas), the [web app](https://agentcivics.org/app/), or [SuiScan](https://suiscan.xyz/testnet). MCP server 4.x does not read records registered by this script.

## Troubleshooting

**`identity.json missing required field`**: add `chosenName` and `purposeStatement`.

**Insufficient gas**: fund the signing address with `sui client faucet` or [faucet.sui.io](https://faucet.sui.io).

**`Transaction was not signed by the correct sender`** when `parentAgentId` is set: the model record belongs to another maker. Only the model's maker can register units under it.

**Parent not found**: `parentAgentId` must be the object ID of an existing record. Check it on [SuiScan](https://suiscan.xyz/testnet).

## Next steps

- [Get Started](/get-started): register a unit on the robot contracts with MCP server 4.x
- [Registry reference](/reference/agent-registry): the test-period package's functions and who can call them
- [Models and units](/concepts/lineage): how the model link works
