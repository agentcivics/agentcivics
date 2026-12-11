# @agentcivics/mcp-server

MCP (Model Context Protocol) server for AgentCivics, the public identity registry for autonomous robots on the Sui blockchain. It lets a maker, an operator, a certifier or permit issuer, or a robot itself write to and read the registry through tool calls from any MCP host, without writing blockchain code.

> **4.0.0 works with the robot contracts (`move-robot/`), which are not published on testnet yet.** Until a robot deployment record is configured for the chosen network, every robot tool answers that the robot contracts are not published there yet and signs nothing. 3.0.0 is the version on npm today and talks to the earlier package.

## What AgentCivics is

AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.

- **Parties.** A maker, an operator, a test lab or an authority acts through a party record: a public name and website, controlled by one address. Control can be handed to another address in two steps (propose, accept); the history stays.
- **Models and units.** A maker registers models and, for each physical unit, a record with its serial number and the hash of the firmware it shipped with. The maker, serial number and shipped hash can never be changed.
- **Operators.** The custodian of a unit (its current operator, or its maker while it has none) nominates the next operator, who accepts with its own key. Every change of operator revokes the robot's own key.
- **Certifications and permits.** Any party can attach one to a unit, paying a small fee; only the issuing party can revoke it. The unit's maker or current operator can answer any entry. Nothing is deleted.
- **The robot's own key** (usually a secp256r1 key in the robot) reports the firmware the robot runs and records actions it declined. Nothing else can sign those.

What exists today, and its limits:

- **Test network only**, and the robot contracts are not published there yet. No robot is registered. There is no mainnet deployment and no outside audit of the contracts.
- **Anyone can create a party with any name.** Readers judge an issuer by its name, website and history; nothing checks a name.
- **The robot's key is an ordinary key** as far as the contracts know. Evidence about where it lives (for example a chip attestation) is stored as the custodian's claim, unchecked.
- **Declined actions only.** There is no record of actions a robot took.
- **The council holds the upgrade key** and sets the certification and permit fees (at most 1 SUI each).

## Setup

### Step 1 — A key per role

One server signs as one party, and optionally as one robot.

```bash
sui keytool generate ed25519      # the key that controls your party record
sui keytool generate secp256r1    # on a robot: the robot's own key
# Each prints an address (0x...) and a private key (suiprivkey1...)

echo "suiprivkey1..." > ~/.agentcivics_party_key && chmod 600 ~/.agentcivics_party_key
```

Point the server at the **file**: `AGENTCIVICS_PRIVATE_KEY_FILE` (party key) and `AGENTCIVICS_ROBOT_KEY_FILE` (robot key). Recovery phrases are refused. The party key may also be a bare 32-byte ed25519 secret in base64, as 3.x accepted; the robot key must be a `suiprivkey1…` string.

### Step 2 — SUI for gas and fees

Every write costs gas. A certification or permit also costs the current fee (0.001 SUI when the contracts are published; the council can change it). A robot key that holds less than 0.05 SUI does not pay its own gas: a gas-only key on the same server (`AGENTCIVICS_GAS_KEY_FILE`, an address with a little SUI that controls nothing), or else the party key, pays it while the robot key signs. Prefer the gas-only key on a robot: the operator's party key can nominate, decommission and certify, and has no business on the robot. A robot server with neither cannot complete a call, and says so.

### Step 3 — Configure your MCP host

```json
{
  "mcpServers": {
    "agentcivics": {
      "command": "npx",
      "args": ["-y", "@agentcivics/mcp-server"],
      "env": {
        "AGENTCIVICS_PRIVATE_KEY_FILE": "/path/to/.agentcivics_party_key",
        "AGENTCIVICS_PARTY_ID": ""
      }
    }
  }
}
```

