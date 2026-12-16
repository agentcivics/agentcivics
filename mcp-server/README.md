# @agentcivics/mcp-server

MCP (Model Context Protocol) server for AgentCivics, the public identity registry for autonomous robots on the Sui blockchain. It lets a maker, an operator, a certifier or permit issuer, or a robot itself write to and read the registry through tool calls from any MCP host, without writing blockchain code.

> **4.x works with the robot contracts (`move-robot/`), published on testnet by the council on 2026-12-13.** The council's deployment record is bundled with the package and is the official registry; no robot is registered on it yet. 3.0.0 and earlier talk to the earlier package, which holds the four test-period entries: pin `@agentcivics/mcp-server@3.0.0` to keep its tools. On a network other than testnet, every robot tool answers that the robot contracts are not published there and signs nothing, unless a deployment record is configured.

## What AgentCivics is

AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.

- **Parties.** A maker, an operator, a test lab or an authority acts through a party record: a public name and website, controlled by one address. Control can be handed to another address in two steps (propose, accept); the history stays.
- **Models and units.** A maker registers models and, for each physical unit, a record with its serial number and the hash of the firmware it shipped with. The maker, serial number and shipped hash can never be changed.
- **Operators.** The custodian of a unit (its current operator, or its maker while it has none) nominates the next operator, who accepts with its own key. Every change of operator revokes the robot's own key.
- **Certifications and permits.** Any party can attach one to a unit, paying a small fee; only the issuing party can revoke it. The unit's maker or current operator can answer any entry. Nothing is deleted.
- **The robot's own key** (usually a secp256r1 key in the robot) reports the firmware the robot runs and records actions it declined. Nothing else can sign a firmware report or a declined-action record as the robot; the custodian can also record firmware, and that entry is marked as not signed by the robot.

What exists today, and its limits:

- **Test network only.** The official registry is empty: no robot is registered yet. There is no mainnet deployment and no outside audit of the contracts.
- **Anyone can create a party with any name.** Readers judge an issuer by its name, website and history; nothing checks a name.
- **The robot's key is an ordinary key** as far as the contracts know. Evidence about where it lives (for example a chip attestation) is stored as the custodian's claim, unchecked.
- **Declined actions only.** There is no record of actions a robot took.
- **The council holds the upgrade key** and sets the certification and permit fees (at most 1 SUI each), which are paid to its address. It is a 2-of-3 multisig and is provisional: all three keys are held today by one person, willtard.
- **After a council upgrade or admin hand-over, this version stops.** On its first robot call the server checks the chain against its bundled record; once the package was upgraded or the admin changed, every robot read and write is refused (it fails safe rather than call code it was not tested with). Only `agentcivics_server_status`, `agentcivics_hash_firmware` and `agentcivics_get_test_period_entry` still answer. A server process started before the change keeps its earlier check until it restarts. A new server version with the new record is then needed. The refusal is tested on a local network with a record that disagrees with the chain, not against a real upgrade.
- **Robot keys held in hardware are untested.** A key sealed in a secure chip that only signs cannot be used by this server, which needs the key bytes.
- **The hosted endpoint does not cover the robot contracts.** `agentcivics.ai/mcp` reads the test-period package only; reading and writing the robot contracts needs this server.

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

Every write costs gas. A certification or permit also costs the current fee (0.001 SUI when the contracts are published; the council can change it). A robot key that holds less than 0.05 SUI does not pay its own gas: a gas-only key on the same server (`AGENTCIVICS_GAS_KEY_FILE`, an address with a little SUI that controls nothing), or else the party key, pays it while the robot key signs; when a server holds all three keys, the gas-only key pays. Prefer the gas-only key on a robot: the operator's party key can nominate, decommission and certify, and has no business on the robot. A robot server with neither cannot complete a call, and says so. A gas key that is the robot's own key is not a second payer: the robot pays its own gas, with one signature, once it holds 0.05 SUI or more; below that, its calls are refused unless the party key can pay. `agentcivics_server_status` says so.

SUI can sit in coin objects or in the address balance (the testnet faucet pays into the address balance), and the server pays from both. A write from a key that holds SUI coins can use those coins up, and what is left goes to the key's address balance, not back into a coin. Nothing is lost, but a wallet that lists only coin objects shows the key as empty; `agentcivics_server_status` reports the full balance.

### Step 3 — Configure your MCP host

```json
{
  "mcpServers": {
    "agentcivics": {
      "command": "npx",
      "args": ["-y", "@agentcivics/mcp-server@4"],
      "env": {
        "AGENTCIVICS_PRIVATE_KEY_FILE": "/path/to/.agentcivics_party_key",
        "AGENTCIVICS_PARTY_ID": ""
      }
    }
  }
}
```

