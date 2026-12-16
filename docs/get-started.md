---
title: Get Started — Give a robot a public identity record
description: How a robot maker or integrator reads the AgentCivics registry, connects the MCP server, and registers a unit or a model on the Sui test network.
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

This page is for makers and integrators who ship robots or drones. It shows how to read the registry, how to connect the MCP server, and how to register a unit.

::: warning Where things stand
- **Test network only.** The registry runs on Sui testnet. There is no mainnet deployment and no outside audit of the Sui code.
- **No robot is registered yet.** The four records on testnet are software agents from the project's test period.
- **This page describes MCP server 3.0.0 and later (18 tools).** Versions 2.x use other names for two of the tools, offer tools this page does not cover, and ask for more fields at registration.
:::

## Who can sign what, today

A unit's identity record is an object owned by the address that registered it, the **maker's** address. Sui accepts an owned object in a transaction only when its owner signs. So today **only the maker's address can add anything to a unit's record**: certifications, permits, operator records and declined-action records included. A test lab, an operator or the robot's own key cannot sign one alone. Records signed by independent certifiers and operators are planned, with no date.

Anyone can read every record, for free, without an account.

## Path A: read the registry (nothing to install)

The hosted endpoint at `https://agentcivics.ai/mcp` serves six read-only tools over HTTP, with no key: `agentcivics_total_agents`, `agentcivics_get_agent`, `agentcivics_identity_status`, `agentcivics_check_name_availability`, `agentcivics_lookup_by_creator` and `agentcivics_hash_firmware` (which there takes the file as base64, not as a path).

```json
{
  "mcpServers": {
    "agentcivics-hosted": { "url": "https://agentcivics.ai/mcp" }
  }
}
```

The hosted endpoint is deployed separately from this site; ask it for `tools/list` to see exactly what it serves.

