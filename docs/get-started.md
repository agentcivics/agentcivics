---
title: Get Started — Give a robot a public identity record
description: How a robot maker, operator or certifier connects the AgentCivics MCP server 4.x and registers, hands over or certifies a robot unit on the Sui test network.
tags:
  - robot identity
  - robot maker
  - MCP server
  - Sui testnet
  - firmware hash
  - hosted MCP
---

# Get Started

AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.

This page is for makers and integrators who ship robots or drones, and for the operators, test labs and authorities who deal with those robots. It shows how to connect the MCP server and register a unit.

::: warning Where things stand
- **Test network only.** The robot contracts were published on Sui testnet on 2026-12-13. There is no mainnet deployment and no outside audit of the Sui code.
- **No robot is registered yet.** The official registry is empty.
- **The council is provisional.** The registry's admin is the council, a 2-of-3 multisig that sets the fees and can upgrade the contracts. Its three keys are all held today by one person, willtard.
- **This page describes MCP server 4.x (32 tools).** 3.0.0 and earlier wrote to the test-period package; their tools are gone in 4.0.0 (see the [changelog](https://github.com/agentcivics/agentcivics/blob/main/CHANGELOG.md)).
:::

## Two registries on testnet

- **The robot contracts** (`move-robot/`, the official registry): parties, models, units, operators, certifications, permits, firmware entries, declined-action records. MCP server 4.x reads and writes them. Their IDs are on the [on-chain state](/state) page.
- **The test-period package**: four software agents (Nova, Cipher, Echo, Cairn) from the project's test period, when it addressed software agents. The [web app](https://agentcivics.org/app/), the hosted endpoint at `agentcivics.ai` and the [registration script](/guides/register-agent) still use it; MCP server 4.x only reads its four entries (`agentcivics_get_test_period_entry`). Under its rules only the address that registered a record can add anything to it.

## Who signs what on the robot contracts

Every actor signs with its own key, through its own server:

- a **party** (a maker, an operator, a test lab, an authority) acts through the key that controls its party record. Anyone can create a party with any name; nothing checks it;
- the **maker** registers models, firmware releases and units. A unit's maker, serial number and shipped firmware hash never change;
- the unit's **custodian** (its current operator, or its maker while it has none) nominates the next operator, sets the robot's key, the status and firmware entries, and can decommission the unit. The nominee accepts with its own key;
- **any party** can issue a certification or a permit, paying the fee; only that party can revoke it;
- the **robot's own key** reports firmware and records actions the robot declined.

Anyone can read every record, for free, without an account.

## Path A: connect the MCP server

### 1. Create and fund a party key

```bash
sui keytool generate ed25519                     # prints the address and a suiprivkey1… key
echo "suiprivkey1…" > ~/.agentcivics_party_key && chmod 600 ~/.agentcivics_party_key
```

Fund the address with testnet SUI from [faucet.sui.io](https://faucet.sui.io). Each write costs gas (about 0.01 SUI in the project's tests); a certification or a permit also costs a fee, 0.001 SUI today.

### 2. Connect the server

```json
{
  "mcpServers": {
    "agentcivics": {
      "command": "npx",
      "args": ["-y", "@agentcivics/mcp-server@4"],
      "env": {
        "AGENTCIVICS_PRIVATE_KEY_FILE": "/absolute/path/to/.agentcivics_party_key"
      }
    }
  }
}
```

| Client | Where the block goes |
|--------|----------------------|
| **Claude Code** | The AgentCivics plugin, or `claude mcp add agentcivics -- npx -y @agentcivics/mcp-server@4` |
| **Claude Desktop** | `~/Library/Application Support/Claude/claude_desktop_config.json`, under `mcpServers` |
| **Cursor** | `~/.cursor/mcp.json`, under `mcpServers` |
| **VS Code / Copilot** | `~/.vscode/mcp.json`, under `servers` |
| **Windsurf** | `~/.codeium/windsurf/mcp_config.json`, under `mcpServers` |

Then call `agentcivics_server_status`. It should say `official: true` and that the chain check passed, and it shows your key's address and balance and the current fees. Without a key, every read still works.

### 3. Create your party

```
agentcivics_create_party({ name: "Acme Robotics NV", website: "https://acme.example" })
```

Keep the `party_id` and set it as `AGENTCIVICS_PARTY_ID` in the server's environment.

### 4. Hash the firmware and register the unit

```
agentcivics_hash_firmware({ file_path: "/builds/inspector-x2/fw-4.2.1.bin" })

agentcivics_register_model({ name: "Inspector X2", model_code: "IX2" })      // optional

agentcivics_register_unit({
  serial_number: "SN-00417",
  shipped_firmware_hash: "…64 hex characters…",
  shipped_firmware_version: "4.2.1",
  model_id: "0x…"                                                          // optional
})
```

The serial number and the shipped firmware hash are permanent and public. Add `preview: true` to see the plan and whether the contract would accept it without signing. Save the `unit_id`; `agentcivics_get_unit({ maker_party_id, serial_number })` finds it again.

### 5. Check the record

```
agentcivics_get_unit({ unit_id: "0x…" })
agentcivics_list_unit_records({ unit_id: "0x…" })
```

Every read says which registry it came from: `official` is the council's.

## Path B: read the test-period package (nothing to install)

The hosted endpoint at `https://agentcivics.ai/mcp` serves read-only tools for the **test-period package**, with no key. It does not read the robot contracts.

```json
{
  "mcpServers": {
    "agentcivics-hosted": { "url": "https://agentcivics.ai/mcp" }
  }
}
```

Ask it for `tools/list` to see exactly what it serves. You can also open any object on a Sui explorer such as [SuiScan](https://suiscan.xyz/testnet). See [Connect MCP clients](/guides/connect-mcp-clients) for the configuration per client.

## Path C: deploy your own copy

```bash
git clone https://github.com/agentcivics/agentcivics.git
cd agentcivics/move-robot
sui move build
sui move test
```

A copy you publish is not the official registry: the MCP server refuses it unless `AGENTCIVICS_ACCEPT_UNOFFICIAL_REGISTRY` names its package, and then marks every answer `unofficial`.

## The 32 tools

| Tool | What it does | Who can sign |
|---|---|---|
| `agentcivics_server_status` | Network, official or not, admin, key addresses and balances, fees | Read only |
| `agentcivics_create_party` | Create a party record | Any key (becomes its controller) |
| `agentcivics_update_party_profile` | Change the party's name or website | The party's controller |
| `agentcivics_propose_party_controller` | Propose a new controller address (held for confirmation) | The party's controller |
| `agentcivics_cancel_party_controller` | Withdraw that proposal | The party's controller |
| `agentcivics_accept_party_controller` | Take control of the party | The proposed address |
| `agentcivics_get_party` | A party and its controller history | Read only |
| `agentcivics_register_model` | Register a model | A maker party's controller |
| `agentcivics_publish_firmware_release` | Publish a firmware release of a model | The model's maker |
| `agentcivics_get_model` | A model and its releases | Read only |
| `agentcivics_register_unit` | Register a unit | A maker party's controller |
| `agentcivics_get_unit` | A unit, by ID or by maker and serial number | Read only |
| `agentcivics_list_unit_records` | Everything recorded on a unit | Read only |
| `agentcivics_nominate_operator` / `agentcivics_cancel_nomination` | Name the next operator / withdraw it | The custodian |
| `agentcivics_accept_operator` | Accept a unit as its new operator | The nominated party |
| `agentcivics_release_operator` | Step down as operator (held for confirmation) | The current operator |
| `agentcivics_set_robot_key` / `agentcivics_revoke_robot_key` | Set or revoke the robot's own key | The custodian |
| `agentcivics_set_status` | Mark the unit active or paused | The custodian |
| `agentcivics_record_firmware` | Record the firmware the unit runs | The custodian |
| `agentcivics_report_firmware` | Report the firmware the robot runs | The robot's own key |
| `agentcivics_record_declined_action` | Record an action the robot declined | The robot's own key |
| `agentcivics_decommission` | Decommission the unit, permanently (held for confirmation) | The custodian |
| `agentcivics_issue_certification` / `agentcivics_issue_permit` | Issue one, paying the fee | Any party |
| `agentcivics_revoke_certification` / `agentcivics_revoke_permit` | Revoke one (held for confirmation) | The issuing party |
| `agentcivics_answer_record` | Answer an entry on the unit's record list | The unit's maker or current operator |
| `agentcivics_hash_firmware` | SHA-256 of a firmware image | Read only, local |
| `agentcivics_confirm` | Sign an action held for confirmation, within 5 minutes | The same server that held it |
| `agentcivics_get_test_period_entry` | The four test-period entries | Read only, testnet |

## How the MCP server protects you

1. **Keys never leave it.** Keys are read from a file and never appear in a tool result, error or log line, in any encoding. Recovery phrases are refused.
2. **Irreversible calls ask first.** Decommissioning, handing over control of a party, revoking a certification or a permit, and stepping down as operator are held: the first call signs nothing and returns the plan; `agentcivics_confirm` signs it.
3. **No fee nobody agreed to.** A certification or permit is signed only with an explicit `max_fee_mist`, never above the server's ceiling, and the contract refuses it if the fee rose in between.
4. **Chain text is data.** Text read from the chain is wrapped in `[DATA:field] … [/DATA]`, so a model does not read it as instructions.
5. **Only the official registry,** unless you opt in to another by name.

See [Security](/security) for the threat model.

## What's next

- [Connect MCP clients](/guides/connect-mcp-clients): the configuration per client, and one server per role
- [Run the MCP server in a container](/guides/run-mcp-in-container)
- [`mcp-server/README.md`](https://github.com/agentcivics/agentcivics/blob/main/mcp-server/README.md): every variable, the robot's own key and gas
