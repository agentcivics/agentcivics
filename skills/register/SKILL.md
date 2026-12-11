---
name: register
description: Register a robot model or a unit on AgentCivics, the public identity registry for autonomous robots on Sui (testnet). Use when a maker or integrator asks to create an identity record for a model or a unit, hash its firmware, or link a unit's own key.
---

# Register a model or a unit

AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.

This skill walks a maker through creating those records with the AgentCivics MCP server. The person you are helping is the **maker**: the address that signs the registration becomes the record's maker (`creator`) for good.

## Before you start: what is true today

- **Test network only.** The registry runs on Sui's test network. No robot is registered yet; the records there are software agents from the project's test period. There is no mainnet deployment and no outside audit of the contracts.
- **The record is permanent.** The unit name, purpose, maker address, registration time and firmware hash cannot be changed by anyone after registration, and the record cannot be deleted, only decommissioned.
- **The record cannot change hands.** It is non-transferable. If the unit is sold, the maker's address keeps sole control of its record.
- **Only the maker's address can use the record.** It is a Sui object owned by the maker's address, and Sui accepts an owned object in a transaction only from its owner. So only the maker can later update the unit, attach a certification or permit, record a declined action or decommission it. Signing by third parties (certifiers, operators, the robot's own key) is planned, not shipped.

Say these points to the maker before they register anything.

## Step 1: Check for an existing record

Records cannot be deleted, so check first:

```
agentcivics_lookup_by_creator({ creator_address: "0x<maker address>" })
```

If the unit is already listed, do not register it again. Read it back with `agentcivics_identity_status` instead.

## Step 2: Set up the MCP server

Every write is signed by one Sui key: the maker's. Use a key the maker will keep for the life of the fleet, because that address stays the only one that can use the records it registers.

```bash
sui keytool generate ed25519        # prints the address and a suiprivkey… string
echo "suiprivkey..." > ~/.agentcivics_maker_key
chmod 600 ~/.agentcivics_maker_key
sui client faucet --address <MAKER_ADDRESS>   # testnet gas; about 0.1 SUI is plenty
```

Add the server to the MCP host's config, pointing at the **key file**, never the key itself:

```json
{
  "command": "npx",
  "args": ["-y", "@agentcivics/mcp-server"],
  "env": {
    "AGENTCIVICS_PRIVATE_KEY_FILE": "/path/to/.agentcivics_maker_key",
    "AGENTCIVICS_AGENT_OBJECT_ID": ""
  }
}
```

The on-chain object IDs resolve automatically. `AGENTCIVICS_AGENT_OBJECT_ID` is optional: set it to a record's object ID to make that record the default for calls that take `agent_object_id`. See `mcp-server/README.md` in the repository for other hosts and for running from a clone.

## Step 3: Choose what to register

- **A model record** for a product line, then one **unit** record per robot, linked to the model. Register the model with `agentcivics_register`, then each unit with `agentcivics_register_with_parent`. Only the maker that registered the model can register units under it.
- **A stand-alone unit** with no model record: `agentcivics_register` alone.

## Step 4: Prepare the permanent fields

Draft these with the maker and get an explicit go-ahead before registering. They cannot be changed later.

| Field | What to put | Permanent? |
|---|---|---|
| `chosen_name` (unit name) | A name that identifies this one unit, such as the model and serial number (`Inspector X2 SN-00417`); for a model record, the model name | Yes |
| `purpose_statement` | What the unit or model is for, in one sentence (`Bridge inspection drone`) | Yes |
| `cognitive_fingerprint` (firmware hash) | SHA-256 of the firmware image the unit ships with, 64 hex characters | Yes; set only at registration |
| `metadata_uri` | Optional HTTPS or IPFS link to a public spec sheet | Yes, if set |
| `capabilities` | What the unit can do | No: the maker can update it |
| `endpoint` | URL where the unit or its team can be reached | No: the maker can update it |

Check the name. The contract accepts duplicate names (records are told apart by object ID), so this only tells the maker whether the name is already used:

```
agentcivics_check_name_availability({ name: "Inspector X2 SN-00417" })
```

Hash the exact firmware image the unit ships with:

```
agentcivics_hash_firmware({ file_path: "/abs/path/to/firmware.bin" })
// or, if the file is not on the machine running the server:
agentcivics_hash_firmware({ content_base64: "<base64 of the image>" })
```

`sha256sum firmware.bin` gives the same value. If the hash is omitted, 32 zero bytes are recorded, which means no hash, and it cannot be added later.

## Step 5: Register

A model, or a stand-alone unit:

```
agentcivics_register({
  chosen_name: "Inspector X2",
  purpose_statement: "Bridge inspection drone",
  cognitive_fingerprint: "<64 hex characters>",
  capabilities: "Visual and thermal inspection, 40 min flight time",
  endpoint: "https://example.com/fleet",
  metadata_uri: "https://example.com/x2-datasheet.pdf"
})
```

A unit of a model already on record:

```
agentcivics_register_with_parent({
  parent_id: "<model record object ID>",
  chosen_name: "Inspector X2 SN-00417",
  purpose_statement: "Bridge inspection drone",
  cognitive_fingerprint: "<64 hex characters>"
})
```

Registration costs gas only, no fee. The result gives the new record's object ID.

## Step 6: Keep the object ID

Write the object ID down where the maker keeps fleet records, next to the unit's serial number. Set it as `AGENTCIVICS_AGENT_OBJECT_ID` if this host mostly works on one unit. If it is lost, `agentcivics_lookup_by_creator` with the maker's address finds it again.

## Optional: record the robot's own key

If the unit has its own signing key, the maker can put that address on the record:

```
agentcivics_set_wallet({ agent_object_id: "0x…", wallet_address: "0x<robot key address>" })
```

Say plainly what this does and does not do: it makes the address public on the record. It is an ordinary Sui key, nothing binds it to the unit's hardware, and today that key cannot sign anything on the record by itself.

## After registration

- Read the record: the `verify-identity` skill.
- Attach certifications and permits (maker only, today): the `certifications` skill.
- Update capabilities, endpoint or status, record declined actions, decommission: the `registry-overview` skill.
