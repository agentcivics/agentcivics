---
title: MCP tool description conventions
description: How every MCP tool in @agentcivics/mcp-server must describe itself. Same pre-commitment shape as the strict-§5 and mainnet docs — write the discipline down before the next tool is added, so the discipline holds even when no one is enforcing it manually.
---

# MCP tool description conventions

This is a pre-commitment document. It exists because tool descriptions in `mcp-server/index.mjs` have drifted over time — some are rich and self-documenting, others are one-liners. Glama's [tool-quality scorer](https://glama.ai/mcp/servers/agentcivics/agentcivics/score) made the drift visible: tools with terse descriptions score C; tools that document themselves fully score A. The point of writing the convention down isn't to chase a score — the score is just the rubric that surfaced the gap. The point is so that future-me, future contributors, and future Claude sessions get the discipline by default.

Every tool added to `@agentcivics/mcp-server` after **2026-05-30** must comply with the convention below. The compliance test at `mcp-server/test-tool-conventions.mjs` is wired into the npm test suite and CI — a tool that doesn't meet the convention fails the build.

## Why this matters (the six dimensions)

Tool quality is scored along these dimensions, all of which a good description should address:

| Dimension | What a 5/5 tool answers |
|---|---|
| **Purpose** | What does this tool do, in one verb-led sentence? |
| **Conciseness** | Is the description as short as it can be without losing required info? |
| **Behavior** | What state changes? What does it cost? What events does it emit? |
| **Parameters** | For every input, what type / format / prerequisite / default? |
| **Completeness** | What does it return on success? What named errors can it throw? |
| **Usage guidelines** | When to use this tool vs a sibling tool that does something similar? |

A tool that scores high on Purpose + Conciseness but low on Behavior + Completeness is the typical failure mode — readers know what it does but not what happens when they call it. Writing for all six closes that gap.

## The template

Every tool definition in `TOOLS` follows this structure:

```js
{
  name: "agentcivics_<verb>_<object>",
  description: [
    "[CATEGORY] <one-line purpose, verb-led, ≤120 chars>.",
    "",
    "When to use: <distinguishing line vs sibling tool(s)>.",
    "Side effects: <on-chain mutation / cost / events / read-only>.",
    "Prerequisites: <what must be true before this call succeeds>.",
    "Returns: <what the response contains>.",
    "Errors: <named failure modes>.",
  ].join("\n"),
  inputSchema: {
    type: "object",
    properties: {
      <param>: {
        type: "<json-schema type>",
        description: "<purpose>. <format>. <prerequisite>. <default>.",
      },
    },
    required: [...],
  },
  outputSchema: {
    type: "object",
    properties: {
      <field>: {
        type: "<json-schema type>",
        description: "<what this field contains in the response>",
      },
    },
    errors: ["<error message 1>", "<error message 2>"],
  },
}
```

### Description sections — what each one is for

- **`[CATEGORY] <purpose>`** — `[CORE]` for creating and changing identity records, `[ADVANCED]` for certifications, permits and decommissioning, `[READ]` for read-only lookups. (`[SOCIAL]` is still accepted by the check but no tool uses it.) The category tag tells a reader at-a-glance whether they should be cautious before invoking. Purpose is the one-line answer to *"what does this do?"*
- **`When to use`** — distinguishes this tool from siblings. *"Use `agentcivics_register` for a stand-alone unit or a model record. Use `agentcivics_register_with_parent` for a unit of a model already on record."* Required when a sibling exists; can be `"No sibling; use whenever <condition>."` otherwise.
- **`Side effects`** — what mutates. For read-only tools: `"None. Read-only RPC call."` For write tools: `"Mutates on-chain — creates <object>. Costs gas. Emits <event>."` Be specific. A reader who skips this line and just calls the tool gets surprised; that's the failure mode this exists to prevent.
- **`Prerequisites`** — what must be true before this call. Funded signing address, record exists, env var set, who must sign (for any tool that uses a unit's record: only the maker's address), etc. If none: `"None."`
- **`Returns`** — what the response object contains on the success path. *"{digest, agentObjectId, explorerUrl}"*. Specific fields by name.
- **`Errors`** — named failure modes the caller should handle. *"The ownership rejection if the signer is not the unit's maker; `EEmptyReason` (3) if the reason is empty."* If none explicit: `"None explicit; underlying RPC errors propagate."`

### `inputSchema.properties` — each property's `description` field

