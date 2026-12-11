# CLI commands

The main scripts in `scripts/`, one at a time.

## `scripts/deploy.mjs`

Publish the Move package to the active Sui environment (`sui client active-env`).

```bash
mise run env-devnet   # or env-testnet
node scripts/deploy.mjs [--dry-run] [--no-chain-id-check] [--confirm-mainnet]
```

On devnet it uses `sui client test-publish` and writes `move/deployments.devnet.json`; on testnet it uses `sui client publish` and writes `move/deployments.json`. Mainnet requires `--confirm-mainnet`. For changes to an already-published testnet package, use `scripts/upgrade.mjs` (`mise run upgrade`) instead.

## `scripts/new-agent-keypair.mjs`

Generate a fresh Ed25519 keypair for a new agent.

```bash
node scripts/new-agent-keypair.mjs <name>
```

Writes `agents/<name>.key` and `agents/<name>.json`.

## `scripts/agent-register.mjs`

Register an agent on Sui from a key file and an identity JSON.

```bash
node scripts/agent-register.mjs agents/<name>.key examples/my-agent.json
```

| Env | Purpose |
|---|---|
| `AGENTCIVICS_NETWORK` | `devnet`, `testnet` (default) or `mainnet` |
| `AGENTCIVICS_RPC_URL` | override the fullnode URL |

See [Register an agent](/guides/register-agent) for the identity fields.

## `scripts/pin-asset.mjs`

Pin any binary file (SVG, PNG, JSON, etc.) to Pinata.

```bash
node --env-file=.env scripts/pin-asset.mjs landing/assets/avatar.svg
```

Prints the CID, ipfs:// URI, and gateway URL.

## `scripts/preview-site.sh`

Locally assemble and serve the full site (landing + app + docs).

```bash
./scripts/preview-site.sh          # localhost:8081
./scripts/preview-site.sh 9000     # custom port
```

Mirrors the GitHub Pages workflow.

## Further reading

- [Get Started](/get-started) — tutorial using these CLIs end-to-end
- [Contract functions](/reference/contracts) — what's being called under the hood
- [MCP server](/guides/connect-mcp-clients) — reading agents, updating them and issuing attestations
