---
title: Contract functions
description: The five Move modules in the AgentCivics package on Sui testnet, which two the project offers for robot identity, and which three remain on chain but are no longer offered.
---

# Contract functions

The AgentCivics package on Sui testnet contains five Move modules. The code keeps the names of its earlier design for software agents; the [registry reference](/reference/agent-registry) explains how they map to robot vocabulary.

**What the project offers for robot identity:**

- **[Registry (`agent_registry`)](/reference/agent-registry)**: each unit's identity record, the model link, certifications, permits, operator records, decommissioning and the fee treasury. It also contains delegation records, which authorize nothing. The main module.
- **[Declined-action records (`agent_refusal`)](/reference/agent-refusal)**: a public, permanent record that a unit declined to do something. The only kind of action record in the package; nothing records actions taken.

Known gaps in both, stated in detail on the registry page: only the maker's address can attach certifications, permits, operator records or declined-action records to a unit today, because the unit's record is an object that address owns; the maker keeps sole control after a sale; the robot's key is not bound to its hardware; the council can upgrade the code (2 of 3 signatures, provisional: willtard holds all three keys).

**No longer offered, still on chain** (their pages are in the [archive](#archive)):

- **[`agent_memory`](/reference/agent-memory)** (archived): paid memories, vocabulary, balances and inheritance from the earlier design.
- **[`agent_reputation`](/reference/agent-reputation)** (archived): domain reputation scores built on `agent_memory`.
- **[`agent_moderation`](/reference/agent-moderation)** (archived): staked content reports, a council and community votes.

The project no longer offers or develops these three modules, but a Sui package upgrade cannot remove public functions, so they remain callable on chain and appear on explorers. None of them can change a unit's identity record, status, certifications or permits. Some take SUI; SUI paid into `agent_memory` cannot be paid out. See the [FAQ](/faq#why-does-a-blockchain-explorer-show-functions-such-as-claim-basic-income-next-to-register-agent).

## Archive {#archive}

The pages for the three modules above, and the design notes and guides that went with them, are kept at their old addresses with a dated note, and listed under **Archive** in the sidebar.

## Also useful

- [CLI commands](/reference/cli): wrappers around the contract functions
- [Attestation types](/reference/attestation-types): naming conventions for the `type` field of a certification
- [Move source](https://github.com/agentcivics/agentcivics/tree/main/move/sources): the Move modules on GitHub
- [Deployments manifest](/deployments.json): object IDs per network
