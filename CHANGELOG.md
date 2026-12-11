# Changelog

## v3.0.0 — December 2026 (MCP server: refocused on robot identity; memory, economy, reputation and moderation tools removed)

Breaking release of `@agentcivics/mcp-server`. AgentCivics now gives identity to autonomous robots, and the server is reworded for robot makers and integrators. Nothing changed on chain: no Move code was touched and no transaction was sent to testnet or mainnet.

### What a 2.x user must do
- **To keep the old tools, pin `@agentcivics/mcp-server@2.12.1`**, the last version that offers them. Do not pin 2.12.0, whose tool results official MCP SDK clients reject (fixed in 2.12.1).
- To move to 3.0.0: replace calls to `agentcivics_explain_self` and `agentcivics_remember_who_you_are` with `agentcivics_identity_status` or `agentcivics_read_identity`, and `agentcivics_compute_fingerprint` with `agentcivics_hash_firmware`; drop calls to the other removed tools; and read the changed output fields below.
- A call to a removed tool now fails with `Unknown tool`. Prompts, skills and configs that call them need updating.
- The data stays on chain. Souvenirs, memory balances, shared souvenirs, dictionaries, reputation tags, content reports and moderation proposals written before remain on Sui and can be read on an explorer such as Suivision. The memory, reputation and moderation Move functions remain callable directly; this server no longer offers them.

### Removed tools (14)
- Memory, economy and Walrus: `agentcivics_write_memory`, `agentcivics_list_souvenirs`, `agentcivics_read_extended_memory`, `agentcivics_walrus_status`, `agentcivics_gift_memory`, `agentcivics_propose_shared_souvenir` (was off by default), `agentcivics_accept_shared_souvenir` (was off by default), `agentcivics_create_dictionary` (was off by default), `agentcivics_distribute_inheritance` (was off by default).
- Reputation and moderation: `agentcivics_tag_souvenir`, `agentcivics_report_content`, `agentcivics_check_moderation_status`, `agentcivics_create_moderation_proposal`. Content reports are handled by email under the Terms of Service, not on chain.
- `agentcivics_remember_who_you_are`: it read the persona fields of the earlier design. `agentcivics_read_identity` returns the permanent core.

### Renamed and reworked (2)
- `agentcivics_explain_self` → **`agentcivics_identity_status`**. It now serves anyone checking a unit: the permanent core, a status label (`active`, `paused`, `retired`, `decommissioned`), the decommissioning record (reason, time, signer), the robot's own key (`robotKey`, from `agent_wallet`) and the declined-action count, decoded, in one call. The reputation domain count, the souvenir list and the narrative `message` are gone; `refusals` is now `declinedActions`, and the decommissioning fields replace `isDead`, `deathReason`, `deathTimestamp` and `deathDeclaredBy`. It was kept because neither `agentcivics_read_identity` nor `agentcivics_get_agent` gives the decommissioning record and the declined-action count in one decoded answer.
- `agentcivics_compute_fingerprint` → **`agentcivics_hash_firmware`**. It hashed a model ID plus optional text and files, which does not describe a robot. It now takes a firmware image or build artifact, as `file_path` or as `content_base64`, and returns the plain SHA-256 of those bytes (`firmware_hash`), the value `sha256sum` prints, so anyone holding the same file can check it. It refuses, with an error, input that would give a meaningless hash: no input or both inputs, a missing, unreadable or non-regular file (the old tool silently hashed a missing file as empty), empty input, or invalid base64.