For every property, the description should answer:
- **Purpose** — what is this for? (1 short clause)
- **Format** — exact format expected (`"Sui address, 0x... (66 chars including the 0x prefix)."`)
- **Prerequisite** — what must be true for this value to be valid (`"Must be an existing AgentIdentity object ID — call agentcivics_check_name_availability first if you're not sure."`)
- **Default** — if optional, what happens when omitted (`"Default: AGENTCIVICS_AGENT_OBJECT_ID env var."`)

Not every property needs every clause — pick the ones that aren't obvious.

### `outputSchema` — a promise the handler must keep

`outputSchema` is part of the MCP specification since revision 2025-06-18, and it is not
advisory: a tool that declares one **must** return `structuredContent` that conforms to it.
The official SDK clients enforce this. The TypeScript `Client` (since SDK 1.12) and the
Python `ClientSession` reject a successful result that has no `structuredContent`, or whose
`structuredContent` does not validate, before the caller ever sees it. Versions 2.9.0 to
2.12.0 of the server declared schemas and returned only text, so every successful call
failed in those clients. Hosts that do not validate, such as Claude Code, were unaffected,
which is how it went unnoticed.

What this means when writing a tool:

1. The server's call handler returns the handler's result object as `structuredContent`,
   and the same JSON as a text block for older clients. Handlers only return a plain object.
2. Every property type must cover every value the handler can return. A field that is
   `null` when an object ID cannot be read from `objectChanges` is `type: ["string", "null"]`,
   not `type: "string"`. The client validates with JSON Schema, so `null` fails a `"string"`.
3. Error results (`isError: true`) are not validated, so they carry no `structuredContent`.

`outputSchema.errors` is an array of human-readable error message strings. It is not a JSON
Schema keyword (validators ignore it), and it pairs with the properties to give the full
success-and-failure picture. Catch any of these by message match in client code if you need
typed error handling.

## Example: a good description

From `mcp-server/index.mjs` as it was in 3.0.0, lightly shortened (4.0.0 removed this tool; its descriptions follow the same pattern). The descriptions are built with a small `describe()` helper that joins the labelled sections:

```js
{
  name: "agentcivics_issue_attestation",
  description: describe({
    tag: "ADVANCED",
    purpose: "Attach a certification (`Attestation`) to a unit's identity record: a type, a description and an optional evidence link, signed by the issuer's address.",
    whenToUse: "For a lasting statement about a unit, such as a passed safety test or an inspection. For an authorization with an end date, use agentcivics_issue_permit.",
    sideEffects: "Creates an `Attestation` object recording the issuer's address, sent to the unit's maker. Costs a 0.001 SUI fee, paid into the registry treasury, plus gas. Emits AttestationIssued. Only the issuer may revoke it, and the object is held by the maker's address, so an issuer other than the maker cannot revoke it alone.",
    prerequisites: "Only the maker's address can sign this today: the identity record is an object owned by that address, and Sui accepts an owned object in a transaction only from its owner. Issuing by third parties is planned, not shipped. Signing address funded with about 0.002 SUI. The unit must not be decommissioned.",
    returns: "{digest, status: 'attestation_issued'}.",
    errors: "The ownership rejection if the signer is not the unit's maker. ObjectNotFound if the record ID is wrong. Move abort if the unit is decommissioned. InsufficientGas.",
  }),
  inputSchema: {
    type: "object",
    properties: {
      agent_object_id: { type: "string", description: "Object ID of the identity record of the unit being certified (`AgentIdentity`). Must exist on chain." },
      attestation_type: { type: "string", description: "Short label for the kind of certification, e.g. 'safety-test', 'inspection'. Case-sensitive. Permanent." },
      description: { type: "string", description: "What the certification states, in plain words. Permanent and public." },
      metadata_uri: { type: "string", description: "Optional link to supporting evidence (HTTPS or IPFS), such as a test report. Stored as given." },
    },
    required: ["agent_object_id", "attestation_type", "description"],
  },
  outputSchema: {
    type: "object",
    properties: {
      digest: { type: "string", description: "Sui transaction digest." },
      status: { type: "string", description: "Constant 'attestation_issued' on success." },
    },
    errors: [OWNERSHIP_ERROR, "InsufficientGas (need about 0.002 SUI)", "ObjectNotFound (identity record does not exist)"],
  },
}
```

### Wording

Descriptions speak to robot makers and integrators. Give the plain word first and the contract's name in backticks: unit or model (`AgentIdentity`), maker (`creator`), certification (`Attestation`), operator record (`Affiliation`), decommissioning (`declare_death`), firmware hash (`cognitive_fingerprint`), the robot's own key (`agent_wallet`), declined-action record (`Refusal`). Tool, argument and output names keep the contract's words. State known limits where they apply, in particular who can sign.

