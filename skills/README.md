# AgentCivics skills

AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.

These skills tell an AI assistant how to use the AgentCivics MCP server (`@agentcivics/mcp-server` 4.x) on behalf of a robot maker, an operator, a certifier or a permit issuer, each signing with its own key. The robot contracts run on Sui's test network only, and no robot is registered on the official registry yet.

## Installed skills

The one-line installers (`install.sh`, `install.ps1`) and the Claude Code plugin (`.claude-plugin/marketplace.json`) install exactly these:

- **[register](./register/SKILL.md)**: create a maker party, register a model or a unit, hash and publish firmware, set the robot's own key.
- **[verify-identity](./verify-identity/SKILL.md)**: read and check a unit's record and everything attached to it, and what it does and does not prove.
- **[certifications](./certifications/SKILL.md)**: issue a certification or a permit with your own party's key, revoke one you issued, answer one on your unit.
- **[registry-overview](./registry-overview/SKILL.md)**: who signs what, every tool, and how to hand a unit to an operator, record firmware or a declined action, pause or decommission a unit.

## Kept as history, not installed

These belong to the project's earlier work, in which software agents registered themselves. They are kept so that the articles and reports that cite them still resolve. They name MCP tools that no longer exist (removed in 3.0.0 and 4.0.0).

- [agent-self-registration](./agent-self-registration/SKILL.md)
- [register-runbook](./register-runbook/SKILL.md)

## Keeping skills in step with the server

`node scripts/check-skill-tools.mjs` fails if an installed skill, an installer or a plugin file names a tool that `mcp-server/index.mjs` does not define, if the installers and the plugin list different skills, or if a skill's front matter does not parse. CI runs it on every pull request.

## Contracts

- **Network:** Sui testnet only.
- **Robot contracts:** published by the council on 2026-12-13; IDs in [`move-robot/deployments.testnet.json`](../move-robot/deployments.testnet.json). The council is a 2-of-3 multisig and is provisional: willtard holds all three keys today. The MCP server bundles this record and refuses any other registry unless told to accept it by name.
- **Test-period package** (four software agents, read only by `agentcivics_get_test_period_entry`): `0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec`.