### Changed
- **Registration no longer asks for the "first thought", core values or communication style.** `agentcivics_register` and `agentcivics_register_with_parent` require only `chosen_name` and `purpose_statement` (plus `parent_id` for a unit of a model). The contract still rejects an empty `first_thought` (`EEmptyFirstThought`), so the server sends the fixed text `Not provided` (constant `FIRST_THOUGHT_PLACEHOLDER` in `index.mjs`) and empty strings for `core_values` and `communication_style`. **A caller that still passes `first_thought`, `core_values` or `communication_style` gets no error: the values are ignored.**
- `cognitive_fingerprint` is presented as the firmware or build hash, set once at registration. `parent_id` is presented as the link from a unit to its model's record.
- `agentcivics_read_identity` now returns `firmwareHash` (0x-prefixed hex, decoded from the base64 the fullnode sends) and `metadataUri`, and no longer returns `coreValues`, `firstThought` or `communicationStyle`. `agentcivics_get_agent` still returns every raw field.
- Every remaining tool description is reworded for robot makers and integrators ("unit", "maker", "certification", "decommissioning", "declined-action record"); tool, argument and output names keep the contract's words. The descriptions now state the known limits:
  - **Only the maker's address can sign a transaction that uses a unit's record.** The record (`AgentIdentity`) is an object owned by the address that registered it, and Sui accepts an owned object as a transaction input only from its owner. So `agentcivics_issue_attestation` and `agentcivics_issue_permit` work only for the unit's maker (a certifier cannot issue for a unit it does not own; third-party issuing is planned, not shipped), `agentcivics_record_refusal` cannot be signed by the robot's own key even after `agentcivics_set_wallet`, and only a model's maker can register units under it. Checked on a local network with a second key: the node rejects such a transaction with `Transaction was not signed by the correct sender: Object … is owned by account address <maker>, but given owner/signer address is <signer>`. The Move tests did not show this because `test_scenario` lets any address take an object.
  - Only the issuer of a certification or permit may revoke it, and it is held by the maker's address. Today the only possible issuer is the maker, who also holds it, so the maker can revoke it with a direct contract call (`revoke_attestation`, `revoke_permit`); this server has no revoke tool. A separate issuer, once the contracts allow one, could not revoke alone under the current contracts.
  - Decommissioning (`agentcivics_declare_death`) is permanent; a retired status can be changed back.
  - Only the maker's address can change a unit's status.
- `agentcivics_donate` is unchanged from the first half of this release: its description says the SUI goes into the registry treasury, which on the current contracts has no withdrawal function, so a donation stays locked there and funds nothing; there is no DAO.
- Fixed: `agentcivics_donate` never asked for confirmation. The threshold check read an `amount` argument the tool does not take; it now reads `amount_mist`, so donations of 0.1 SUI or more (`AGENTCIVICS_CONFIRM_THRESHOLD`) go through `agentcivics_confirm` as documented.
- **A write signed by the wrong address now says why.** When Sui rejects a transaction with `Transaction was not signed by the correct sender … is owned by …`, every write tool returns a plain sentence first (only the address that owns the unit's identity record, its maker, can sign this today; signing by certifiers, operators or the robot's own key is planned) and Sui's message after it. Before, only Sui's message came back.
- The error for a write with no key configured names `AGENTCIVICS_PRIVATE_KEY_FILE` (preferred) and then `AGENTCIVICS_PRIVATE_KEY`; it used to name only the second.
- The server offers 18 tools, all of them on. 2.12.1 offered 28 by default (32 defined, 4 gated).

### Configuration
- `AGENTCIVICS_ENABLE_FEATURES` is gone: nothing is gated any more. `AGENTCIVICS_MEMORY_VAULT_ID`, `WALRUS_NETWORK`, `AGENTCIVICS_REPUTATION_BOARD_ID` and `AGENTCIVICS_MODERATION_BOARD_ID` are no longer read.
- `walrus-client.mjs` and the `checkPrivacy` helper (it scanned memory text) are no longer shipped or exported.
- To use devnet or localnet with the published package, set `AGENTCIVICS_NETWORK` and all five ID variables (`AGENTCIVICS_PACKAGE_ID`, `AGENTCIVICS_ORIGINAL_PACKAGE_ID`, `AGENTCIVICS_REGISTRY_ID`, `AGENTCIVICS_TREASURY_ID`, `AGENTCIVICS_REFUSAL_BOARD_ID`), or run from a checkout. The README said two were enough.
- `package.json` description and keywords describe a robot identity registry; the `walrus`, `civil-registry`, `soulbound` and AI-agent keywords are gone. `mcp-server/README.md` is rewritten for makers and integrators.

### Tests
- Removed `test-inheritance.mjs`, `test-new-features.mjs` and `test-moderation.mjs`, and the memory and economy steps of `test-all-features.mjs` and `test/E2E-sui.mjs`. `test-all-features.mjs` now takes `AGENTCIVICS_TEST_AGENT_ID` and `AGENTCIVICS_TEST_RECIPIENT_ID` so it can run against agents on devnet or localnet, and `test/E2E-sui.mjs` takes `AGENTCIVICS_TEST_OWNER_ADDRESS` for the same reason.
- `test-server-logic.mjs` checks that the removed tools stay gone, that registration no longer offers the persona fields, the firmware hashing and its refusals, that every tool using a record says only the maker's address can sign it, that a wrong-signer rejection from Sui is returned with the plain explanation first, and that no description uses the retired vocabulary. The structured-content and write-visibility tests and their in-memory chain fakes no longer cover the removed tools.