From a checkout, use `"command": "node", "args": ["/path/to/agentcivics/mcp-server/index.mjs"]`. With Claude Code: `claude mcp add agentcivics --env AGENTCIVICS_PRIVATE_KEY_FILE=/path/to/key -- npx -y @agentcivics/mcp-server@4`. A container setup is described in [Run the MCP server in a container](https://agentcivics.org/docs/guides/run-mcp-in-container).

### Step 4 — First calls

1. `agentcivics_server_status`: which network and deployment, whether it is the official registry, its admin address (who controls the registry the server is pointed at), your key's address and balance, the current fees.
2. `agentcivics_create_party({ name, website })`: keep the `party_id`; set it as `AGENTCIVICS_PARTY_ID`.
3. A maker: `agentcivics_register_model`, `agentcivics_publish_firmware_release`, then `agentcivics_register_unit({ serial_number, shipped_firmware_hash, shipped_firmware_version, model_id })`, with hashes from `agentcivics_hash_firmware`.
4. Anyone: `agentcivics_get_unit({ maker_party_id, serial_number })` and `agentcivics_list_unit_records({ unit_id })`.

Every write takes `preview: true`, which returns the plan of what would be signed and whether the contract would accept it, without signing. Without it, a write signs and sends at once and returns the plan of what it signed; only the held tools (decommissioning a unit, handing over control of a party, revoking a certification or a permit, and an operator stepping down) show their plan before anything is signed, until `agentcivics_confirm`.

Dates (`valid_from`, `valid_until`) are whole Unix milliseconds written as digits, or a full ISO 8601 date-time with a time zone such as `2027-01-01T00:00:00Z`, between 2000 and 9999. Anything else, such as a bare year or a negative number, is refused with a sentence.

## Environment Variables

| Variable | Purpose | Default |
|---|---|---|
| `AGENTCIVICS_NETWORK` | `testnet`, `devnet` or `localnet`; `mainnet` is refused | `testnet` |
| `AGENTCIVICS_RPC_URL` | Sui node (gRPC) | the network's public fullnode; `http://127.0.0.1:9000` on localnet |
| `AGENTCIVICS_ROBOT_DEPLOYMENT_FILE` | Another deployment record for the robot package, in the format the council's `deploy-robot.mjs verify --public-record` writes. Accepted only if its original package and admin are the official record's, or with the next variable | the official record: `robot-deployments.<network>.json` next to the server, then `../move-robot/deployments.<network>.json` |
| `AGENTCIVICS_ACCEPT_UNOFFICIAL_REGISTRY` | The original package ID of a record that is not the official one, to use it anyway (a test deployment, for example). Only that package is accepted | — |
| `AGENTCIVICS_PRIVATE_KEY_FILE` | File holding the key that controls your party record **(preferred)** | — |
| `AGENTCIVICS_PRIVATE_KEY` | The same key inline (fallback) | — |
| `AGENTCIVICS_ROBOT_KEY_FILE` | File holding the robot's own key | — |
| `AGENTCIVICS_ROBOT_KEY` | The same key inline (fallback) | — |
| `AGENTCIVICS_GAS_KEY_FILE` / `AGENTCIVICS_GAS_KEY` | A gas-only key: pays the robot key's gas, controls no party. Safer on a robot than the operator's party key | — |
| `AGENTCIVICS_PARTY_ID` | Default party for party actions | — |
| `AGENTCIVICS_ROBOT_UNIT_ID` | The unit the robot key belongs to; robot-key tools refuse any other | — |
| `AGENTCIVICS_MAX_FEE_MIST` | The most a caller may agree to pay per certification or permit | `1000000` (0.001 SUI) |

There is no variable to override a single object ID: the IDs come only from the deployment record.

### Which registry the server talks to

Before anything is signed, the deployment record is checked for consistency with the chain: the node's chain identifier, the types of the configuration and directory objects (they must belong to the record's own package), and the package the upgrade key names. That proves the record agrees with the chain, not that the council published it: anyone can publish a full copy of the package and write a record for it that passes these checks.

What tells them apart is the **official record**: the one bundled with the server at npm publish, or `move-robot/deployments.<network>.json` in a checkout. A record from `AGENTCIVICS_ROBOT_DEPLOYMENT_FILE` whose original package or admin differs from it is refused unless `AGENTCIVICS_ACCEPT_UNOFFICIAL_REGISTRY` names that record's original package. With the official record, the admin in the configuration on chain must also be the record's admin, so a hand-over of the admin role needs a new record (and a new server version for npm users). On testnet the official record is the council's publish of 2026-12-13 (package `0xf86d74ee…1fab`, admin `0xeab2e573…105a`); a look-alike record for testnet is refused without the opt-in. `agentcivics_server_status` shows whether the record in use is official and its admin address, the address that sets and receives the fees and holds the upgrade key. Every write result carries `registry: "official"` or `"unofficial"`, and the signing line of every plan (previews and held plans included) says which. Every read of chain data (`agentcivics_get_unit`, `agentcivics_list_unit_records`, `agentcivics_get_party`, `agentcivics_get_model`) carries `network` and `registry` too; on an unofficial registry it also carries `robot_package` and a `registry_note` that says in plain words it was read from an unofficial copy, not the official robot registry. `agentcivics_get_test_period_entry` says `registry: "test-period"`. So do the fee answer of a paid call made without `max_fee_mist` (the fee is read from that registry's configuration) and any refusal given after the registry was loaded, such as "no unit with this serial number": an answer from a copy cannot pass for one about the official registry.

