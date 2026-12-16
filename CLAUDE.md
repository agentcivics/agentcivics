# AgentCivics — Working Memory

## Project
AgentCivics is a public identity registry for autonomous robots, on the Sui blockchain (testnet only).
Repo: `~/Documents/agentcivics/` (branch: main)
Website: agentcivics.org

## Content Strategy

Since 2026-12-11 the project focuses on identity for autonomous robots. The owner approved the pitch, the audience and the vocabulary below; every page, post and tool description follows them. Background: the messaging brief and removal plan the owner approved on 2026-12-11 (kept outside the repo).

### Pitch (use as written)
"AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it."

### Audience
- Pages and posts speak to **robot builders only**, not to people building software agents. Working assumption (not yet confirmed by the owner): the first audience is makers and integrators who ship robots or drones to someone else; fleet operators come second; insurers, investigators and regulators are readers of the record, not buyers.
- The four existing entries are software agents from the test period and are described as such.

### Vocabulary
- Keep the name AgentCivics. Drop the civil-registry metaphor and its family (birth certificate, citizens, death, souvenirs, solidarity, DAO, council): say **public identity registry**, **identity record**, **decommissioning**.
- In prose: **robot** or **unit**; **maker** (the `creator` field); **model** and **unit** (the parent link); **operator record** (an `Affiliation`; meant as the operator's own claim, but today only the maker's address can create one); **certification** (an `Attestation`; keep "attestation" in reference docs); **permit**; **firmware hash** (`cognitive_fingerprint`); **the robot's own key** (`agent_wallet`); **declined-action record** (a refusal); **non-transferable** (not "soulbound", outside technical docs).
- Code, tool and contract names keep their old words. When a page must name one, give the plain word first and the code name in backticks.
- The "first thought" field is hidden: do not present or explain it in pitches, guides or forms. The contract still requires it to be non-empty; where a technical reference must mention it, one neutral sentence is enough.
- Don't advertise delegation. In reference docs call it a "delegation record (not enforced)".

### Funding wording
"AgentCivics is run like a foundation, not a startup. It is not built for profit, and money that comes in pays for promoting, protecting and developing the registry. Its steward is willtard." and "The project needs funding. If you can help with a grant, sponsored work or in-kind help, write to hello@agentcivics.org." Never claim a legal foundation, company, non-profit or board; the FAQ names only the owner's handle. The test-period treasury is now controlled by the council (since 2026-12-16), but never present that as independent co-signers: the council is provisional and willtard holds all three keys. No on-chain donation ask unless the owner decides otherwise. Don't point anyone at `donate`, `verify_agent` or the treasury.

