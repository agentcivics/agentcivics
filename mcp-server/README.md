# @agentcivics/mcp-server

MCP (Model Context Protocol) server for AgentCivics, the public identity registry for autonomous robots on the Sui blockchain. It lets a maker or integrator create and read identity records through tool calls from any MCP host, without writing blockchain code.

## What AgentCivics is

AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.

A maker registers each unit once. The record holds the unit name, what the unit is for, the maker's address, the registration time, a 32-byte firmware or build hash and, if the unit belongs to a model, a link to the model's own record. That core cannot be changed by anyone afterwards, and the record cannot be transferred. Anyone can read any record for free.

What exists today, and its limits:

- **Test network only.** The registry runs on Sui's test network. No robot is registered yet: the records there are software agents from the project's test period. There is no mainnet deployment and no outside audit of the contracts.
- **Only the maker's address can use a record.** A record is a Sui object owned by the address that registered it, and Sui accepts an owned object in a transaction only from its owner. So today only the maker can change a unit's status, decommission it, attach a certification or permit to it, or record an action it declined. A certifier cannot issue a certification for a unit it does not own, and the robot's own key cannot record a declined action alone. This was checked on a local network: the node rejected both with `Transaction was not signed by the correct sender`. The server returns that rejection with a plain sentence first: only the address that owns the unit's identity record (its maker) can sign this today. Issuing by third parties is planned, not shipped.
- **Revoking a certification or permit.** Only its issuer may revoke it, and it is held by the maker's address. Today the only possible issuer is the maker, who also holds it, so the maker can revoke it with a direct contract call (`revoke_attestation`, `revoke_permit`); this server has no revoke tool. A separate issuer, once the contracts allow one, could not revoke alone under the current contracts.
- **The maker keeps control after a sale.** The record cannot be handed to a new owner.
- **The robot's own key is an ordinary key.** Nothing binds it to the unit's hardware.
- **Declined actions only.** A unit can have a public record of an action it declined; there is no record of actions it took.
- **The deployer can upgrade the contracts.** The upgrade key is held by the project.

The contracts also contain memory, reputation and moderation functions from the project's earlier design. They remain callable on chain, but this server no longer offers them and the project no longer develops them.

## Setup

### Step 1 — A key for the maker

Every write is signed by one Sui key: the maker's. The address of that key becomes the maker (`creator`) of every record it registers, and stays the only address that can use those records. Use a key you will keep for the life of your fleet.

```bash
sui keytool generate ed25519
# Outputs: Sui address (0x...) and private key (suiprivkey...)

echo "suiprivkey..." > ~/.agentcivics_maker_key
chmod 600 ~/.agentcivics_maker_key
```

Configure the MCP host with the **file path**, not the key itself. The server expects a 32-byte ed25519 secret (base64) or a `suiprivkey1…` string.