## Example: a bad description (what the convention prevents)

```js
// ❌ Pre-convention shape — score C on Glama
{
  name: "agentcivics_issue_attestation",
  description: "[ADVANCED] Issue an attestation. Costs 0.001 SUI fee.",
  inputSchema: {
    type: "object",
    properties: {
      agent_object_id: { type: "string", description: "AgentIdentity object ID" },
      attestation_type: { type: "string", description: "e.g. safety-test, inspection" },
      description: { type: "string", description: "What this attestation certifies" },
      metadata_uri: { type: "string", description: "Optional link to supporting evidence" },
    },
    required: ["agent_object_id", "attestation_type", "description"],
  },
  // No outputSchema. No prereqs (who can sign?). No when-to-use vs issue_permit. No failure modes.
}
```

Both versions are *technically functional* — the MCP runtime accepts either. The difference is what a reader (or a scorer, or a future contributor) can do without reading the handler implementation.

## Categories

The category tag at the start of every description is part of the convention. Use exactly one of:

| Tag | Meaning |
|---|---|
| `[CORE]` | Creates or changes parties, models and units: `create_party`, `register_unit`, `nominate_operator`, `set_robot_key`, `record_declined_action`, `decommission`, `confirm`. |
| `[READ]` | Read-only lookup or local computation. No signing key needed. No state change. Examples: `server_status`, `get_unit`, `list_unit_records`, `hash_firmware`. |
| `[SOCIAL]` | Accepted by the check; no tool in 3.0.0 or 4.0.0 uses it. |
| `[ADVANCED]` | High-stakes, costs a fee, or attaches records to a unit: `issue_certification`, `issue_permit`, their revocations, `answer_record`, and handing over control of a party. |

A tool can carry only one tag. If two seem to fit, pick the higher-caution one (`[ADVANCED]` over `[CORE]`).

## Compliance check

`mcp-server/test-tool-conventions.mjs` is wired into `npm test` and runs in CI. It asserts, for every tool in `TOOLS`:

1. `description` contains all six required section markers: `When to use:`, `Side effects:`, `Prerequisites:`, `Returns:`, `Errors:`, and starts with a `[CATEGORY]` tag.
2. `description` begins with one of the four allowed category tags.
3. `inputSchema.properties` — every property has a `description` field.
4. `outputSchema.properties` — every property has a `description` field.
5. `outputSchema.errors` is an array of strings (can be empty if the tool has no explicit errors).

Tools that fail any of these fail the build with a specific assertion message naming the tool and the missing piece.

`mcp-server/test-structured-content.mjs`, also in `npm test`, checks the other half: that
each schema is honoured. It starts the real server over stdio with the official SDK client,
swaps the chain client for an in-memory fake (no request leaves the machine), and calls
every offered tool twice, once with every optional value present and once with every
optional value absent. A tool the client rejects, a tool that errors, or an offered tool
with no test arguments fails the build.

## The pre-commitment

The project commits, as of **2026-05-30**, to:

1. **Never merge a new MCP tool that fails `test-tool-conventions.mjs`.** No exceptions for "quick fixes" or "we'll polish it later."
2. **Not silently relax the convention to make a tool pass.** If a tool genuinely cannot fit (e.g. a future tool category we haven't anticipated), the convention gets revised in a documented PR that updates this file before the tool lands. Same shape as the [§5 pre-commitment](../experiments/strict-section-5) and the [mainnet pre-commitment](../governance/mainnet-pre-commitment) — revising the rule is allowed; quietly bending it isn't.
3. **Treat Glama's scoring as a probe, not a target.** If Glama ships a new dimension we don't address, that's data we may or may not act on. The convention exists for the project's own readability + future-contributor clarity; the score is a useful proxy, not the goal.

## See also

- [`mcp-server/index.mjs`](https://github.com/agentcivics/agentcivics/blob/main/mcp-server/index.mjs) — the TOOLS array all tools live in.
- [`mcp-server/test-tool-conventions.mjs`](https://github.com/agentcivics/agentcivics/blob/main/mcp-server/test-tool-conventions.mjs) — the compliance check.
- [Strict §5 pre-commitment](../experiments/strict-section-5) and [mainnet pre-commitment](../governance/mainnet-pre-commitment) — same write-it-down-before-it-bends shape.