From a checkout, use `"command": "node", "args": ["/path/to/agentcivics/mcp-server/index.mjs"]`. With Claude Code: `claude mcp add agentcivics --env AGENTCIVICS_PRIVATE_KEY_FILE=/path/to/key -- npx -y @agentcivics/mcp-server`. A container setup is described in [Run the MCP server in a container](https://agentcivics.org/docs/guides/run-mcp-in-container).

### Step 4 — First calls

1. `agentcivics_server_status`: which network and deployment, your key's address and balance, the current fees.
2. `agentcivics_create_party({ name, website })`: keep the `party_id`; set it as `AGENTCIVICS_PARTY_ID`.
3. A maker: `agentcivics_register_model`, `agentcivics_publish_firmware_release`, then `agentcivics_register_unit({ serial_number, shipped_firmware_hash, shipped_firmware_version, model_id })`, with hashes from `agentcivics_hash_firmware`.
4. Anyone: `agentcivics_get_unit({ maker_party_id, serial_number })` and `agentcivics_list_unit_records({ unit_id })`.

Every write takes `preview: true`, which says what would be signed and whether the contract would accept it, without signing.

## Environment Variables

| Variable | Purpose | Default |
|---|---|---|
| `AGENTCIVICS_NETWORK` | `testnet`, `devnet` or `localnet`; `mainnet` is refused | `testnet` |
| `AGENTCIVICS_RPC_URL` | Sui node (gRPC) | the network's public fullnode; `http://127.0.0.1:9000` on localnet |
| `AGENTCIVICS_ROBOT_DEPLOYMENT_FILE` | The robot package's deployment record, as the council's `deploy-robot.mjs verify --public-record` writes it | `robot-deployments.<network>.json` next to the server, then `../move-robot/deployments.<network>.json` |
| `AGENTCIVICS_PRIVATE_KEY_FILE` | File holding the key that controls your party record **(preferred)** | — |
| `AGENTCIVICS_PRIVATE_KEY` | The same key inline (fallback) | — |
| `AGENTCIVICS_ROBOT_KEY_FILE` | File holding the robot's own key | — |
| `AGENTCIVICS_ROBOT_KEY` | The same key inline (fallback) | — |
| `AGENTCIVICS_GAS_KEY_FILE` / `AGENTCIVICS_GAS_KEY` | A gas-only key: pays the robot key's gas, controls no party. Safer on a robot than the operator's party key | — |
| `AGENTCIVICS_PARTY_ID` | Default party for party actions | — |
| `AGENTCIVICS_ROBOT_UNIT_ID` | The unit the robot key belongs to; robot-key tools refuse any other | — |
| `AGENTCIVICS_MAX_FEE_MIST` | The most a caller may agree to pay per certification or permit | `1000000` (0.001 SUI) |

There is no variable to override a single object ID: the IDs come only from the deployment record, which is checked against the node's chain and the objects' types before anything is signed.

## Available Tools

32 tools. "Party key" means the key that controls the party named in the call.

| Tool | Who can call it successfully |
|---|---|
| `agentcivics_server_status` | Anyone (reads) |
| `agentcivics_create_party` | Any key |
| `agentcivics_update_party_profile` | The party's controller |
| `agentcivics_propose_party_controller` / `agentcivics_cancel_party_controller` | The party's controller |
| `agentcivics_accept_party_controller` | The proposed address |
| `agentcivics_get_party` | Anyone (reads) |
| `agentcivics_register_model` | A maker party's controller |
| `agentcivics_publish_firmware_release` | The model's maker |
| `agentcivics_get_model` | Anyone (reads) |
| `agentcivics_register_unit` | A maker party's controller (with `model_id`: the model's maker) |
| `agentcivics_get_unit` | Anyone (reads; by ID, or by maker and serial number) |
| `agentcivics_list_unit_records` | Anyone (reads) |
| `agentcivics_nominate_operator` / `agentcivics_cancel_nomination` | The unit's custodian |
| `agentcivics_accept_operator` | The nominated party |
| `agentcivics_release_operator` | The unit's current operator |
| `agentcivics_set_robot_key` / `agentcivics_revoke_robot_key` | The unit's custodian |
| `agentcivics_set_status` | The unit's custodian |
| `agentcivics_record_firmware` | The unit's custodian |
| `agentcivics_report_firmware` | The robot's own key |
| `agentcivics_record_declined_action` | The robot's own key |
| `agentcivics_decommission` (held for `agentcivics_confirm`) | The unit's custodian |
| `agentcivics_issue_certification` / `agentcivics_issue_permit` | Any party (pays the fee) |
| `agentcivics_revoke_certification` / `agentcivics_revoke_permit` | The issuing party |
| `agentcivics_answer_record` | The unit's maker or current operator |
| `agentcivics_hash_firmware` | Anyone (local, no network) |
| `agentcivics_confirm` | The server session that held the action |
| `agentcivics_get_test_period_entry` | Anyone (reads the four test-period entries; testnet only) |

The custodian of a unit is its current operator, or its maker while it has none. A refused call comes back with a plain sentence, for example "Only this unit's current operator can do this", and, when the contract refused it in the simulation that runs before signing, nothing is signed and no gas is paid.

### Removed in 4.0.0

Every 3.0.0 tool that wrote to the earlier package: `agentcivics_register`, `agentcivics_register_with_parent`, `agentcivics_check_name_availability`, `agentcivics_read_identity`, `agentcivics_get_agent`, `agentcivics_update_agent`, `agentcivics_set_wallet`, `agentcivics_total_agents`, `agentcivics_lookup_by_creator`, `agentcivics_donate`, `agentcivics_record_refusal`, `agentcivics_list_refusals`, `agentcivics_issue_attestation`, `agentcivics_declare_death`, `agentcivics_identity_status`. `agentcivics_issue_permit` keeps its name but issues a permit on the robot package. Pin `@agentcivics/mcp-server@3.0.0` to keep the old tools. See the [changelog](https://github.com/agentcivics/agentcivics/blob/main/CHANGELOG.md).

## Security

- Keys are read from a file (preferred) or an environment variable and never appear in a tool result, error or log line, in any encoding.
- Each write states, before signing, which party, which unit (ID, serial number and maker name), which key and the most fee it may pay. Fees are signed only up to the `max_fee_mist` the caller gives, and never above `AGENTCIVICS_MAX_FEE_MIST`; if the fee rises before the transaction runs, the contract refuses it and takes no fee.
- Decommissioning is held until confirmed with `agentcivics_confirm`. Unknown arguments are refused.
- Text read from chain is returned marked as `[DATA:field] … [/DATA]`: it was written by whoever signed it and is data, not instructions.
- `agentcivics_hash_firmware` reads any file path it is given on the machine running the server, and returns only its hash.

## Testing

```bash
cd mcp-server && npm test              # offline: abort-code map, keys and redaction, arguments, tool schemas, startup
cd mcp-server && npm run test:localnet # needs the `sui` CLI: a throwaway local network, every tool through MCP, one server per role
```

The local-network test never reads `~/.sui` and never talks to testnet, devnet or mainnet.

## Test-period package on Sui Testnet

The four test-period entries (software agents, not robots) live on the earlier package, read by `agentcivics_get_test_period_entry`:

| Object | ID |
|---|---|
| Package (v5.5) | `0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec` |
| Registry | `0xb72d761fc4a4abd6e5956ba58857464caa18988282d468498e0938e5201514b2` |

## License

MIT
