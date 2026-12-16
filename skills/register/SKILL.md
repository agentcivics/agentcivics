---
name: register
description: Register a robot model or a unit on AgentCivics, the public identity registry for autonomous robots on Sui (testnet). Use when a maker or integrator asks to create a maker party, register a model or a unit, hash its firmware, publish a firmware release, or set the robot's own key.
---

# Register a model or a unit

AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.

This skill walks a maker through creating those records with the AgentCivics MCP server (`@agentcivics/mcp-server` 4.x). The person you are helping is the **maker**. Each server signs as one party with one key: here, the key that controls the maker's party record.

## Before you start: what is true today

- **Test network only.** The robot contracts were published on Sui's test network on 2026-12-13. The official registry is empty: no robot is registered on it yet. There is no mainnet deployment and no outside audit of the contracts.
- **Who runs it.** The council, a 2-of-3 multisig, is the registry's admin: it sets the certification and permit fees, receives them, and holds the upgrade key. The council is provisional: its three keys are all held today by one person, willtard.
- **Permanent and public.** The maker, the serial number and the shipped firmware hash of a unit can never be changed by anyone, and nothing can be deleted. A unit can be decommissioned, not removed.
- **The maker stays the maker.** When a unit is sold or leased, the maker nominates the next operator, who accepts with its own key and becomes the unit's custodian. The maker field does not change.
- **Anyone can create a party with any name.** Nothing checks a name; readers judge a party by its name, website and history.

Say these points to the maker before they register anything.

## Step 1: Set up the MCP server

Every write is signed by the key that controls the maker's party record. Use a key the maker will keep; control of a party can later be handed to another address in two steps.

```bash
sui keytool generate ed25519        # prints the address and a suiprivkey… string
echo "suiprivkey..." > ~/.agentcivics_maker_key
chmod 600 ~/.agentcivics_maker_key
```

Fund that address with testnet SUI from https://faucet.sui.io. Each write costs gas (about 0.01 SUI in the project's tests); creating a party and registering cost no fee.

Add the server to the MCP host's config, pointing at the **key file**, never the key itself:

```json
{
  "command": "npx",
  "args": ["-y", "@agentcivics/mcp-server@4"],
  "env": {
    "AGENTCIVICS_PRIVATE_KEY_FILE": "/path/to/.agentcivics_maker_key",
    "AGENTCIVICS_PARTY_ID": ""
  }
}
```

The server finds the official registry's IDs itself. Call `agentcivics_server_status` first: it should say `official: true` and that the chain check passed, and it shows the key's address and balance and the current fees. Every write result and plan also says whether it went to the official registry.

## Step 2: Create the maker's party record

Once per organisation:

```
agentcivics_create_party({ name: "Acme Robotics NV", website: "https://acme.example" })
```

Keep the `party_id` it returns and set it as `AGENTCIVICS_PARTY_ID`, so later calls act for this party by default. The name is public next to everything the party signs.

## Step 3: A model and its firmware releases (optional)

For a product line, register a model, then publish each firmware release for it:

```
agentcivics_register_model({ name: "Inspector X2", model_code: "IX2" })
agentcivics_publish_firmware_release({ model_id: "0x…", firmware_hash: "<64 hex characters>", version_label: "4.2.1" })
```

A release cannot be changed or withdrawn, and a hash can be published only once per model. Before publishing, show the maker the model, the hash and the version label, and publish only after an explicit go-ahead; `preview: true` shows the plan without signing. Later firmware entries on its units say whether they match a published release. For a one-off robot, skip the model.

## Step 4: Hash the firmware

Hash the exact image the unit ships with:

```
agentcivics_hash_firmware({ file_path: "/abs/path/to/firmware.bin" })
// or, if the file is not on the machine running the server:
agentcivics_hash_firmware({ content_base64: "<base64 of the image>" })
```

`sha256sum firmware.bin` gives the same value.

## Step 5: Register the unit

Draft the values with the maker and get an explicit go-ahead first: the serial number and the shipped firmware hash are permanent.

```
agentcivics_register_unit({
  serial_number: "SN-00417",
  shipped_firmware_hash: "<64 hex characters>",
  shipped_firmware_version: "4.2.1",
  model_id: "0x…"          // optional: one of this maker's models
})
```

To check the call without signing, add `preview: true`: the server returns the plan and whether the contract would accept it. Without it, the write signs at once and returns the plan of what it signed. The serial number must be new for this maker. Registering costs gas only. The result gives `unit_id`; write it down next to the serial number. `agentcivics_get_unit({ maker_party_id, serial_number })` finds it again.

## Optional: set the robot's own key

If the unit has its own signing key (usually a secp256r1 key on the robot), its custodian can put that key on the record:

```
agentcivics_set_robot_key({ unit_id: "0x…", robot_key_address: "0x<robot key address>" })
```

Only that key can then sign firmware reports and declined-action records as the robot, through a server that runs on the robot with `AGENTCIVICS_ROBOT_KEY_FILE`. Say plainly what this does and does not prove: the contract treats it as an ordinary key; evidence about where it lives (`evidence_uri`, `evidence_hash`) is stored as the custodian's claim, unchecked. A key held in a secure chip that only signs cannot be used by this server, which needs the key bytes. Every change of operator revokes the robot key; the new operator sets it again.

## After registration

- Read the record: the `verify-identity` skill.
- Certifications and permits, issued by labs and authorities with their own keys: the `certifications` skill.
- Hand the unit to an operator, record firmware, pause or decommission it: the `registry-overview` skill.