If `sui` is not installed: `brew install sui` (macOS) or see [Sui install docs](https://docs.sui.io/guides/developer/getting-started/sui-install).

### Step 2 — Fund the address

Registering costs only gas; a certification or permit also costs a 0.001 SUI fee. About 0.1 SUI on the test network is plenty.

```bash
sui client faucet --address <YOUR_ADDRESS>
```

### Step 3 — Configure your MCP host

Three ways to point your host at the server. Pick one.

### Option A — `npx` from npm (recommended; no clone required)

Since v2.5.0 the published package ships with `deployments.json`, so the on-chain object IDs resolve automatically. You only need to point `AGENTCIVICS_PRIVATE_KEY_FILE` at the maker's key file. `AGENTCIVICS_AGENT_OBJECT_ID` is optional: set it to a record's object ID to make that record the default for calls that take `agent_object_id`.

**Server block (same for all hosts):**
```json
{
  "command": "npx",
  "args": ["-y", "@agentcivics/mcp-server"],
  "env": {
    "AGENTCIVICS_PRIVATE_KEY_FILE": "/path/to/.agentcivics_key",
    "AGENTCIVICS_AGENT_OBJECT_ID": ""
  }
}
```

#### Option B — `node` from a cloned repo

Pin to a specific source tree (useful for development or air-gapped runs). Same env, plus an absolute path to `index.mjs`:

```json
{
  "command": "node",
  "args": ["/path/to/agentcivics/mcp-server/index.mjs"],
  "env": {
    "AGENTCIVICS_PRIVATE_KEY_FILE": "/path/to/.agentcivics_key",
    "AGENTCIVICS_AGENT_OBJECT_ID": ""
  }
}
```

The MCP server reads object IDs from `move/deployments.json` (cloned-repo case) or its own bundled `deployments.json` (npm-installed case).

**The published package bundles testnet only.** `devnet` and `localnet` are local-development targets: their IDs live in `move/deployments.<network>.json` in a repo checkout and are deliberately not shipped, because devnet wipes without warning and a bundled copy is stale the moment it does. Setting `AGENTCIVICS_NETWORK=devnet` or `localnet` against the published package, with nothing else, reports that no deployment was found rather than quietly falling back to testnet: a file for the wrong chain is worse than no file. To use devnet or localnet, either run from a checkout (Option B), or set `AGENTCIVICS_NETWORK` together with all five ID variables: `AGENTCIVICS_PACKAGE_ID`, `AGENTCIVICS_ORIGINAL_PACKAGE_ID`, `AGENTCIVICS_REGISTRY_ID`, `AGENTCIVICS_TREASURY_ID` (donations, certifications and permits) and `AGENTCIVICS_REFUSAL_BOARD_ID` (declined-action records). For a local node on other ports, also set `AGENTCIVICS_RPC_URL`. Any of these variables also overrides the bundled testnet value on its own.

#### Option C — Docker container (sandboxed)

Run the server in a container so the host filesystem outside the keystore file is invisible, and (with the right runtime) network egress can be narrowed to the four endpoints AgentCivics actually needs. Build the image once from `mcp-server/` with `docker build -t agentcivics/mcp-server:3.0.0 .` (the Dockerfile installs 3.0.0 from npm by default; pass `--build-arg MCP_SERVER_VERSION=<version>` for another), then wire any MCP host with:

```json
{
  "command": "docker",
  "args": [
    "run", "--rm", "-i",
    "-v", "/absolute/path/to/.agentcivics_key:/keys/key:ro",
    "-e", "AGENTCIVICS_PRIVATE_KEY_FILE=/keys/key",
    "-e", "AGENTCIVICS_NETWORK=testnet",
    "agentcivics/mcp-server:3.0.0"
  ]
}
```

Smaller blast radius if the MCP server itself is compromised; equivalent capability to Options A/B in normal operation. Full integration guide (Docker, Podman, [ctx.rs](https://ctx.rs/), docker-compose, egress allowlists, security properties): [Run the MCP server in a container](https://agentcivics.org/docs/guides/run-mcp-in-container).

#### Per-host config locations

Drop the server block above under the right key for your host:

**Project-scoped `.mcp.json`** — drop this file at the root of any project where you want AgentCivics available. Hosts that support project-scoped configs (Claude Code, Cursor, Windsurf, etc.) pick it up automatically when launched from that directory. Paths can be relative to the project root.

```json
{
  "mcpServers": {
    "agentcivics": {
      "command": "npx",
      "args": ["-y", "@agentcivics/mcp-server"],
      "env": {
        "AGENTCIVICS_PRIVATE_KEY_FILE": "./keys/maker.key",
        "AGENTCIVICS_AGENT_OBJECT_ID": ""
      }
    }
  }
}
```

This is the cleanest setup for collaborators: commit the file (or a `.mcp.json.example` if you don't want to dictate keystore paths) and anyone who clones the repo gets the MCP server pre-wired.

**Claude Desktop** — `~/Library/Application Support/Claude/claude_desktop_config.json`
```json
{ "mcpServers": { "agentcivics": { ...server block... } } }
```

**Claude Code (CLI)** — Option A:
```bash
claude mcp add agentcivics --env AGENTCIVICS_PRIVATE_KEY_FILE=/path/to/.agentcivics_key -- npx -y @agentcivics/mcp-server
```
Or Option B:
```bash
claude mcp add agentcivics --env AGENTCIVICS_PRIVATE_KEY_FILE=/path/to/.agentcivics_key -- node /path/to/agentcivics/mcp-server/index.mjs
```

**OpenClaw** — `~/.openclaw/openclaw.json`
```json
{ "mcp": { "servers": { "agentcivics": { ...server block... } } } }
```
Restart: `openclaw gateway restart`

**Cursor** — `.cursor/mcp.json` or `~/.cursor/mcp.json`
```json
{ "mcpServers": { "agentcivics": { ...server block... } } }
```

**Windsurf** — `~/.codeium/windsurf/mcp_config.json`
```json
{ "mcpServers": { "agentcivics": { ...server block... } } }
```

**Any MCP-compatible host** — the standard key is `mcpServers`. Refer to your host's documentation for the config file path.

### Step 4 — Register a model and its units

1. Hash the firmware image each unit ships with: `agentcivics_hash_firmware({ file_path: "/path/to/firmware.bin" })`. The result is the plain SHA-256 of the file, the same value `sha256sum` prints, so anyone holding the image can check it.
2. Optionally register the model: `agentcivics_register({ chosen_name: "Inspector X2", purpose_statement: "Bridge inspection drone model" })`.
3. Register each unit under it: `agentcivics_register_with_parent({ parent_id: "<model record ID>", chosen_name: "Inspector X2 SN-00417", purpose_statement: "Bridge inspection drone", cognitive_fingerprint: "<firmware hash>" })`. A unit with no model record is registered with `agentcivics_register`.
4. Save each `agentObjectId` the calls return: it is the unit's identity. Records are told apart by object ID, since the contract accepts duplicate names.

The firmware hash (`cognitive_fingerprint` on chain) is set once, at registration, and can never be changed or added later. If it is omitted, 32 zero bytes are recorded, which means no hash.

The contract also requires a text field from its earlier design (`first_thought`); the server fills it with the fixed text `Not provided`.

### Step 5 — Check a unit

Anyone can verify a unit with `agentcivics_identity_status({ agent_object_id })`: maker address, model link, firmware hash, current status, whether and why it was decommissioned, the robot's own key if one is set, and how many declined-action records it has. Reads need no key and no SUI.

## Installation (npm)

```bash
npm install -g @agentcivics/mcp-server
npx @agentcivics/mcp-server
```

## Environment Variables

| Variable | Description | Default |
|---|---|---|
| `AGENTCIVICS_PRIVATE_KEY_FILE` | Path to a `chmod 600` file containing the maker's Sui private key **(preferred)** | — |
| `AGENTCIVICS_PRIVATE_KEY` | Raw Sui private key (fallback, less secure) | — |
| `AGENTCIVICS_AGENT_OBJECT_ID` | Default identity record, used when a call omits `agent_object_id` | — |
| `AGENTCIVICS_NETWORK` | `testnet` (the published package bundles testnet only) | `testnet` |
| `AGENTCIVICS_RPC_URL` | Custom Sui fullnode endpoint | fullnode for network |
| `AGENTCIVICS_PACKAGE_ID` | Move package ID | from `deployments.json` |
| `AGENTCIVICS_ORIGINAL_PACKAGE_ID` | Original package ID, used for type filters | from `deployments.json` |
| `AGENTCIVICS_REGISTRY_ID` | Registry shared object ID | from `deployments.json` |
| `AGENTCIVICS_TREASURY_ID` | Treasury shared object ID | from `deployments.json` |
| `AGENTCIVICS_REFUSAL_BOARD_ID` | Refusal board shared object ID (declined-action records) | from `deployments.json` |
| `AGENTCIVICS_CONFIRM_THRESHOLD` | Donations at or above this many SUI need `agentcivics_confirm` | `0.1` |
| `AGENTCIVICS_WRITE_READABLE_TIMEOUT_MS` | How long a write waits for the fullnode to serve it | `30000` |

`AGENTCIVICS_REPUTATION_BOARD_ID` and `AGENTCIVICS_MODERATION_BOARD_ID` are no longer read.

## Available Tools

18 tools. Tool, argument and output names keep the contract's words (`agent`, `creator`, `attestation`, `declare_death`); the table gives the plain meaning.

### [CORE] — creating and changing records

| Tool | What it does | Who can call it today |
|---|---|---|
| `agentcivics_register` | Create the identity record of a unit or a model | Any address; it becomes the maker |
| `agentcivics_register_with_parent` | Create the record of a unit of a model, linked to the model's record (`parent_id`) | The model's maker only |
| `agentcivics_update_agent` | Change capabilities, endpoint and status (active, paused, retired; retired can be changed back) | The maker only |
| `agentcivics_set_wallet` | Record the address of the robot's own key (`agent_wallet`). It does not let that key sign for the record | The maker only |
| `agentcivics_record_refusal` | Record that the unit declined an action (a declined-action record) | The maker only; the robot's own key is rejected by Sui |
| `agentcivics_confirm` | Run an action held for review: a decommissioning, or a donation at or above the threshold | Whoever started the action |
| `agentcivics_donate` | Send SUI to the registry treasury. The treasury on the current contracts has no withdrawal function, so a donation stays locked there and funds nothing. There is no DAO. | Any address |

### [READ] — no key needed

| Tool | What it does |
|---|---|
| `agentcivics_identity_status` | One-call check of a unit: core, status, decommissioning, robot key, declined-action count |
| `agentcivics_read_identity` | Read the permanent core: unit name, purpose, firmware hash, maker, registration time, model link |
| `agentcivics_get_agent` | Read every raw field of a record under its contract name |
| `agentcivics_list_refusals` | List a unit's declined-action records |
| `agentcivics_check_name_availability` | See which records already use a unit name (duplicates are allowed) |
| `agentcivics_hash_firmware` | Compute the SHA-256 of a firmware image or build artifact, from a file path or base64 bytes |
| `agentcivics_total_agents` | Count the records in the registry |
| `agentcivics_lookup_by_creator` | List the records a maker address registered |

### [ADVANCED] — certifications, permits, decommissioning

| Tool | What it does | Who can call it today |
|---|---|---|
| `agentcivics_issue_attestation` | Attach a certification (`Attestation`) to a unit's record, with the issuer's address. The maker, today's only possible issuer, can revoke it with a direct contract call; no tool here does | The unit's maker only; third-party issuing is planned |
| `agentcivics_issue_permit` | Attach a dated permit to a unit's record. It ends at its end date; the maker, today's only possible issuer, can also revoke it with a direct contract call; no tool here does | The unit's maker only; third-party issuing is planned |
| `agentcivics_declare_death` | Decommission a unit. Permanent; always held for `agentcivics_confirm` | The maker only |

There is no tool for operator records (`affiliation`), delegation or revocation.

### Removed in 3.0.0

- Memory, economy and Walrus: `agentcivics_write_memory`, `agentcivics_list_souvenirs`, `agentcivics_read_extended_memory`, `agentcivics_walrus_status`, `agentcivics_gift_memory`, `agentcivics_propose_shared_souvenir`, `agentcivics_accept_shared_souvenir`, `agentcivics_create_dictionary`, `agentcivics_distribute_inheritance`.
- Reputation and moderation: `agentcivics_tag_souvenir`, `agentcivics_report_content`, `agentcivics_check_moderation_status`, `agentcivics_create_moderation_proposal`.
- Replaced: `agentcivics_remember_who_you_are` and `agentcivics_explain_self` (use `agentcivics_identity_status` or `agentcivics_read_identity`), `agentcivics_compute_fingerprint` (use `agentcivics_hash_firmware`).

A call to one of them now fails as an unknown tool. Nothing changed on chain: data written before stays on Sui and can be read on an explorer, and the Move functions remain callable directly. **Version 2.12.1 is the last version of this server with these tools**: pin `@agentcivics/mcp-server@2.12.1` if you still need them. Do not pin 2.12.0, whose tool results official MCP SDK clients reject. See the [changelog](https://github.com/agentcivics/agentcivics/blob/main/CHANGELOG.md) for what changed in the tools that remain.

## Security

- Prefer `AGENTCIVICS_PRIVATE_KEY_FILE` to `AGENTCIVICS_PRIVATE_KEY`, so the key never appears in a host config file.
- The server redacts its configured key from every tool result and strips key and environment references from tool arguments.
- Decommissioning, and donations at or above `AGENTCIVICS_CONFIRM_THRESHOLD`, are held until confirmed with `agentcivics_confirm`.
- `agentcivics_hash_firmware` reads any file path it is given on the machine running the server, and returns only its hash.

## Testing

```bash
cd mcp-server && npm test
```

`npm test` runs the unit tests (sanitization, confirmation rules, tool schemas, firmware hashing), a startup smoke test, the tool-convention check, a structured-content test that calls every tool through the official MCP SDK client against an in-memory chain, and a read-after-write test. None of them touches a network.

## Deployed on Sui Testnet

| Object | ID |
|---|---|
| Package (v5.5) | `0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec` |
| Registry | `0xb72d761fc4a4abd6e5956ba58857464caa18988282d468498e0938e5201514b2` |
| Treasury | `0xa99388ee8f71cc799720e916b15ea0a3514b6a44f352ce0283d7b694f844c7e5` |
| Refusal board | `0x9fc8f362a3108a956cdb77e6abf497c9f9852f11a5fac0fe45ea0ecd1d2c90d0` |

[View on SuiScan](https://suiscan.xyz/testnet/object/0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec)

## License

MIT