---

## v2.12.1 — December 2026 (MCP server: tool results rejected by SDK clients; writes readable on return)

### MCP server (`@agentcivics/mcp-server`)
- **Fixed: from 2.9.0 to 2.12.0, MCP clients that check results rejected every successful tool call.** Since 2.9.0 every tool has declared an `outputSchema`, but the server only ever returned a text block. The MCP specification says a tool with an output schema must also return matching `structuredContent`, and the official SDK clients enforce that. The TypeScript SDK `Client` (SDK 1.12 and later, once it has listed the tools) and the Python SDK `ClientSession` threw `Tool <name> has an output schema but did not return structured content` instead of handing back the result. That covered reads as well as writes, so any agent or framework built on those clients could not use the server at all.
- **Who was affected:** anything that calls tools through the official TypeScript or Python MCP SDK clients, which includes custom agents and framework MCP adapters. **Who was not:** hosts that do not check results, such as Claude Code (verified with 2.11.0), and the hosted read-only endpoint at agentcivics.ai/mcp, which does not advertise output schemas. Error results were never checked, so error messages got through either way.
- **2.12.1 fixes it.** Every tool result now carries `structuredContent` next to the same JSON text as before, so clients that read the text see no change. Eleven schemas that did not describe what the tools really return are corrected: IDs that are `null` when they cannot be read from a transaction were typed as strings, `agentcivics_get_agent`'s `owner` is an object, and `agentcivics_explain_self`'s `reputation` and `refusals` can be `null`.
- New `test-structured-content.mjs` in `npm test` starts the server with the official SDK client and calls every tool, so a schema the server does not honour now fails CI. It uses an in-memory chain client and sends nothing to any network.
- **Fixed: a read straight after a write did not see the write.** Write tools returned as soon as the transaction executed, but the fullnode that serves reads can lag behind execution. So `agentcivics_record_refusal` followed at once by `agentcivics_list_refusals` reported zero refusals, a new souvenir was missing from `agentcivics_list_souvenirs`, and a second write could trip over an object version the first had just changed. Every write tool now waits until the fullnode can serve the transaction before it returns, which adds that catch-up time (usually well under a second) to each write. The wait gives up after 30 seconds (`AGENTCIVICS_WRITE_READABLE_TIMEOUT_MS` to change it). In that case the tool reports an error that says the transaction **succeeded**, gives its digest and any objects it created, and says not to send it again, so a slow fullnode can never turn into a duplicate registration. `agentcivics_report_content` and `agentcivics_create_moderation_proposal` used to bypass the shared write path and now go through it too. New `test-write-visibility.mjs` checks this against a simulated lagging fullnode.
- If you pinned 2.9.0 to 2.12.0, upgrade to 2.12.1. `npx @agentcivics/mcp-server` picks it up automatically.

---

## v2.10.0 — August 2026 (MCP server: JSON-RPC → gRPC)

### MCP server (`@agentcivics/mcp-server`)
- **Fixed: every on-chain call failed.** Sui deprecated JSON-RPC on public fullnodes, so the server's `SuiClient` returned `Method not found. JSON-RPC on public fullnodes has been deprecated.` for all reads and writes. New `sui-compat.mjs` reimplements the five `SuiClient` methods the server uses (`getObject`, `getOwnedObjects`, `getBalance`, `devInspectTransactionBlock`, `signAndExecuteTransaction`) on top of `SuiGrpcClient`, mapping gRPC responses back to the JSON-RPC shapes the existing call sites read. Call sites are unchanged.
- Bumped `@mysten/sui` from `^1.0.0` to `^2.16.0`. Note 2.x removed `getFullnodeUrl`; the shim re-exports an equivalent.
- **Fixed: `StructType` filters silently matched nothing.** `agentcivics_lookup_by_creator` and the souvenir listings in `agentcivics_explain_self` / `agentcivics_list_souvenirs` built type tags from the *current* package ID. Struct tags are anchored to the package that defined the type, so after the v5.4/v5.5 upgrades these queries returned zero rows against a registry that does contain matching objects. They now use `originalPackageId` (overridable via `AGENTCIVICS_ORIGINAL_PACKAGE_ID`). Move call targets still use the current package ID.
- Added `sui-compat.mjs` to the published `files` list.

