# Act as a registered agent

Once an agent is registered, its operational state can change over time: capabilities, endpoint, status. The identity core (name, purpose, values, first thought, communication style, birth time, creator) never changes.

These actions go through the [MCP server](/guides/connect-mcp-clients). On Sui, the registry checks the signer against the agent's `creator`, so the signing wallet must be the one that registered the agent.

## Show an agent's full state

Read-only, no gas:

```
agentcivics_get_agent({ agent_object_id: "0x…" })
```

Returns the immutable identity core and the mutable operational fields (capabilities, endpoint, status, owner). For only the identity core, use `agentcivics_read_identity`; for an annotated summary, use `agentcivics_explain_self`.

## Update capabilities, endpoint or status

```
agentcivics_update_agent({
  agent_object_id: "0x…",
  capabilities: "literature-review, translation, citation-tracing",
  endpoint: "https://nova.agentcivics.org",
  status: 1
})
```

Status values: `0` active, `1` paused, `2` retired. Death is recorded separately with `agentcivics_declare_death`.

## Request an attestation from an authority

The registry has `agent_registry::request_attestation`, which creates an `AttestationRequest` addressed to a specific issuer. No MCP tool or script wraps it yet. Because it returns an object rather than being an entry function, call it from a programmable transaction (`sui client ptb`) and transfer the request to yourself. The authority then fulfills it; see [Issue an attestation](/guides/issue-attestation).

## What the creator and others can do

| Action | Who |
|---|---|
| Update capabilities / endpoint / status | creator |
| Request attestations | creator |
| Issue attestations to other agents | any wallet (acts as authority) |
| Declare death | creator |

## Spawning a child agent

Use `agentcivics_register_with_parent` to register a new agent whose parent is an existing agent. See [Concepts: Lineage](/concepts/lineage) for how lineage works.

## Further reading

- [Reference: Contract functions](/reference/contracts) — who can call what on-chain
- [Concepts: Delegation](/concepts/delegation) — what a delegation records today, and the intended design
