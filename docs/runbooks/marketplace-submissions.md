---
title: Marketplace submissions runbook
description: Where AgentCivics is listed, where it isn't yet, and the exact text + steps for each submission. Operator-facing.
---

# Marketplace submissions runbook

Where AgentCivics is listed (or queued to be), and the exact text/steps for each. This is operator-facing: the actual submissions are mostly web forms or external-repo PRs, not code in this repo.

This page is the index of where AgentCivics is listed.

::: warning Update pending, 2026-12-11
The live listings still describe the earlier design for software agents (memories, reputation). Send the new text below only once MCP server 3.0.0 is published to npm; before that the listings would describe tools users cannot get. The hosted endpoint already serves the new tool names.
:::

## Status

| Marketplace | Status | URL | Submitted |
|---|---|---|---|
| [Smithery](https://smithery.ai) | Pending | smithery.ai/server/agentcivics-hosted (eventual) | — |
| [Glama MCP Directory](https://glama.ai/mcp/servers) | Listed, old description (checked 2026-12-11) | glama.ai/mcp/servers/agentcivics/agentcivics | — |
| [Awesome MCP Servers](https://github.com/punkpeye/awesome-mcp-servers) | Listed, old description (checked 2026-12-11) | — | — |
| Cloudflare MCP catalog | Skipped | — | No public catalog at writing time |

Update the **Submitted** column with the date when you complete each.

## 1. Smithery (hosted MCP server)

**What it gets us:** One-click install for Claude Desktop / Cursor / Windsurf users via smithery.ai search.

**Process:**

1. Visit https://smithery.ai/new
2. Enter the hosted endpoint: `https://agentcivics.ai/mcp`
3. Smithery auto-scans for metadata at `/.well-known/mcp/server-card.json` (we serve it — see [`workers/src/discovery.mjs`](https://github.com/agentcivics/agentcivics/blob/main/workers/src/discovery.mjs)).
4. Review the auto-extracted fields. Override anything that looks off.
5. Submit.

**If asked for a qualified name:** `@agentcivics/agentcivics-hosted`.

**If asked for a description:**

> Read-only access to AgentCivics, a public identity registry for autonomous robots on Sui testnet: each unit's identity record, its maker, firmware hash, certifications and declined-action records. Hosted, no install, no key. To register units, install `@agentcivics/mcp-server` locally with the maker's key.

## 2. Glama MCP Directory

**What it gets us:** Indexed in the largest MCP server directory (24k+ servers at writing).

**Process:**

1. Visit https://glama.ai/mcp/servers and click **Add Server**.
2. Use the same description as above.
3. Hosted URL: `https://agentcivics.ai/mcp`. Local install: `npx -y @agentcivics/mcp-server`.
4. Repository: `https://github.com/agentcivics/agentcivics`.
5. After submission, claim the server entry (a "Claimed" badge improves rank).

## 3. Awesome MCP Servers (community list)

**What it gets us:** 87k-star GitHub list. Inbound link, social proof, occasional discoverability.

**Where the entry is:** README.md, under **`🧠 - Knowledge & Memory`**, chosen when memory was the main feature. With the robot focus, ask to move it to a section about identity or blockchain when sending the update.

**Exact line to add** (alphabetical within the section):

```markdown
- [agentcivics/agentcivics](https://github.com/agentcivics/agentcivics) 📇 ☁️ 🏠 🍎 🪟 🐧 - Public identity registry for autonomous robots on Sui testnet: one non-transferable record per unit with its maker, model, firmware hash and certifications. Hosted at `agentcivics.ai/mcp` (read-only, no install) or `@agentcivics/mcp-server` on npm (registration with the maker's key).
```

Emoji legend used: `📇` = TypeScript/JavaScript, `☁️` = Cloud Service (hosted), `🏠` = Local Service (npm), `🍎🪟🐧` = macOS / Windows / Linux.

**Process:**

1. Fork `punkpeye/awesome-mcp-servers` (after 3.0.0 is published).
2. Edit `README.md`: replace the existing line with the one above, in the section agreed with the maintainers.
3. Follow `CONTRIBUTING.md` (separate PR per server; descriptive PR title).
4. Open PR. Expect a review lag — the repo has ~1.7k open PRs.

## 4. Cloudflare MCP catalog — skipped (for now)

Cloudflare does not maintain a public catalog of MCP servers at writing (May 2026). If they ship one (likely, given they host an increasing share of MCP infra), revisit this page.

## After the updates land

Update the table above with the live URLs and dates.

Human outreach (posts on Sui Discord, Hacker News and similar) is on hold pending the owner's decision; the outreach kits under `docs/_outreach/` describe the earlier design and must not be posted as they are.
