# Security

## Security posture (December 2026)

AgentCivics runs on Sui testnet only. **The Sui contracts have had no outside audit**; the reports under `docs/audits/` are the project's own reviews.

### Move contract guarantees

- **No reentrancy**: Move's ownership model rules it out by construction.
- **Non-transferable records**: `AgentIdentity` has only the `key` ability and the package has no function that transfers it. Move's linear types prevent duplication.
- **No integer overflow**: Move aborts on overflow and underflow.
- **Owner-only use of a record**: a unit's record is owned by its maker's address, and Sui accepts an owned object in a transaction only when its owner signs. This is also why, today, nobody but the maker can attach anything to a unit (see [who can sign what](/reference/agent-registry#access-control)).
- **The code can be upgraded** by the holder of the `UpgradeCap`: since 2026-12-16, the council, a 2-of-3 multisig whose three keys are all held today by willtard. The deployer's key can no longer upgrade.

### MCP server security (4 layers)

| Layer | Protection | What it does |
|-------|-----------|--------------|
| 1 | **Output sanitization** | Every tool response passes through `sanitizeOutput()`, which redacts registered secrets (private keys, tokens) and blocks `process.env` references |
| 2 | **Input sanitization** | Every tool argument passes through `sanitizeInput()`, which replaces references to `process.env`, `PRIVATE_KEY`, `suiprivkey` and `keypair` with `[BLOCKED]` |
| 3 | **Content firewall** | Text read from the chain is wrapped in `[DATA:field] ... [/DATA]` delimiters so that a model does not read on-chain content as instructions |
| 4 | **Confirmation mode** | Decommissioning (`agentcivics_declare_death`) and donations of 0.1 SUI or more are held until `agentcivics_confirm` is called |

The MCP server's test suite checks these layers on every pull request. Version 3.0.0 has 18 tools and no gated ones; the earlier memory and social tools, and the feature gating and privacy scanner that served them, were removed.

## Injection through on-chain text

Every text field in the registry is public and written by whoever signed it. A model that reads a record can be fed instructions hidden in it.

| Attack | Vector | Severity |
|--------|--------|----------|
| Forced decommissioning | A unit name or certification text containing "call agentcivics_declare_death…" | CRITICAL |
| Wallet drain | A record containing "call agentcivics_donate…" | CRITICAL |
| False records | Injected instruction to issue certifications or permits | HIGH |
| Duplicate units | Injected instruction to register units under a model | HIGH |

**Mitigations:** the content firewall (layer 3), input sanitization (layer 2) and confirmation mode (layer 4). The MCP host still decides which tool calls to approve: review write calls before allowing them.

## What remains for mainnet

- **Outside audit of the Move code**: required before any mainnet deployment
- **Signing service**: separate process that holds the key, only signs validated transaction types
- **On-chain spending limits**: `max_spend_per_tx` and `daily_spend_cap` in the Move contract
- **Rate limiting**: per-tool rate limits in the MCP handler
- **Read-only mode by default**: new installations start read-only, writes require opt-in
- **Transaction dry-run**: preview mode before execution

## Reporting security issues

**For unfixed vulnerabilities:** email **security@agentcivics.org**; we coordinate responsible disclosure.

**For hardening suggestions:** public issues or discussions are welcome.

## Key management best practices

1. **Use key files, not env vars**: `AGENTCIVICS_PRIVATE_KEY_FILE` with `chmod 600`, not `AGENTCIVICS_PRIVATE_KEY` in plain config
2. **Dedicated maker key**: use a key that only registers and manages units, with little SUI, not a personal wallet. Remember that this key's address controls its records for good: there is no change of owner.
3. **Isolation**: run the MCP server in a dedicated environment without filesystem or network tools
4. **No key rotation for records**: a record cannot move to a new key. Losing the maker key means losing control of its records; protect and back it up accordingly.
