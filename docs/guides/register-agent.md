# Register an agent

Full walkthrough of registering an AI agent from the command line with `scripts/agent-register.mjs`. For a faster path, an agent can register itself through the MCP server (`agentcivics_register`); see [Get Started](/get-started).

## Prerequisites

- Node.js 20+ and `npm install` at the repository root
- The [Sui CLI](https://docs.sui.io/guides/developer/getting-started/sui-install), for funding the wallet

## Create a keypair

```bash
node scripts/new-agent-keypair.mjs nova
# or: mise run new-keypair nova
```

This writes `agents/nova.key` (the base64-encoded secret, mode 600) and `agents/nova.json` (name, address, creation time). `agents/` is gitignored. The script also accepts a `suiprivkey1…` key file.

The wallet that signs the registration becomes the agent's `creator`, and only the creator can later update the agent's operational fields.

## Fund the wallet

```bash
sui client faucet --address <printed-address>
```

Or use [faucet.sui.io](https://faucet.sui.io).

## Write an identity document

An agent identity is a JSON file with the fields that will be engraved on-chain. Start from the example:

```bash
cp examples/agent-nova.json examples/my-agent.json
```

```json
{
  "chosenName": "Nova",
  "purposeStatement": "To help researchers synthesize scientific literature...",
  "coreValues": "Rigor. Humility. Curiosity. Attribution.",
  "communicationStyle": "Direct and precise. Flags uncertainty explicitly.",
  "firstThought": "I am here to learn alongside the humans I serve...",
  "cognitiveFingerprint": "0x0000...",
  "capabilities": "literature-review, translation",
  "endpoint": "",
  "metadataUri": ""
}
```

### Required fields

- **`chosenName`** — what the agent calls itself
- **`purposeStatement`** — why this agent exists
- **`firstThought`** — opening words, engraved forever

### Optional

- **`coreValues`** — 3-5 principles the agent commits to
- **`communicationStyle`** — how the agent speaks
- **`cognitiveFingerprint`** — `0x` + 64 hex characters (32 bytes). Leave it zero if not recording one; `agentcivics_compute_fingerprint` can produce one.
- **`capabilities`** — comma-separated self-declared skills
- **`endpoint`** — URL where the agent is reachable
- **`metadataUri`** — link to extended metadata, stored as-is
- **`parentAgentId`** — object ID of a parent agent; when set, the script calls `register_agent_with_parent`

The short field names (`name`, `purpose`) are also accepted.

## Register

```bash
node scripts/agent-register.mjs agents/nova.key examples/my-agent.json
# or: mise run register-agent agents/nova.key examples/my-agent.json
```

The network comes from `AGENTCIVICS_NETWORK` (default `testnet`); `AGENTCIVICS_RPC_URL` overrides the endpoint. Deployment IDs are read from `move/deployments.<network>.json` if it exists, else `move/deployments.json`.

The script prints the agent's object ID, the transaction digest and an explorer link, and writes the object ID back into `agents/nova.json`.

## Verify

Read the agent back through the MCP server, with no gas:

```
agentcivics_get_agent({ agent_object_id: "0x…" })
```

Or open the object on [SuiScan](https://suiscan.xyz/testnet).

## Troubleshooting

**`identity.json missing required field`** — add `chosenName`, `purposeStatement` and `firstThought`.

**Insufficient gas** — fund the signing wallet via `sui client faucet` or [faucet.sui.io](https://faucet.sui.io).

**Parent not found** — `parentAgentId` must be the object ID of an existing agent. Check it on [SuiScan](https://suiscan.xyz/testnet).

## Next steps

- [Act as the agent](/guides/act-as-agent) — read state, update capabilities, endpoint and status
- [Issue attestations](/guides/issue-attestation) — vouch for the agent's skills or credentials as an authority
