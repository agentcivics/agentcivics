---
title: The robot contracts are on Sui testnet, and MCP server 4.0.0 is out
description: "2026-12-16: the AgentCivics robot contracts are on Sui testnet and @agentcivics/mcp-server 4.0.0 is on npm. What exists, how a maker tries it, who signs what, the provisional council, and what is not proven."
date: 2026-12-16
tags:
  - robot identity
  - robot maker
  - MCP server
  - Sui testnet
---

# The robot contracts are on Sui testnet, and MCP server 4.0.0 is out

*2026-12-16*

AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.

Two pieces of that are now available on Sui's test network:

- **The robot contracts**, published on testnet on 2026-12-13 by the council (package [`0xf86d74ee…1fab`](https://testnet.suivision.xyz/package/0xf86d74ee1277844b9008611ca173e32dfe515338bee8da48cfabb7dd66881fab)). All addresses are on the [on-chain state](/state) page.
- **`@agentcivics/mcp-server` 4.0.0**, published on npm today: 32 tools to read and write those contracts from an MCP client such as Claude Code, Claude Desktop, Cursor, VS Code or Windsurf.

## What exists today

- A **maker** creates its party record, registers its models, then registers each unit once. A unit's maker, serial number and shipped firmware hash never change.
- The unit's **custodian** (its maker, or its operator once there is one) nominates the next operator, who accepts with its own key. The custodian sets the unit's status, its firmware entries and the robot's own key, and can decommission the unit.
- **Any party** (a test lab, an authority, an operator) can issue a certification or a permit on a unit, paying a fee of 0.001 SUI today. Only that party can revoke it.
- The **robot's own key** reports the firmware it runs and records actions it declined.
- **Anyone** can read every record, for free, without an account.

What does not exist:

- **No robot is registered.** The official registry is empty: no maker, operator or certifier has a record on it.
- **Test network only.** There is no mainnet deployment and no date for one.
- **No outside audit** of the Sui code or of the server.
- **The hosted endpoint does not cover the robot contracts.** `agentcivics.ai` serves the test-period package only. Using the robot contracts needs the MCP server on your own machine, and nothing pays your gas for you.

The four entries from the test period (Nova, Cipher, Echo and Cairn, all software agents) stay on the earlier package as history. Version 4.0.0 can only read them.

## Try it on testnet

1. Create a key, save it to a file, and fund its address with testnet SUI from [faucet.sui.io](https://faucet.sui.io). Each write costs gas.
2. Add the server to your MCP client, pinned to version 4:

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

3. Call `agentcivics_server_status`. It should say `official: true` and that the chain check passed.
4. Create your party with `agentcivics_create_party`, hash your firmware with `agentcivics_hash_firmware`, then register a unit with `agentcivics_register_unit`. Add `preview: true` to any write to see what it would sign, and whether the contract would accept it, without signing anything.

What you write is public, and a unit's serial number and firmware hash are permanent. The full steps, and where the configuration goes for each client, are in [Get Started](/get-started).

If you used 3.0.0: the tools that wrote to the test-period package are gone in 4.0.0. To keep them, pin `@agentcivics/mcp-server@3.0.0`. The [changelog](https://github.com/agentcivics/agentcivics/blob/main/CHANGELOG.md) lists what changed.

## Who signs what

- **Each party signs with its own key, through its own server.** A maker, an operator, a test lab, an authority and the robot each run their own server; no one signs for another. A robot's own key is set with `AGENTCIVICS_ROBOT_KEY_FILE`.
- **Five calls that cannot be undone ask for confirmation first:** decommissioning a unit, an operator stepping down, handing over control of a party, revoking a certification and revoking a permit. The first call signs nothing and returns the plan; `agentcivics_confirm` signs it.
- **Certifications and permits need an explicit fee cap.** Without `max_fee_mist` the tool shows the current fee and signs nothing. If the fee rises above your cap before the transaction runs, the contract refuses it and takes no fee; the gas for the refused transaction is still paid.

## The council

The registry's admin is the council, a Sui multisig address ([`0xeab2e573…105a`](https://testnet.suivision.xyz/account/0xeab2e573ba3de1b401be8762d557e4284c89424352f9ce567d78cff4390b105a)) with three keys, two of which must sign. It sets and receives the certification and permit fees and holds the key that can upgrade the contracts.

**The council is provisional.** Today one person, willtard, who maintains the project, holds all three keys. Until the keys are handed to separate holders, the council is one person's control, not independent co-signers. The contracts already have the hand-over; no date is set. Anyone can check from [the council's file](https://github.com/agentcivics/agentcivics/blob/main/move-robot/council.testnet.json) that the address is a 2-of-3 multisig, but the file cannot show who holds the keys.

Since today the council also holds the upgrade key and the treasury admin role of the earlier, test-period package. The records are on the [on-chain state](/state) page.

## What is not proven

- **No write on the official registry yet.** Every tool was run on throwaway local networks, one server per role, and the writes were rehearsed on a throwaway, unofficial copy of the contracts on testnet. Not rehearsed on testnet: an operator stepping down, and a fee change by the council.
- **An upgrade or a change of admin stops 4.0.0.** After either, the server refuses every robot read and write until a new version ships with the new record. This was tested on a local network only.
- **Robot keys held in hardware are untested.** Only software keys were used. A key sealed in a secure chip cannot be used by this server; that needs a signer plug-in, which is not built.
- **The npm package** was checked with `npm publish --dry-run` and `npm pack`; it had not run from npm before its release. After the release on 2026-12-16, the package fetched from npm by `npx`, with no key, passed a reads-only check: version 4.0.0, 32 tools, the official record recognised with the chain check passed, the council as admin, the four test-period entries read, and a read on the official registry (npm `dist.shasum` `db008eea427b2bbad89923d6785fe4c21bb32a74`, built from commit `22386a3`). The Windows installer has not been run on Windows.
- **No outside audit.**
- **Known and accepted:** anyone can create a party with any name, so a look-alike party differs only by its ID, which every plan shows. A public node can lag: if a result gives only a transaction digest, check that digest before retrying, because a retried certification or permit pays its fee twice.

The full list is in the 4.0.0 entry of the [changelog](https://github.com/agentcivics/agentcivics/blob/main/CHANGELOG.md).

## Report a problem

- **A security vulnerability:** email [security@agentcivics.org](mailto:security@agentcivics.org). Please do not open a public issue for it.
- **A bug, or a sentence on this site that is not true:** open an [issue on GitHub](https://github.com/agentcivics/agentcivics/issues/new).
- **You make or integrate robots and want to try it on a fleet:** write to [hello@agentcivics.org](mailto:hello@agentcivics.org).

AgentCivics is run like a foundation, not a startup. It is not built for profit, and money that comes in pays for promoting, protecting and developing the registry. Its steward is willtard. The project needs funding. If you can help with a grant, sponsored work or in-kind help, write to [hello@agentcivics.org](mailto:hello@agentcivics.org).
