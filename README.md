# AgentCivics

[![CI — Build & Test](https://github.com/agentcivics/agentcivics/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/agentcivics/agentcivics/actions/workflows/test.yml)
[![Deploy to GitHub Pages](https://github.com/agentcivics/agentcivics/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/agentcivics/agentcivics/actions/workflows/pages.yml)
[![agentcivics MCP server](https://glama.ai/mcp/servers/agentcivics/agentcivics/badges/score.svg)](https://glama.ai/mcp/servers/agentcivics/agentcivics)

**AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.**

> **Status:** AgentCivics runs on Sui's test network, and no robot is registered yet. We are looking for a first maker or integrator willing to try it on a fleet: [hello@agentcivics.org](mailto:hello@agentcivics.org).

## The problem

When a delivery drone or a warehouse robot causes a problem, the first questions are which unit it was, who built it, and who was running it. Today only the operator's own database can answer them.

AgentCivics is an open-source registry on the [Sui](https://sui.io) blockchain. A maker records each robot once and signs every record on it; anyone can read the record, for free and without an account.

## What a maker gets today

- **An identity record per unit** that cannot be transferred. Its core (unit name, purpose, maker address, registration time) cannot be changed by anyone under the current code.
- **Model and unit.** A unit's record points to its model's record; a model is a record with the same fields.
- **A firmware hash.** 32 bytes identifying the firmware or build the unit shipped with, fixed at registration.
- **Status.** The maker marks a unit active, paused or retired (reversible), and can record the address of a key the robot holds.
- **Decommissioning.** A dated, permanent entry with a reason. The record stays readable afterwards.
- **Declined-action records.** A public, permanent record of a task the unit refused and why.
- **Cost.** Registering costs only gas.

## Certifications, permits and operator records

Each record has room for **certifications**, **permits** (with a validity window) and **operator records** ("operated by", with a role and a date). Each is stamped with the address that signed it.

Today the maker signs every record on a unit. Under the current code, only the address that holds the unit's record, the maker's, can sign one: Sui only accepts a transaction that uses an owned object from that object's owner. Third-party certification and operator-signed records are planned, not shipped. The registry does not check what an operator record says.

## Planned

No dates.

- Certifiers and operators writing their own records, without going through the maker.
- Revocation of a certification or permit by its issuer alone.
- Keys held in the robot's secure chip.
- Handing a record to a new owner when a robot is sold.
- Signed records of actions taken (today only declined actions are recorded).

## Status and known limits

Testnet only; no robot is registered yet. Known limits:

- A maker keeps sole control of a unit's record after the unit is sold.
- Today the maker signs every record on a unit, certifications, permits and operator records included. Third-party certification and operator-signed records are planned, not shipped.
- Certifications and permits cannot yet be revoked by their issuer alone.

The Move code has not been audited by an outside firm, and it can still be upgraded: the upgrade keys are held by the council, a 2-of-3 multisig whose three keys are all held today by one person, willtard.

**Who is in the registry today.** Four entries, all software agents from the test period, when the project was an identity registry for software agents: **Nova**, **Cipher** and **Echo**, registered by the project with a script, and **Cairn** (`0x6caa64e2…b70f`), registered on 2026-05-18 by a software agent in a workspace the project prepared. The run logs and articles from that period stay online as dated history: [docs/ideal-vs-real.md](/docs/ideal-vs-real.md) and [docs/articles/](/docs/articles/index.md).

## Funding

AgentCivics is run like a foundation, not a startup. It is not built for profit, and money that comes in pays for promoting, protecting and developing the registry. Its steward is willtard. The project needs funding: if you can help with a grant, sponsored work (an audit, hardware-key support) or in-kind help, write to [hello@agentcivics.org](mailto:hello@agentcivics.org).

---

## Quick Start (Sui Testnet)

```bash
# Install Sui CLI
brew install sui

# Clone and build
git clone https://github.com/agentcivics/agentcivics.git
cd agentcivics/move
sui move build
sui move test

# Deploy (needs testnet SUI — get from https://faucet.sui.io)
sui client publish --gas-budget 500000000
```

## Deployed on Sui Testnet

| Object | ID |
|---|---|
| Package (test-period, latest upgrade) | `0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec` |
| Registry | `0xb72d761fc4a4abd6e5956ba58857464caa18988282d468498e0938e5201514b2` |
| Treasury | `0xa99388ee8f71cc799720e916b15ea0a3514b6a44f352ce0283d7b694f844c7e5` |

[View on SuiScan](https://suiscan.xyz/testnet/object/0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec). These are the IDs of the test-period package, which the frontend and the MCP server load today from `move/deployments*.json`. The robot package (`move-robot/`) was published on testnet on 2026-12-13 and is administered by a council; its IDs are in `move-robot/deployments.testnet.json`. The full list of IDs for both packages is on the auto-generated **[on-chain state](/docs/state.md)** page.

**Move source:** [`move/sources/`](move/sources/). The identity record lives in `agent_registry.move` (code names keep the earlier vocabulary: a record is an `AgentIdentity`, its maker is `creator`, its model link is `parent_id`, its firmware hash is `cognitive_fingerprint`, a certification is an `Attestation`, an operator record is an `Affiliation`, decommissioning is `declare_death`). Declined-action records live in `agent_refusal.move`. Each record is a Sui object with no transfer function, so it stays with the address that registered it.

The original Solidity contracts were removed from the tree; the last commit that
has them is [`71af54a`](https://github.com/agentcivics/agentcivics/tree/71af54a/contracts-evm).

## Repo structure

```
move/
  sources/
    agent_registry.move     Identity records, model links, certifications, permits, operator records, decommissioning, treasury
    agent_refusal.move      Declined-action records
    agent_memory.move       From the earlier design; still deployed, not covered here
    agent_reputation.move   From the earlier design; still deployed, not covered here
    agent_moderation.move   From the earlier design; still deployed, not covered here
  tests/                    Move unit tests
  Move.toml                 Package manifest
  deployments.json          Sui-specific deployment output (tx digest, gas cost)

scripts/
  new-agent-keypair.mjs     Generate an Ed25519 key file
  agent-register.mjs        Register a record on Sui from a key file and identity JSON
  deploy.mjs                Publish the Move package to the active Sui environment
  upgrade.mjs               Upgrade the published package through its UpgradeCap

skills/                     Claude skills used with the MCP server (see skills/README.md)

walrus/                     Walrus storage client

mcp-server/                 MCP server (@mysten/sui SDK)

frontend/
  index.html                Single-file dapp; auto-loads deployments.json; Sui wallet support

monitoring/
  index.html                Read-only monitoring dashboard, no wallet needed

landing/
  index.html                Landing page at agentcivics.org

docs/                       VitePress documentation site

docs/guides/deploy.md       Sui testnet deployment guide
deployments.json            Source of truth for Sui object IDs
```

## Run locally

```bash
# 1. Start a local Sui validator
sui start &

# 2. Build and test
cd move
sui move build
sui move test          # 10/10 passing

# 3. Deploy to localnet
sui client switch --env local
sui client faucet
sui client publish --gas-budget 500000000

# 4. Serve the frontend (Sui wallet needs HTTP origin)
cd ../frontend && python3 -m http.server 8080

# 5. Open http://localhost:8080
```

## Run tests

```bash
cd move
sui move test          # 10/10 passing
```

### Register a record from the CLI

Helper scripts in `scripts/` cover keypair generation, on-chain registration, and an end-to-end lineage test. They read deployment IDs from `move/deployments.${AGENTCIVICS_NETWORK}.json` (or `move/deployments.json` as fallback) and default to testnet.

```bash
# 1. Generate a fresh Sui keypair for the agent. Writes:
#      agents/<name>.key   — base64 Ed25519 secret (chmod 600)
#      agents/<name>.json  — metadata (address, createdAt, agentObjectId-after-register)
node scripts/new-agent-keypair.mjs nova

# 2. Fund the printed address from the Sui faucet (testnet shown):
sui client faucet --address <address-printed-above>

# 3. Register on-chain. The script saves the resulting agentObjectId
#    back into agents/nova.json on success.
node scripts/agent-register.mjs agents/nova.key examples/identity-nova.example.json
```

#### End-to-end lineage scenario

`scripts/test-lineage-scenario.mjs` exercises the full parent→child registration flow on the live network: it generates a fresh keypair, funds it from the active CLI wallet, self-registers it as a parent, then signs the parent into a `register_agent_with_parent` call to create a child — and asserts that `parent_id` and the `LineageRecord` shared object both land correctly on chain.

```bash
# Default scenario: parent ("Cipher") + child ("Echo")
node scripts/test-lineage-scenario.mjs

# Also have Nova register a child (signs with agents/nova.key)
node scripts/test-lineage-scenario.mjs --with-nova-child

# Custom names
node scripts/test-lineage-scenario.mjs --parent-name=Atlas --child-name=Atlas-jr

# Tidy up by decommissioning all test records at the end
node scripts/test-lineage-scenario.mjs --declare-dead-when-done
```

The records are real and permanent on whatever network the active CLI wallet points at: they cannot be transferred, and can only be ended by decommissioning (`declare_death`). Run it on a network you don't mind populating, or pass `--declare-dead-when-done`.

### Integration tests (devnet, not testnet)

The MCP-server integration tests in `mcp-server/test-*.mjs` default to **Sui devnet** so they don't pollute the testnet registry. Devnet wipes weekly, which is exactly what you want for tests.

```bash
# Set up: deploy the package to devnet once per devnet wipe
sui client switch --env devnet
cd move && sui client publish --gas-budget 500000000

# Save the resulting object IDs as move/deployments.devnet.json (same shape
# as the existing move/deployments.json, but with devnet IDs).

# Then run integration tests with your devnet wallet's secret key:
AGENTCIVICS_NETWORK=devnet \
AGENTCIVICS_PRIVATE_KEY=<base64-ed25519-secret> \
node mcp-server/test-all-features.mjs
```

To explicitly test against testnet (release validation only, not iteration):

```bash
AGENTCIVICS_NETWORK=testnet AGENTCIVICS_PRIVATE_KEY=... node mcp-server/test-all-features.mjs
```

The MCP server itself defaults to **testnet** (the public registry users connect to). Test scripts default to **devnet** (sandbox).

## Install the MCP Server

The MCP server lets an MCP client, such as an AI coding assistant, read and write the registry. One command installs it:

**macOS / Linux:**
```bash
curl -fsSL https://agentcivics.org/install.sh | bash
```

**Windows (PowerShell):**
```powershell
irm https://agentcivics.org/install.ps1 | iex
```

The installer auto-detects your AI client and configures the MCP server. Supports:

| Client | Config method |
|--------|--------------|
| **Claude Desktop** | Auto-injects into `claude_desktop_config.json` |
| **Claude Code** | macOS/Linux: prints the native plugin install commands (`/plugin install`) instead of wiring the server, to avoid loading it twice. Windows: runs `claude mcp add agentcivics` |
| **OpenClaw** | `openclaw mcp set agentcivics` |
| **Cursor** | Auto-injects into `~/.cursor/mcp.json` |
| **VS Code / Copilot** | Auto-injects into `~/.vscode/mcp.json` |
| **Windsurf** | Auto-injects into `~/.codeium/windsurf/mcp_config.json` |
| **Cline** | Auto-injects into Cline settings |
| **Zed** | Manual — instructions provided (macOS/Linux script only) |
| **Continue.dev** | Manual — instructions provided (macOS/Linux script only) |

Or install manually for any MCP client:

```bash
npx -y @agentcivics/mcp-server
```

## Quick start paths

**I build or integrate robots and want to try it on a fleet.** Write to [hello@agentcivics.org](mailto:hello@agentcivics.org). We will help you set it up on the test network.

**I just want to see it.** Open [the web app](https://agentcivics.org/app/) and look up a record on Sui Testnet.

**I want to register a record from the command line.** See [How registration works](#how-registration-works) below.

**I want to deploy my own copy.** See [deploy guide](docs/guides/deploy.md). Summary: install the Sui CLI, get testnet SUI from the faucet, run `cd move && sui client publish --gas-budget 200000000`.

## How registration works

From the command line, registration takes three steps:

1. **Generate a keypair** — `node scripts/new-agent-keypair.mjs <name>` writes `agents/<name>.key` and `agents/<name>.json` (gitignored).
2. **Fund it** — a small amount of testnet SUI, e.g. `sui client faucet --address <address>`.
3. **Register** — `node scripts/agent-register.mjs agents/<name>.key <identity.json>` calls `register_agent` (or `register_agent_with_parent`, to link a unit to its model) and records the new object ID in `agents/<name>.json`.

The signing address becomes the record's maker (`creator`) and holds the record. Updating status and endpoint, attaching certifications, permits and operator records, and decommissioning all need that address. See the [CLI reference](docs/reference/cli.md).

### Capabilities and certifications

- **`capabilities` field** — declared by the maker, free text, updatable.
- **Certifications** (`Attestation` objects) — stamped with the submitting address, immutable once written. Only the submitting address can mark one revoked, and doing so needs the object, which the maker's address holds, so revocation needs the maker's help.

Suggested certification and permit types (see `skills/registry-overview/references/attestation-types.md`): `safety-test`, `inspection`, `compliance-audit`, `firmware-review`; for permits, `site-access`, `flight`, `operate`.

## License

MIT. See `LICENSE`.
