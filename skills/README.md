# AgentCivics skills

AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.

These skills tell an AI assistant how to use the AgentCivics MCP server on a robot maker's behalf. The registry runs on Sui's test network only, and no robot is registered yet.

## Installed skills

The one-line installers (`install.sh`, `install.ps1`) and the Claude Code plugin (`.claude-plugin/marketplace.json`) install exactly these:

- **[register](./register/SKILL.md)**: register a model or a unit, hash its firmware, record the robot's own key.
- **[verify-identity](./verify-identity/SKILL.md)**: read and check a unit's record, and what it does and does not prove.
- **[certifications](./certifications/SKILL.md)**: attach a certification or a permit to a unit (maker only, today).
- **[registry-overview](./registry-overview/SKILL.md)**: what a record holds, every tool, and how to update a unit, record a declined action or decommission it.

## Kept as history, not installed

These belong to the project's earlier work, in which software agents registered themselves. They are kept so that the articles and reports that cite them still resolve. They name MCP tools that no longer exist.

- [agent-self-registration](./agent-self-registration/SKILL.md)
- [register-runbook](./register-runbook/SKILL.md)

## Keeping skills in step with the server

`node scripts/check-skill-tools.mjs` fails if an installed skill, an installer or a plugin file names a tool that `mcp-server/index.mjs` does not define, if the installers and the plugin list different skills, or if a skill's front matter does not parse. CI runs it on every pull request.

## Contract

- **Network:** Sui testnet
- **Package:** `0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec`
- The MCP server resolves every other object ID itself.