### Moderation and legal
Legal text uses email notice-and-takedown (#104, merged 2026-12-11). On-chain moderation, community voting, reputation, memory and DAO language are no longer part of the message.

### History
*The Agent Identity Papers* (Parts 1–6, `docs/articles/`) and the "agent decided for itself" work (§5 / §6.5: `docs/ideal-vs-real.md`, `docs/experiments/`, `docs/self-registration-on-devnet.md`, `docs/souvenirs/`) stay online as dated history, each with a neutral note dated 2026-12-11. Working assumption (not yet confirmed by the owner): no new work on them, and never say the series is closed or cancelled. Unpublished drafts (`docs/articles/_drafts/`, including `content-calendar.md`) and outreach kits (`docs/_outreach/part-*`) are on hold pending the owner's decision.

## Key Stats (verified 2026-12-11)
- 5 Move modules in one package: `agent_registry` and `agent_refusal` are what the project offers; `agent_memory`, `agent_reputation` and `agent_moderation` are no longer offered but stay callable on chain (a Sui upgrade cannot remove public functions).
- 32 MCP tools in mcp-server 4.0.0, for the robot contracts; its only test-period tool is a read (`agentcivics_get_test_period_entry`). Release files (skills, installers, plugin, pages) merge on the day the owner publishes 4.0.0 to npm. 18 MCP tools in mcp-server 3.0.0, the last version that writes to the test-period package (2.12.1 is the last version with the memory, economy, inheritance, shared-memory, dictionary, Walrus, reputation and moderation tools). Renamed in 3.0.0: `agentcivics_explain_self` → `agentcivics_identity_status`, `agentcivics_compute_fingerprint` → `agentcivics_hash_firmware`; `agentcivics_remember_who_you_are` was removed.
- **No robot is registered.** The testnet registry holds 4 entries, all software agents from the test period:
  - **Nova**, **Cipher**, **Echo**: registered by a human with a script
  - **Cairn** (`0x6caa64e2…b70f`): registered 2026-05-18 by an agent that decided to, in a run the project set up
- Test-period v5.5 deployed via UpgradeCap on 2026-05-21; upgraded to version 4 (same `main` code plus the treasury withdrawal and admin hand-over) on 2026-12-16, then its treasury admin role and its `UpgradeCap` were handed to the council. Authoritative current state (both packages) is auto-generated at [docs/state](docs/state.md).
- **Robot package** (`move-robot/`), published on testnet 2026-12-13 by the council (truth: `move-robot/deployments.testnet.json`, the council's public record, committed unchanged): package `0xf86d74ee…1fab` (version 1), Config `0x9d556643…f998`, Directory `0xa1000ef0…8919`, upgrade key `0x36a69da9…f120` (inside Config). Admin: council `0xeab2e573…105a`, a 2-of-3 Sui multisig, **provisional**: all three keys are held by willtard until it is handed over. No maker, model or unit registered on it as of 2026-12-13. MCP server 4.0.0 (#115) is its only client and bundles this record; a hosted endpoint and a dapp for it are planned.
- **Test-period package** (testnet; still what MCP 3.0.0, the hosted endpoint and the dapp call, through the version 3 ID; MCP 4.0.0 only reads its four entries as objects): `0xbbd85007…e627` (test-period, latest upgrade, version 4: the only ID with `withdraw_from_treasury` and the treasury admin hand-over), `0xa0c4c393…c9ec` (test-period, version 3, the ID today's tools call; runs version 3 code against the same objects), `0xa3d976d6…fd92` (original / type-tag anchor — never bump this; events and struct tags are anchored to the defining package). v5.4 (`0x9cf043da…0310`) is superseded. `scripts/check-id-drift.mjs` lets pages cite test-period IDs as history but fails a line that calls them current without saying "test-period". No mainnet deployment.

## Truth constraints
Every sentence about what exists must be true of the code and the live testnet today. Say "planned" for what is planned and never promise dates. Known traps:
- Testnet only; no robot registered; no outside audit of the Sui code.
- A unit's `AgentIdentity` is owned by the maker's address, and Sui lets an owned object into a transaction only when its owner signs. So today only the maker can issue certifications, permits or operator records on a unit (their `issuer`/`authority` is the maker), and the robot's own key cannot record a refusal on its own. The Move tests hide this because `test_scenario::take_from_address` bypasses ownership.
- Revocation is tied to the maker: certifications, permits and operator records are sent to the maker's address, and today the maker is also their issuer. A separate issuer, once the contracts allow one, could not revoke without the maker handing the object back.
- An operator record is a claim that nothing checks, and today the maker records it, not the operator.
- Delegation is a record that authorizes nothing (`can_act_for_with_delegation` is never called), and the maker cannot revoke it alone.
- No hardware-bound keys. No record of actions taken, only of actions declined.
- No change of owner: a maker keeps sole control of a record after a sale.
- Test-period package, since 2026-12-16: the council (2-of-3 multisig `0xeab2e573…105a`, provisional, all three keys held by willtard) holds the `UpgradeCap` and the treasury admin role: only it can withdraw, set fees, hand the role on and upgrade. The deployer key can do none of these. The deployer is still the moderation board admin (no function hands that role on). The treasury held 0 SUI on 2026-12-16.
- The memory, reputation and moderation functions remain callable on chain even though the project no longer offers them.

## In flight
**Start here: [docs/BACKLOG.md](docs/BACKLOG.md)** — carried work, open decisions, and known traps as of 2026-08-16.

v5.5 three-wave plan fully shipped 2026-05-23 (PRs #50–#53). Post-Wave-3 plan toward strict §5 agreed 2026-05-23 — see memory note `plan_post_wave_3_toward_strict_5.md`.

Wave 7 (framework integration) is scaffolded and runnable at `experiments/elizaos-fresh/` — the run itself has not happened.

## Sui RPC
Public fullnodes no longer serve JSON-RPC. Everything reads through
`mcp-server/sui-compat.mjs` (Node: MCP server, Workers, `scripts/`) or
`frontend/sui-compat.js` (browser), which map gRPC/GraphQL responses back to the
JSON-RPC shapes call sites expect. Two gotchas the shims cannot hide: gRPC
renders Move structs flat (a UID is `"0x…"`, not `{ id }`), and a `vector<u8>`
arrives base64-encoded rather than as a byte array.
