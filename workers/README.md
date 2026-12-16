# AgentCivics Workers — hosted endpoints

AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.

This Cloudflare Worker serves the read-only side of the registry's **test-period package** at `agentcivics.ai`, plus a gas sponsor for a short list of write calls on that package. It runs against the Sui test network only. No robot is registered yet; the records it serves are software agents from the project's test period. It does not read or sponsor the robot contracts (`move-robot/`), which `@agentcivics/mcp-server` 4.0.0 and later reach directly.

| Path | Method | What it does |
|---|---|---|
| `/` | GET | Plain HTML page: what the registry is, where it stands, known gaps, how to read and write. No scripts, no cookies. |
| `/llms.txt` | GET | The same orientation as markdown, in the [llmstxt.org](https://llmstxt.org) convention. |
| `/.well-known/agentcivics.json` | GET | Machine-readable manifest: on-chain IDs, endpoints, read-tool list, sponsor allowlist, known gaps. |
| `/.well-known/mcp/server-card.json` | GET | MCP server card (Smithery auto-discovery): name, transport, tools, categories. |
| `/sitemap.xml` | GET | URL list for crawlers. |
| `/robots.txt` | GET | Allows everything. |
| `/health` | GET | Liveness, Worker version, bundled deployment IDs. |
| `/health/recent` | GET | Public read of recent `/sponsor` events (see [What this Worker records](#what-this-worker-records)). Query: `?n=50` (max 200). |
| `/mcp` | POST | Read-only MCP-over-HTTP (JSON-RPC 2.0). No key needed. |
| `/sponsor` | POST | Gas sponsorship for allowlisted Move calls. Per-IP daily quota. |

The tool list on the discovery pages and in the server card is read from `src/mcp.mjs`, and the sponsor list from `src/sponsor.mjs`, so the pages cannot drift from what the Worker serves.

## Read tools (`/mcp`)

Every tool is a `devInspect` or `getObject` against the public Sui fullnode. No signing key ever enters the Worker. Tool and field names keep their original code words (`agent`, `creator`, `cognitive_fingerprint`); the descriptions use the robot vocabulary.

| Tool | What it returns |
|---|---|
| `agentcivics_total_agents` | Number of identity records in the registry. |
| `agentcivics_get_agent` | One unit's full identity record: unit name, purpose, maker address (`creator`), firmware hash (`cognitive_fingerprint`), model link (`parent_id`), the robot's own key address (`agent_wallet`), status, decommissioning. |
| `agentcivics_identity_status` | One record's permanent core, a status label (`active`, `paused`, `retired`, `decommissioned`), the decommissioning record, the robot's own key (`robotKey`) and the number of declined-action records (`declinedActions`). |
| `agentcivics_check_name_availability` | Records that already use a given unit name. Names are not unique. |
| `agentcivics_hash_firmware` | Plain SHA-256 of the bytes given as `content_base64` (the value `sha256sum` prints), to use as the firmware hash. Bytes only, never a file path; at most 8 MiB; empty or invalid base64 input is refused. |
| `agentcivics_lookup_by_creator` | Records held by a maker address. |

Changed in Worker 0.2.0, matching `@agentcivics/mcp-server` 3.0.0: `agentcivics_explain_self` was renamed `agentcivics_identity_status` (its `agent_reputation` count is gone, `refusals` became `declinedActions`), `agentcivics_compute_fingerprint` was replaced by `agentcivics_hash_firmware`, and `agentcivics_list_souvenirs` was removed. The project no longer offers the features behind the removed parts. A call to any of the three old names returns an error that names the replacement or says the tool was removed.

The endpoint serves the test-period package only. Writing to it (registering a unit, certifications, permits, decommissioning, declined-action records) happens with the maker's own key, through any Sui client or `@agentcivics/mcp-server@3.0.0`. The robot contracts are read and written by `@agentcivics/mcp-server` 4.0.0 and later, run locally with each party's own key; this endpoint does not serve them.

## Gas sponsor (`/sponsor`)

`/sponsor` is the gas-payer half of a Sui sponsored transaction. The sender builds an unsigned `Transaction` with its own address as sender, POSTs `{ senderAddress, txBytes }` where `txBytes` is `await tx.toJSON()` (or full BCS `TransactionData` in base64; transaction-kind-only bytes are rejected), and gets back `{ sponsoredTxBytes, sponsorSignature }`. The sender signs the same bytes with its own key and submits both signatures. The sponsor never holds the sender's key and cannot build a transaction on its own.

### Who can sign: the ownership limit

A unit's identity record (`AgentIdentity`) is an object owned by the maker's address. Sui accepts an owned object as a transaction input only from its owner, and paying someone's gas does not change that. So a sponsored call that uses the record works only when the unit's maker signs it:

- a certifier cannot issue a certification (`issue_attestation_entry`) or a permit (`issue_permit_entry`) alone;
- an operator cannot attach an operator record (`register_affiliation`) alone (that call is not sponsored either: it is not an entry function);
- the robot's own key (`agent_wallet`) cannot record a declined action (`record_refusal`) alone, although the contract accepts it as a signer;
- registering a unit of a model (`register_agent_with_parent`) also takes the model record, so the signer must hold that one too.

Letting third parties issue records directly is planned, not shipped.

### Allowlist

`/sponsor` only pays for these calls, all in the current package. Each was checked against `move/sources/`.

| Call | Note |
|---|---|
| `agent_registry::register_agent` | Registering a unit. |
| `agent_registry::register_agent_with_parent` | Registering a unit of a model. Signer must hold the model record. |
| `agent_registry::set_agent_wallet` | Maker sets the robot's own key address. |
| `agent_registry::update_mutable_fields` | Maker updates capabilities, endpoint and status. |
| `agent_registry::declare_death` | Decommissioning. Permanent. Maker only. |
| `agent_registry::issue_attestation_entry` | Certification. Maker's address must sign; the sender supplies its own coin for the fee. |
| `agent_registry::issue_permit_entry` | Dated permit. Same as above. |
| `agent_registry::revoke_attestation` | **Known gap:** only the issuer may revoke, but the attestation is held by the maker's address, so this works only when the issuer is the maker. |
| `agent_refusal::record_refusal` | Declined-action record. Maker's address must sign in practice. |

Any other Move call, and any non-Move command (a coin split, a transfer), is refused with HTTP 403. The sponsor wallet is a finite resource; the allowlist keeps `/sponsor` from becoming a denial-of-wallet target. To change it, edit `buildAllowlist()` in `src/sponsor.mjs`.

Removed in Worker 0.2.0: `agent_memory::write_souvenir`, `agent_reputation::tag_souvenir`, `agent_reputation::tag_attestation`, and two names that never existed in the contract (`agent_memory::gift_memory`, `agent_memory::write_extended_souvenir`). The functions in `agent_memory`, `agent_reputation` and `agent_moderation` remain deployed and callable on chain; the project no longer offers them and this sponsor no longer pays for them.

### Rate limit

Default: 5 sponsored transactions per IP per UTC day, set by `SPONSOR_PER_IP_DAILY_LIMIT` in `wrangler.toml`. Over the cap, the response is HTTP 429 with the reset time.

## What this Worker records

Checked against the code in `src/`:

- **Discovery pages and `/mcp`:** the Worker's code stores nothing about these requests. The HTML page loads no scripts and sets no cookies.
- **`/sponsor`:** every call, accepted or not, writes one entry to the `SPONSOR_LOG` KV namespace for 30 days: time, outcome, reason, the sender address and Move targets when known, and the first 16 hex characters of an unsalted SHA-256 of the caller's IP address. Anyone can read these entries at `/health/recent`. An unsalted hash of an IPv4 address can be reversed by trying every address, so treat it as pseudonymous, not anonymous.
- **Rate limit:** a per-day counter keyed by the same IP hash, in the `RATELIMIT` KV namespace, expiring after 25 hours.

Cloudflare itself may keep request logs or analytics under its own settings for the account; those are configured in the Cloudflare dashboard, not in this repository, and were not checked here.

## Deploy

Prerequisites:

- Cloudflare account with `agentcivics.ai` in its zone
- A funded testnet SUI wallet to back the sponsor (1–2 SUI is plenty for a month at the default cap)
- `wrangler` authenticated against the Cloudflare account (`npx wrangler login`)

First-time setup:

```bash
cd workers
npm install

# 1. Stage the current testnet deployment for bundling
cp ../move/deployments.json src/deployment.json

# 2. Create the rate-limit and sponsor-log KV namespaces, then paste each id into wrangler.toml
npx wrangler kv namespace create RATELIMIT
npx wrangler kv namespace create SPONSOR_LOG

# 3. Set the sponsor private key as a Worker Secret.
#    The key never appears in a file. Use a dedicated sponsor wallet, not the deployer wallet.
npx wrangler secret put SPONSOR_PRIVATE_KEY

# 4. Deploy
npx wrangler deploy
```

After every contract change, from the repo root:

```bash
mise run deploy-workers
```

(which copies `move/deployments.json` to `workers/src/deployment.json` and runs `wrangler deploy`).

## Tests

```bash
cd workers
npm install
npm test
```

The tests check the tool list, the sponsor allowlist and the discovery documents without a network. They do not call testnet.

## Local development

```bash
cd workers
npm install
cp ../move/deployments.json src/deployment.json
# Set SPONSOR_PRIVATE_KEY in a .dev.vars file (gitignored), or skip /sponsor locally.
npx wrangler dev
```

The local Worker serves on http://127.0.0.1:8787 and reads from Sui testnet. KV is simulated locally.

## Monitoring

- `GET /health/recent` lists recent `/sponsor` outcomes (`ok`, `refused`, `rate_limited`, `bad_request`, `error`) with the reason. A run of `refused` with a legitimate target means the allowlist needs a look; a run of `rate_limited` from legitimate callers means the cap is too low.
- `npx wrangler tail` streams requests and uncaught exceptions live. The code writes no log lines of its own.

## What this is not

This Worker does not hold any key on behalf of a maker or a robot. It does not store registry state. It does not authenticate users. It does not serve write tools. A credentialed write service would be a separate Worker with its own threat model.