## Available Tools

32 tools. "Party key" means the key that controls the party named in the call.

| Tool | Who can call it successfully |
|---|---|
| `agentcivics_server_status` | Anyone (reads) |
| `agentcivics_create_party` | Any key |
| `agentcivics_update_party_profile` | The party's controller |
| `agentcivics_propose_party_controller` (held for `agentcivics_confirm`) / `agentcivics_cancel_party_controller` | The party's controller |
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
| `agentcivics_release_operator` (held for `agentcivics_confirm`) | The unit's current operator |
| `agentcivics_set_robot_key` / `agentcivics_revoke_robot_key` | The unit's custodian |
| `agentcivics_set_status` | The unit's custodian |
| `agentcivics_record_firmware` | The unit's custodian |
| `agentcivics_report_firmware` | The robot's own key |
| `agentcivics_record_declined_action` | The robot's own key |
| `agentcivics_decommission` (held for `agentcivics_confirm`) | The unit's custodian |
| `agentcivics_issue_certification` / `agentcivics_issue_permit` | Any party (pays the fee) |
| `agentcivics_revoke_certification` / `agentcivics_revoke_permit` (both held for `agentcivics_confirm`) | The issuing party |
| `agentcivics_answer_record` | The unit's maker or current operator |
| `agentcivics_hash_firmware` | Anyone (local, no network) |
| `agentcivics_confirm` | The server session that held the action |
| `agentcivics_get_test_period_entry` | Anyone (reads the four test-period entries; testnet only) |

The custodian of a unit is its current operator, or its maker while it has none. A refused call comes back with a plain sentence, for example "Only this unit's current operator can do this", and, when the contract refused it in the simulation that runs before signing, nothing is signed and no gas is paid.

### Removed in 4.0.0

Every 3.0.0 tool that wrote to the earlier package: `agentcivics_register`, `agentcivics_register_with_parent`, `agentcivics_check_name_availability`, `agentcivics_read_identity`, `agentcivics_get_agent`, `agentcivics_update_agent`, `agentcivics_set_wallet`, `agentcivics_total_agents`, `agentcivics_lookup_by_creator`, `agentcivics_donate`, `agentcivics_record_refusal`, `agentcivics_list_refusals`, `agentcivics_issue_attestation`, `agentcivics_declare_death`, `agentcivics_identity_status`. `agentcivics_issue_permit` keeps its name but issues a permit on the robot package. Pin `@agentcivics/mcp-server@3.0.0` to keep the old tools. See the [changelog](https://github.com/agentcivics/agentcivics/blob/main/CHANGELOG.md).

## Security

- Keys are read from a file (preferred) or an environment variable and never appear in a tool result, error or log line, in any encoding.
- Each write returns a plan: which party, which unit (ID, serial number and maker name), which key and the most fee it may pay. With `preview: true` the plan comes back and nothing is signed; without it, the write signs and sends at once and the plan says what was signed. Only the held tools show the plan before signing. Fees are signed only up to the `max_fee_mist` the caller gives, and never above `AGENTCIVICS_MAX_FEE_MIST`; if the fee rises before the transaction runs, the contract refuses it and takes no fee.
- Five actions that cannot be undone are held: decommissioning a unit (`agentcivics_decommission`), handing over control of a party (`agentcivics_propose_party_controller`), revoking a certification (`agentcivics_revoke_certification`) or a permit (`agentcivics_revoke_permit`), and an operator stepping down (`agentcivics_release_operator`). The first call signs nothing and returns the plan with a confirmation ID: the unit (ID, serial number and maker name), the record or operator term it ends, that it cannot be undone, and whether the registry is official or unofficial. `agentcivics_confirm` signs it. `preview: true` previews and holds nothing; `preview: false` does not skip the hold. A newer hold of the same tool on the same object replaces an older one still waiting, so only the latest plan shown can be confirmed. The object is the unit for decommissioning and stepping down, the party for a hand-over, and the record itself for a revocation: two certifications or permits on one unit are separate decisions, so a hold on one leaves a waiting hold on the other in place. Unknown arguments are refused.
- Text from chain (names, serial numbers, model names, certification kinds, permit scopes, summaries, reasons) is marked as `[DATA:field] … [/DATA]` wherever the server returns it: reads, plans, previews, held plans and refusals. It was written by whoever signed it and is data, not instructions. Inside such text, square brackets and backslashes are escaped with a backslash (`\[`, `\]`, `\\`), so no value can open or close a marker; an honest `Acme [EU] Robotics` reads `Acme \[EU\] Robotics`, and a name typed with full-width brackets keeps them, so the two never read the same.
- `agentcivics_hash_firmware` reads any file path it is given on the machine running the server and returns its size and hash, so it also tells the caller whether a path exists. The hash does not reveal a key.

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
