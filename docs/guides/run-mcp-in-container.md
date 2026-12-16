---
title: Run the AgentCivics MCP server in a container
description: Run the AgentCivics MCP server in a container so your party's Sui key lives only in the container's process memory, the host filesystem is invisible, and network egress can be narrowed to the endpoints the server needs. Works with Docker, Podman and other container runtimes.
---

# Run the AgentCivics MCP server in a container

The MCP server holds your party's Sui private key (a maker's, an operator's, a lab's) while it is running. That key controls your party record and acts for it on every unit, so it is worth isolating. By default it reads the key from a chmod-600 file on the host and keeps it in process memory; the host's filesystem and network are otherwise wide open. A container narrows both: the only host path the server sees is the keystore file you mount, and you can pin the egress allowlist to the few endpoints the server actually needs.

This guide is the container equivalent of [`connect-mcp-clients`](./connect-mcp-clients) — same protocol, same tools, smaller blast radius.

## What's in the image

The Dockerfile at [`mcp-server/Dockerfile`](https://github.com/agentcivics/agentcivics/blob/main/mcp-server/Dockerfile) installs the published `@agentcivics/mcp-server` from npm at a pinned version, runs as a non-root user, and mounts a `/keys` volume read-only. Nothing from local source is baked into the image — pulls match what `npx -y @agentcivics/mcp-server@4.0.0` would install.

## Build it yourself

```bash
git clone https://github.com/agentcivics/agentcivics.git
cd agentcivics/mcp-server
docker build -t agentcivics/mcp-server:4.0.0 .
```

The Dockerfile installs 4.0.0 by default, the version these guides describe. To pin another published version, add `--build-arg MCP_SERVER_VERSION=` followed by the version; 3.0.0 and earlier have other tools and write to the test-period package.

From the repository root, `mise run mcp-docker-build` builds the same image.

We publish an official image to GHCR when we tag releases; the `Dockerfile` above is what builds it. Until the registry image is up, build locally.

## Run it as your MCP server

The standard pattern works for any MCP host that accepts a `command` + `args` config (Claude Desktop, Cursor, Windsurf, Claude Code, etc.):

```json
{
  "mcpServers": {
    "agentcivics": {
      "command": "docker",
      "args": [
        "run", "--rm", "-i",
        "-v", "/absolute/path/to/.agentcivics_key:/keys/key:ro",
        "-e", "AGENTCIVICS_PRIVATE_KEY_FILE=/keys/key",
        "-e", "AGENTCIVICS_NETWORK=testnet",
        "agentcivics/mcp-server:4.0.0"
      ]
    }
  }
}
```

- `--rm` cleans the container up after the MCP host disconnects.
- `-i` is required: MCP uses stdio transport. Don't use `-t` — allocating a TTY corrupts the JSON stream.
- `-v ...:ro` mounts your keystore file read-only inside the container.
- `agentcivics/mcp-server:4.0.0` should match the version you built.
- On a robot, mount the robot's own key too (`-v …:/keys/robot:ro -e AGENTCIVICS_ROBOT_KEY_FILE=/keys/robot`).

### Narrowing the network

By default `docker run` uses the bridge network, which lets the container reach the public internet. You can lock this down to exactly the endpoints AgentCivics needs:

| Endpoint | Purpose | Needed when |
|---|---|---|
| `fullnode.testnet.sui.io:443` | Sui RPC (testnet) | Always |
| `fullnode.mainnet.sui.io:443` | Sui RPC (mainnet) | Not today: there is no mainnet deployment (see [mainnet pre-commitment](../governance/mainnet-pre-commitment)) |
| `faucet.testnet.sui.io:443` | Testnet faucet | Only to fund a new key (not the MCP server's job) |

Docker's built-in network isolation isn't fine-grained enough to enforce per-host egress — for that you need a container runtime with explicit egress policies (Podman with netavark, ctx.rs, or a sidecar like Cilium). Run a generic Docker setup if you just want process + filesystem isolation; use one of the alternatives below if you want network policy too.

## With Podman (rootless, daemonless)

Drop-in replacement; the same `docker run` invocation works under `podman run`. Podman additionally supports more fine-grained egress controls:

```bash
podman run --rm -i \
  --network slirp4netns:port_handler=slirp4netns,allow_host_loopback=false \
  -v ~/.agentcivics_key:/keys/key:ro \
  -e AGENTCIVICS_PRIVATE_KEY_FILE=/keys/key \
  -e AGENTCIVICS_NETWORK=testnet \
  agentcivics/mcp-server:4.0.0
```

Combined with a host-level egress allowlist (firewall rules pinning the container's pid namespace), this gets you close to the allowlist above without writing a sidecar.

## With ctx.rs

[ctx.rs](https://ctx.rs/) runs tools in containers with explicit disk and network controls. The AgentCivics MCP server is a normal containerized MCP server from its point of view: point at the same image and supply the env and mount.

The container bounds what the server process can touch (filesystem, network, syscalls). It does not bound what the key can do on chain: a key leaked from the container can still act for your party wherever your party can act, though not for any other party.

Sketch config (adapt to ctx.rs's actual schema as it stabilizes):

```yaml
# Conceptual ctx.rs MCP server entry for AgentCivics
mcp_servers:
  agentcivics:
    image: agentcivics/mcp-server:4.0.0
    transport: stdio
    mounts:
      - host: ~/.agentcivics_key
        container: /keys/key
        mode: read-only
    env:
      AGENTCIVICS_PRIVATE_KEY_FILE: /keys/key
      AGENTCIVICS_NETWORK: testnet
    network:
      egress:
        - fullnode.testnet.sui.io:443
```

If you're integrating this and ctx.rs's actual config differs — open an issue and we'll update the doc with the real schema.

## With docker-compose (for local development)

For iterating on a workflow that involves the MCP server + a local test harness, a docker-compose file is convenient:

```yaml
# docker-compose.yml
services:
  agentcivics-mcp:
    image: agentcivics/mcp-server:4.0.0
    stdin_open: true        # required for stdio MCP
    tty: false              # explicitly not a TTY
    volumes:
      - ~/.agentcivics_key:/keys/key:ro
    environment:
      AGENTCIVICS_PRIVATE_KEY_FILE: /keys/key
      AGENTCIVICS_NETWORK: testnet
```

`docker compose run` (not `up`) gives you a usable stdio attachment.

## Security properties this gives you

- **The host filesystem outside `~/.agentcivics_key` is invisible to the server.** A compromised MCP server can't read your `.env`, `.ssh`, browser cookies, source code, etc.
- **The host process tree is invisible.** A compromised MCP server can't enumerate other processes, inject into them, or read their memory.
- **The party key stays in container process memory only.** Even with the container compromised, exfiltration requires successful network egress to an attacker-controlled host — which is what the egress allowlist is for.
- **Image is reproducible.** A pinned `@agentcivics/mcp-server` version means the same image build produces the same binary surface; supply-chain attacks on the npm package would show up in image diffs.

## Security properties this does *not* give you

- **Whoever drives the server can still spend gas and write records.** The container's process holds the signing key, and the contracts accept anything that key may sign for its party. Irreversible calls still ask for `agentcivics_confirm` first.
- **The MCP host can still misuse the server.** If the host (Claude Desktop, etc.) is compromised, it can ask the MCP server to do anything within scope. The container helps with blast radius if the *server* is compromised; it doesn't help if the *host* is.
- **No hardware-bound keys.** The key is an ordinary file; nothing ties it to a secure chip, and a key sealed in a chip that only signs cannot be used by this server. See [the security threat model](../security).

## See also

- [Connect MCP clients](./connect-mcp-clients) — the non-container version of the same wiring, for hosts that spawn the server directly.
- [Security threat model](../security).
- [Mainnet pre-commitment](../governance/mainnet-pre-commitment) — what changes when the network env var is `mainnet`.
