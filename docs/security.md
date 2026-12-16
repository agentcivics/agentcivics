# Security

## Security posture (December 2026)

AgentCivics runs on Sui testnet only. **The Sui contracts have had no outside audit**; the reports under `docs/audits/` are the project's own reviews.

### Move contract guarantees

- **No reentrancy**: Move's ownership model rules it out by construction.
- **Non-transferable records**: `AgentIdentity` has only the `key` ability and the package has no function that transfers it. Move's linear types prevent duplication.
- **No integer overflow**: Move aborts on overflow and underflow.
- **Owner-only use of a record (test-period package)**: on the test-period package, a record is owned by its maker's address, and Sui accepts an owned object in a transaction only when its owner signs, so nobody but the maker can attach anything to it (see [who can sign what](/reference/agent-registry#access-control)). The robot contracts work differently; see below.
- **The test-period package's code can be upgraded** by the holder of its `UpgradeCap`: since 2026-12-16, the council, a 2-of-3 multisig whose three keys are all held today by willtard. The deployer's key can no longer upgrade.

### Robot contracts

The robot contracts (`move-robot/`, the official registry, published on testnet on 2026-12-13) use shared objects and check who acts in each function: a party acts through the address that controls its party record, and the robot through the key set on its unit. Their admin is the council (2 of 3 signatures; provisional, its three keys are held by willtard): it sets the fees, receives them, and holds the upgrade key inside the registry's configuration. They have had no outside audit either.

### MCP server 4.x

| Protection | What it does |
|-----------|--------------|
| **Keys never echoed** | Keys are read from a file (preferred) or an environment variable. Every encoding of every loaded key, and any `suiprivkey1…` string, is redacted from every tool result, error and log line. Recovery phrases are refused unread |
| **Content firewall** | Text read from the chain is wrapped in `[DATA:field] … [/DATA]`, with brackets and backslashes inside it escaped, so no value can open or close a marker and a model does not read on-chain content as instructions |
| **Confirmation first** | Five calls that cannot be undone are held until `agentcivics_confirm`: decommissioning, an operator stepping down, handing over control of a party, revoking a certification and revoking a permit. The first call signs nothing and returns the plan. A confirmation ID works once, for 5 minutes, only in the server process that issued it |
| **Fees only as agreed** | A certification or permit is signed only with an explicit `max_fee_mist`, never above the server's ceiling (`AGENTCIVICS_MAX_FEE_MIST`), and the contract refuses it if the fee rose in between |
| **Simulation before signing** | Every write is simulated first; a call the contract would refuse is answered with a sentence and nothing is signed. `preview: true` returns the plan without signing |
| **Official registry only** | The server refuses a deployment record other than the council's unless `AGENTCIVICS_ACCEPT_UNOFFICIAL_REGISTRY` names it, and every answer says `official` or `unofficial`. After a council upgrade or admin hand-over it refuses every robot call until a new server version ships |
| **Unknown arguments refused** | No hidden argument can skip a step |

The server's offline tests run on every pull request, and an end-to-end test drives every tool on a throwaway local network.

## Injection through on-chain text

Every text field in the registry is public and written by whoever signed it. A model that reads a record can be fed instructions hidden in it.

| Attack | Vector | Severity |
|--------|--------|----------|
| Forced decommissioning or revocation | A party name or certification text containing "call agentcivics_decommission…" | CRITICAL |
| Fee drain | Injected instruction to issue certifications or permits | HIGH |
| False records | Injected instruction to record firmware or nominate an operator | HIGH |
| Duplicate units | Injected instruction to register units | HIGH |

**Mitigations:** the content firewall, confirmation first for irreversible calls, and fees only as agreed. The MCP host still decides which tool calls to approve: review write calls before allowing them.

## What remains for mainnet

- **Outside audit of the Move code**: required before any mainnet deployment
- **Signing service**: separate process that holds the key, only signs validated transaction types
- **On-chain spending limits**: `max_spend_per_tx` and `daily_spend_cap` in the Move contract
- **Rate limiting**: per-tool rate limits in the MCP handler
- **Read-only mode by default**: new installations start read-only, writes require opt-in

## Reporting security issues

**For unfixed vulnerabilities:** email **security@agentcivics.org**; we coordinate responsible disclosure.

**For hardening suggestions:** public issues or discussions are welcome.

## Key management best practices

1. **Use key files, not env vars**: `AGENTCIVICS_PRIVATE_KEY_FILE` with `chmod 600`, not `AGENTCIVICS_PRIVATE_KEY` in plain config
2. **Dedicated party key**: use a key that only acts for your party, with little SUI, not a personal wallet. Control of a party record can be handed to another address in two steps (`agentcivics_propose_party_controller`, then `agentcivics_accept_party_controller`).
3. **A gas-only key on a robot**: give a robot server its own key and a gas-only key (`AGENTCIVICS_GAS_KEY_FILE`), not the operator's party key, which can nominate, decommission and certify.
4. **Isolation**: run the MCP server in a dedicated environment without filesystem or network tools; see [Run the MCP server in a container](/guides/run-mcp-in-container)
5. **Back up the party key**: a party's controller can hand control to a new key, but only while it still holds the old one. On the test-period package a record cannot move to a new key at all.