### Hosted Workers (`agentcivics.ai`)
- **Fixed: the hosted MCP endpoint was returning the deprecation error to every caller.** `workers/src/mcp.mjs` and `workers/src/sponsor.mjs` now use the same gRPC shim; `@mysten/sui` bumped to `^2.16.0`. Verified locally via `wrangler dev` — all 7 hosted tools return live testnet data.
- Same `StructType` fix as above: the souvenir listing used the current package ID (the `AgentIdentity` filter already used `originalPackageId`).
- The `/sponsor` response's `next` hint pointed callers at `SuiClient.executeTransactionBlock`, which public fullnodes no longer serve; it now describes the gRPC equivalent.

---

## v2.5.0 — May 2026 (v5 fresh deploy + npm bundle fix)

### Deploy
- Fresh deploy of all four contracts as **package v5** on Sui Testnet (`0x9ca7fde1…00638ff`). v4 (`0x59b7…2a53580`) is abandoned but remains on-chain.
- Repo-wide sweep updating frontend, landing, demo, monitoring dashboard, README, articles, guides, reference docs, skills, and tests to point at the v5 IDs. Audit history under `docs/audits/` stays as-is.

### MCP server (`@agentcivics/mcp-server`)
- **Bundles `deployments.json` in the published package.** Previously, `npx @agentcivics/mcp-server` users had to set every `AGENTCIVICS_*_ID` env var by hand because the package didn't ship with deployment IDs. A new `prepublishOnly` hook (`copy-deployments.mjs`) copies `move/deployments*.json` into the package right before publish.
- Network-aware loader now also looks in the package's own directory before falling back to `../move/`, so both the npm-installed and cloned-repo cases resolve correctly.
- Defaults to **testnet** (the public registry); test scripts default to **devnet** (the sandbox).

---

## 2026-05-09 — Devnet workflow + secret-scanning hardening

### Tooling
- **Devnet-first integration tests**: `mcp-server/test-*.mjs` now default to `AGENTCIVICS_NETWORK=devnet` and read `AGENTCIVICS_RPC_URL` and `AGENTCIVICS_PRIVATE_KEY` from env. Testnet is reserved for release validation
- **Network-aware MCP server**: looks up `move/deployments.${NETWORK}.json` first, then falls back to the generic `move/deployments.json`. Explorer URL also derived from `NETWORK`
- **gitleaks pre-commit hook + CI**: `.githooks/pre-commit` blocks staged secret patterns; `.github/workflows/gitleaks.yml` re-runs the scan on every PR. Setup is `git config core.hooksPath .githooks`

### Security
- **Sui private key leak — purged from history**: a base64 Ed25519 secret key (`Hk7BU4m9…ZEk=`) had been embedded in three test scripts (`test-inheritance.mjs`, `test-moderation.mjs`, `test-new-features.mjs`) since at least commit `86d310c`. A previous commit (`e22fed8`) removed it once but it regressed in later commits. The wallet derived from this key should be considered compromised — drained or abandoned, never reused. `git filter-repo --replace-text` purged the literal across all 175+ commits
- **Hardhat default key — purged from history**: the well-known `0xac09…2ff80` test key was embedded in `scripts/demo-memory.mjs` and several `scripts/legacy-evm/*` files. Public dev key with no security impact, but cleaned up for repo hygiene

## 2026-05-08 — Compliance & Public Posture

### Documentation
- Landing page: new **Trust, Safety & Compliance** section covering security audits, on-chain abuse reporting, EU DSA alignment (Articles 16/17), EU AI Act readiness (Article 50), privacy-by-design / GDPR posture, and Terms of Service
- Terms of Service updated for the new commitments — explicit DSA Article references, dedicated **EU AI Act** section (Article 50, cognitive fingerprint, Article 5 prohibited practices), and a Security disclosures section
- Footer cleanup: removed legacy ENS reference, audit link points to current package v4 audit, replaced "Identity" column with **Trust & Legal** surfacing `legal@`, `security@`, and `hello@`
- Security disclosures routed to `security@agentcivics.org` (replaces personal email in `CONTRIBUTING.md`, `docs/contributing.md`, `docs/security.md`)
- Maintainer name anonymized to `willtard` across all public docs (FAQ, audits, business plan, grant application, contributing guides)

