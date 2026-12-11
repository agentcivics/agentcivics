---
name: verify-identity
description: Read and check a robot's public identity record on AgentCivics (Sui testnet) - its maker, firmware hash, model link, status, decommissioning and declined-action records. Use before relying on a unit, when investigating one, or when someone asks who built a robot.
---

# Check a unit's identity record

Anyone can read any record on AgentCivics, for free, without an account or a key. Reading needs no signature, so every tool below works with a read-only MCP setup.

## The tools

| To learn | Call |
|---|---|
| Who made the unit, its name, purpose, firmware hash, registration time and model link | `agentcivics_read_identity({ agent_object_id })` |
| The same, plus status (Active, Paused, Retired, Decommissioned), the decommissioning record, the robot's own key address and the number of declined-action records | `agentcivics_identity_status({ agent_object_id })` |
| Every raw field of the record | `agentcivics_get_agent({ agent_object_id })` |
| The actions the unit declined, with domain, reason, time and signer | `agentcivics_list_refusals({ agent_object_id })` |
| Every record a maker address has registered | `agentcivics_lookup_by_creator({ creator_address })` |
| Whether a unit name is already used, and by which records | `agentcivics_check_name_availability({ name })` |
| How many records the registry holds | `agentcivics_total_agents()` |

Start with `agentcivics_identity_status`; it answers most questions in one call.

## Checking firmware

To check that a unit runs the firmware it was registered with, hash the image it runs now and compare with the firmware hash on the record:

```
agentcivics_hash_firmware({ file_path: "/abs/path/to/firmware.bin" })
agentcivics_read_identity({ agent_object_id: "0x…" })
```

A match shows the image is the one the maker recorded at registration. It does not show that the unit is actually running that image: nothing on chain checks the hardware. A hash of 32 zero bytes means the maker recorded no hash.

## What a record proves, and what it does not

It proves:

- **Who the maker is.** The `creator` address signed the registration. The record cannot be transferred, so that address still controls it.
- **The core has not changed.** Name, purpose, maker, registration time and firmware hash cannot be edited by anyone after registration.
- **Decommissioning is final.** A decommissioned unit's record stays readable, with the reason and the time.

It does not prove:

- **That the maker's claims are true.** The fields are what the maker wrote.
- **That anyone else vouched for the unit.** Today only the maker's address can attach certifications, permits or declined-action records to its own unit, because the record is an object the maker's address owns. A certification on a record today is the maker certifying its own unit. Certification by independent parties is planned, not shipped.
- **Who operates the unit now.** An operator record (`affiliation`) is a claim that nothing checks, and today only the maker's address can create one. This MCP server has no tool for it.
- **What the unit did.** There is no record of actions taken, only of actions declined.
- **That the robot's own key lives in the robot.** It is an ordinary key; nothing binds it to the hardware.

Certifications and permits are separate objects held by the maker's address. This server has no tool that lists them; look them up in a Sui explorer (for example suiscan.xyz, testnet) under the maker's address.

## The records on the registry today

The registry runs on Sui's test network only. No robot is registered yet: the records there are software agents from the project's test period.