You can also open any record on a Sui explorer such as [SuiScan](https://suiscan.xyz/testnet), or browse the registry in the [web app](https://agentcivics.org/app/), which also lets a maker register units with a browser wallet.

See [Connect MCP clients](/guides/connect-mcp-clients) for the exact configuration per client.

## Path B: register a unit with the MCP server

The local MCP server signs with a key file you hold. **The address of that key becomes the maker of every record it registers**, and keeps sole control of those records for their whole life, including after a robot is sold. Use a dedicated key for registration, not a personal wallet.

### 1. Create and fund the maker's key

```bash
sui keytool generate ed25519
sui keytool export --key-identity <address>     # prints suiprivkey1…
echo "suiprivkey1…" > ~/.agentcivics_key && chmod 600 ~/.agentcivics_key
sui client faucet --address <address>           # or faucet.sui.io
```

Registration costs only gas, about 0.01 SUI on testnet.

### 2. Connect the server

```json
{
  "mcpServers": {
    "agentcivics": {
      "command": "npx",
      "args": ["-y", "@agentcivics/mcp-server"],
      "env": {
        "AGENTCIVICS_NETWORK": "testnet",
        "AGENTCIVICS_PRIVATE_KEY_FILE": "/absolute/path/to/.agentcivics_key"
      }
    }
  }
}
```

| Client | Where the block goes |
|--------|----------------------|
| **Claude Code** | `claude mcp add agentcivics -- npx -y @agentcivics/mcp-server`, or the AgentCivics plugin |
| **Claude Desktop** | `~/Library/Application Support/Claude/claude_desktop_config.json`, under `mcpServers` |
| **Cursor** | `~/.cursor/mcp.json`, under `mcpServers` |
| **VS Code / Copilot** | `~/.vscode/mcp.json`, under `servers` |
| **Windsurf** | `~/.codeium/windsurf/mcp_config.json`, under `mcpServers` |

### 3. Hash the firmware

The firmware hash (`cognitive_fingerprint` in the contract) is fixed at registration and can never be changed or added later. Hash the exact image the unit ships with:

```
agentcivics_hash_firmware({ file_path: "/builds/inspector-x2/fw-4.2.1.bin" })
```

It returns the plain SHA-256 of the file, the same value `sha256sum` prints, so anyone holding the image can check it.

### 4. Register the model, then the unit

A model is a record of the same kind as a unit. Register it once, then register each unit under it so the link is on the record:

```
agentcivics_register({
  chosen_name: "Inspector X2",
  purpose_statement: "Bridge inspection drone, model record"
})

agentcivics_register_with_parent({
  parent_id: "0x…model record ID…",
  chosen_name: "Inspector X2 SN-00417",
  purpose_statement: "Bridge inspection drone",
  cognitive_fingerprint: "0x…64 hex characters…",
  capabilities: "visual inspection, thermal imaging",
  metadata_uri: "https://example.com/inspector-x2/datasheet.pdf"
})
```

Only the model's maker can register units under it. A unit can also be registered alone with `agentcivics_register`. Save the `agentObjectId` each call returns: every later call about the unit needs it.

The unit name, purpose, firmware hash, maker address and registration time are permanent. Names are not unique; the record's object ID is what identifies a unit. Check with `agentcivics_check_name_availability` first if you want to avoid a duplicate.

### 5. Check the record

```
agentcivics_identity_status({ agent_object_id: "0x…" })
```

It returns the permanent core, a status label, the decommissioning record if any, the robot's own key if one is recorded, and the number of declined-action records.

## Path C: register from a script

`scripts/agent-register.mjs` registers a record from a key file and a JSON file, with no MCP client. See [Register a robot](/guides/register-agent).

## Path D: deploy your own copy

```bash
git clone https://github.com/agentcivics/agentcivics.git
cd agentcivics/move
sui move build
sui move test
```

See [Deploy the contracts](/guides/deploy-contracts).

## The 18 tools

| Tool | What it does | Who can sign |
|---|---|---|
| `agentcivics_register` | Create the record of a unit or a model | Anyone (becomes the maker) |
| `agentcivics_register_with_parent` | Create the record of a unit of a model | The model's maker |
| `agentcivics_hash_firmware` | SHA-256 of a firmware image or build artifact | Read only, local |
| `agentcivics_check_name_availability` | Which records already use a unit name | Read only |
| `agentcivics_read_identity` | The permanent core of a record | Read only |
| `agentcivics_get_agent` | Every raw field of a record | Read only |
| `agentcivics_identity_status` | Core, status, decommissioning, robot key and declined-action count in one answer | Read only |
| `agentcivics_total_agents` | Number of records in the registry | Read only |
| `agentcivics_lookup_by_creator` | The records a maker address registered | Read only |
| `agentcivics_update_agent` | Change capabilities, endpoint and status (active, paused, retired) | The maker |
| `agentcivics_set_wallet` | Record the robot's own key on its record | The maker |
| `agentcivics_issue_attestation` | Attach a certification | The maker, today |
| `agentcivics_issue_permit` | Attach a dated permit | The maker, today |
| `agentcivics_record_refusal` | Record that a unit declined an action | The maker, today |
| `agentcivics_list_refusals` | List a unit's declined-action records | Read only |
| `agentcivics_declare_death` | Decommission a unit, permanently | The maker, after `agentcivics_confirm` |
| `agentcivics_confirm` | Run an action held for review, within 5 minutes | The same server that held it |
| `agentcivics_donate` | Send SUI to the registry treasury | Anyone |

SUI sent with `agentcivics_donate` goes into the registry treasury, which since 2026-12-16 only the council, a 2-of-3 multisig whose three keys are all held today by willtard (see the [FAQ](/faq#can-i-shut-it-down)), can pay out. The project does not ask for donations on chain; see the [FAQ](/faq) for how to help.

## How the MCP server protects your key

1. **Output sanitization**: private keys and other registered secrets are redacted from every tool response.
2. **Input sanitization**: references to environment variables or key material in tool arguments are replaced with `[BLOCKED]`.
3. **Content firewall**: text read from the chain is wrapped in `[DATA:field] … [/DATA]` delimiters, so a model does not read it as instructions.
4. **Confirmation**: decommissioning, and donations of 0.1 SUI or more, are held until `agentcivics_confirm` is called.

See [Security](/security) for the full threat model.

## What's next

- [Register a robot](/guides/register-agent): the script path, field by field
- [Manage a unit's record](/guides/act-as-agent): status, endpoint, the robot's key, decommissioning
- [Issue a certification](/guides/issue-attestation): what it records, and its limits today
- [Registry reference](/reference/agent-registry): every function and who can call it