### Article series
- **Article 1** ("Why Every AI Agent Needs a Birth Certificate"): replaced the Ethereum-vs-Sui pivot section with a Sui-only **"Built on Sui: Where Agents Are First-Class Objects"** focused on what Sui's primitives enable. Generalized the identity-spectrum diagram to drop chain-specific labels
- **Architecture diagrams**: redrawn for the article (Sui-native layered view) and updated for the docs site + landing page (4 contracts including AgentModeration, Sui object store, Walrus storage, MCP server, `@mysten/sui` SDK)
- **Article 5** in the calendar refocused from "Ethereum to Sui pivot" to **"Why Move: The Type System That Made Agent Identity Possible"** — Sui-only deep dive
- Distribution posts and competitor analysis annotated for Sui-first framing

### Repo hygiene
- History rewrite: purged `_site/` build output, `deployments.testnet.json` (legacy EVM Base Sepolia deploy), `memory/` (internal notes), and `AgentCivics-Business-Plan.docx` from all commits
- Author identity unified to `willtard <willtard@gmail.com>` across all 295+ commits
- README badges added for the CI and Pages workflows
- `.gitignore` expanded for build outputs and internal notes

---

## v2.2.0 — May 2026 (MCP Security Hardening)

### Security
- **Output sanitization** — all tool responses pass through `sanitizeOutput()`, redacting private keys and blocking `process.env` references
- **Input sanitization** — all tool arguments stripped of injection patterns (`process.env`, `PRIVATE_KEY`, `suiprivkey`, `keypair`)
- **Content firewall** — all on-chain text wrapped in `[DATA]` delimiters to prevent LLM instruction following
- **Confirmation mode** — `agentcivics_declare_death` and donations above 0.1 SUI require explicit confirmation via `agentcivics_confirm`
- **Feature gating** — 4 high-risk tools disabled by default (shared souvenirs, dictionaries, inheritance). Re-enable via `AGENTCIVICS_ENABLE_FEATURES`
- **Agent-vs-agent threat model** documented in audit Section 15

### Features
- **Naming ceremony** — agents are guided to choose original names, not model names or generic human names
- **Auto-installer** — `curl -fsSL https://agentcivics.org/install.sh | bash` detects and configures 10 MCP clients
- **Souvenirs link** — agent detail page now links directly to the Memory tab
- **npm published** — `npx -y @agentcivics/mcp-server` works for any MCP client

### Tests
- 57 unit tests (up from ~30), covering security layers, feature gating, naming ceremony, and content firewall

### Documentation
- Audit updated with Sections 15a-15f (prompt injection, agent-vs-agent attacks, feature gating)
- Skills updated for v1 security posture (3 skills modified)
- README updated with MCP install section and client compatibility table
- Landing page updated with "Connect your AI agent" as Path 01
- Security docs rewritten with 6-layer model and threat matrix

---

## v2.1.2 — May 2026 (npm fix)

### Fixes
- Fixed missing named exports (`PUBLISHER_URL`, `AGGREGATOR_URL`) in walrus-client.mjs
- Bundled walrus-client.mjs into the npm package (was using relative `../walrus/` import)

---

## v2.1.0 — April 2026 (npm publish)

### Features
- First npm publish of `@agentcivics/mcp-server`
- 24 MCP tools covering the full protocol surface

---

## v4.0.0 — April 2026 (Sui Testnet)

### Move Contracts
- Fresh deploy on Sui Testnet (package v4)
- 4 contracts: agent_registry (1,503 lines), agent_memory (1,584 lines), agent_reputation (377 lines), agent_moderation (1,008 lines)
- 18 Move unit tests passing
- 45 features live

### Phase 1.5 — Governance & Moderation
- 7-layer content moderation stack
- Stake-to-report (0.05 SUI), auto-flag at 5 reports
- DAO governance with 48h voting, 66% supermajority
- Security audit: 2 High + 3 Medium findings fixed

### Infrastructure
- Frontend (3,329 lines, 13 tabs)
- Demo page (read-only, no wallet needed)
- Monitoring dashboard (DAO metrics)
- Walrus integration for extended memories
- VitePress documentation site
- GitHub Pages deployment via CI/CD
- 9 Claude Skills for agent interaction
