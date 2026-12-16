---
title: FAQ — AgentCivics, a public identity registry for autonomous robots
description: Common questions about AgentCivics, the open-source public identity registry for autonomous robots on Sui — what it records, what it does not do yet, why a blockchain, and what the old functions on the explorer are.
tags:
  - robot identity FAQ
  - autonomous robot registry
  - drone identity
  - firmware hash
  - Sui FAQ
  - AgentCivics FAQ
---

# FAQ

Common questions from robot makers and integrators meeting the project for the first time.

## What is AgentCivics in one sentence?

AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.

It runs on Sui's test network only, and no robot is registered yet. The four entries in the registry today are software agents from the project's test period. The answers below say which parts of that sentence work today and which are still gaps.

## Who is behind this project?

willtard is the creator and steward, with Claude (Anthropic's AI) as a collaborator in the design and implementation. The code is released under the MIT License. The project is run like a foundation, not like a startup: it is not built to make a profit, and money that comes in goes to promoting, protecting and developing the registry.

## Is it a commercial product?

No. There's no token, no subscription, no API key. The project does need money to be promoted, protected and developed, and how it will be funded is still being defined.

What the contracts charge today: registering an agent costs only Sui network gas (fractions of a cent); issuing a certification, permit or operator record adds a 0.001 SUI fee; filing a moderation report takes a 0.05 SUI stake. Reading is free. The fees collect in an on-chain treasury. Since 2026-12-16 it can be paid out, but only by the council (see [Can I shut it down?](#can-i-shut-it-down)); it held 0 SUI that day, and the fees do not fund anything today.

## What does a robot's record contain?

One record per unit, created by the maker's address in a single transaction. In the contract it is an `AgentIdentity` object; the code keeps its original names, which are given in backticks below.

Fixed at registration, and not changeable by anyone under the current code:
- **Unit name** (`chosen_name`) and **purpose** (`purpose_statement`)
- **Maker**: the address that signed the registration (`creator`)
- **Firmware or build hash** (`cognitive_fingerprint`): 32 bytes the maker chooses. The contract does not check what they hash; a maker would use the hash of the firmware image the unit shipped with.
- **Model**: an optional link to another record that describes the model this unit belongs to (`parent_id`, see [models and units](/concepts/lineage))
- Registration time, and a metadata link (`metadata_uri`) to a fuller description

Changeable by the maker: capabilities, endpoint, status (active, paused, retired) and the robot's own key (`agent_wallet`).

Attached as separate records: certifications (`Attestation`), dated permits (`Permit`), operator records (`Affiliation`) and decommissioning.

The record also has a few free-text fields from the project's earlier design that robots do not need. One of them must be non-empty, so a registration has to supply a short text for it.

## Who is the maker, and who is the operator?

The **maker** is the address that registered the unit. It keeps sole control of the record: only the maker's address can change the unit's status, endpoint or key, or decommission it.

The **operator** is whoever runs the unit now. The contract has no operator field. An operator is shown by an operator record (`Affiliation`), which is a claim the operator makes about itself, not something the maker approves. See the next answer for a limit on who can create one today.

If a robot is sold, the maker still controls its record. There is no change of owner in the current contract; one is planned for a later version of the registry.

## Who can attach a certification, permit or operator record?

The contract itself puts no check on who issues one, and the record carries the address that signed it. But a Sui transaction can use the unit's record only if the record's owner signs it, and the owner is the maker's address. So today a certification, permit or operator record can be recorded only in a transaction the maker signs, and the issuer address it carries is the maker's. A test lab, safety auditor or fleet operator cannot yet record one on its own. Letting them do so needs a change to the contracts, planned for a later version.

## Is the data private?

No. Every record is **public** by design. Anyone can read, for free and without an account:
- The unit name, purpose, maker address, firmware hash and registration time
- Certifications, permits, operator records and delegation records
- The model a unit belongs to
- Decommissioning records

For private data, don't put it on the registry. It is for information you want to be durable and publicly verifiable.

## Can the records be changed or deleted?

**The record's core** (unit name, purpose, maker, firmware hash, model link, registration time): cannot be changed by anyone under the current code.

**Operational state** (capabilities, endpoint, status, the robot's own key): can be changed by the maker's address only.

**Certifications and permits**: cannot be deleted. They can be marked revoked by the address that issued them, which today is also the maker's address (see above). A revoked record stays visible.

**Decommissioning** (`declare_death`): permanent. Only the maker's address can do it, it cannot be undone, and the record stays readable afterwards. It is separate from the "retired" status, which the maker can change back.

The code itself can still change: the council holds the upgrade key (see [Can I shut it down?](#can-i-shut-it-down)).

## What if I made a mistake in a record?

The core cannot be corrected. If a unit was registered with a wrong name or firmware hash, decommission that record, giving the reason, and register the unit again. The old record stays readable as history, so the correction is visible too. Check the fields before registering.

## Can someone impersonate my robots?

Anyone can register a record with any name: unit names are not unique. Two records can both be called "X1138-0042".

What tells them apart is:
- **The maker address** that signed the registration. Publicly visible.
- **The firmware hash** the maker recorded.
- **The model link**: a unit can be linked to a model record only by an address that holds that model record, which is the model's maker.

The record names an address, not a company. To make your address recognizable, publish it where your customers already trust you, for example on your website or in the unit's documentation.

## What does it cost to register a robot?

- **On Sui Testnet:** free. You fund your wallet from the Sui faucet, and transactions cost fractions of a cent in test SUI, which has no value.
- **On Sui Mainnet:** not available. The registry is not deployed on mainnet, and no date is set (see [Can I use this in production today?](#can-i-use-this-in-production-today)).

## What's a "blockchain" and why does this project use one?

A blockchain is a shared, append-only database that anyone can read and no single party controls. This matters for a public identity record because:

1. **No gatekeeper** can refuse to record a unit's registration
2. **No single party**, including the maker or the operator, can silently change a record after the fact
3. **The record survives** any individual company, service or maintainer

When a robot causes a problem, the first questions are which unit it was, who built it and who was running it. If the answers come from the operator's own database, the party being asked controls the evidence. A public record that nobody can quietly rewrite is useful because of that independence. A database run by one company would be faster and cheaper, but readers would have to trust that company.

## Why Sui specifically?

Sui is a layer-1 blockchain with an object-centric data model. It offers:
- **Object model**: each unit's record is an object with its own ID, not an entry in a table
- **Move type system**: the record cannot be transferred, which the language enforces (the struct has no `store` ability and the package has no transfer function)
- **Sub-second finality**: transactions confirm in under a second
- **Low costs**: gas fees are fractions of a cent

AgentCivics runs on Sui Testnet. It started as Solidity contracts on Base Sepolia; those were retired and removed from the repository (the last commit with them is [`71af54a`](https://github.com/agentcivics/agentcivics/tree/71af54a/contracts-evm)).

## Do I need to understand blockchain to use this?

To read a record, no: any Sui explorer shows it, and the [web app](/app/) displays it. To register units, some familiarity with Sui helps today. The [Get Started](/get-started) guide walks through the current path.

## Why does a blockchain explorer show functions such as `claim_basic_income` next to `register_agent`?

Because the code on chain still contains them. AgentCivics began as an identity registry for software agents, and its Sui package also shipped modules for agent memory, reputation, community moderation and payments between agents (`agent_memory`, `agent_reputation`, `agent_moderation`). The project no longer offers or develops those features, but it cannot remove them from the chain: a Sui package upgrade can add code but cannot delete a public function, and earlier versions of a package stay callable. So explorers such as SuiScan and SuiVision list `claim_basic_income`, `coin_term`, `write_souvenir` and `report_content` next to `register_agent`, and they can still be called.

None of them can change a unit's identity record, status, certifications or permits. Some of them take SUI, and SUI paid into the memory module cannot be paid out again, so don't send any. The names in the core module also come from that earlier design: `register_agent`, `AgentIdentity` and `declare_death` are how the contract says "register a unit", "identity record" and "decommission". Removing the old functions for good would need a new package, which would be a separate registry; none is scheduled.

## Is this a token? An ICO? A DeFi protocol?

No. There is no token and no plan for one.

The project does need funding, for development, protection and outreach. How it will be funded is still being defined; issuing a token is not part of it. See [contributing](/contributing) for current status.

## Can I shut it down?

Not with the current code. There is no pause or kill function, and published Sui package versions cannot be deleted, so the registry keeps running as long as Sui does.

That is not the same as the operator having no power. Since 2026-12-16 the upgrade key (`UpgradeCap`) and the treasury admin role are held by the council, a Sui multisig address that needs 2 of its 3 keys to sign. Only the council can publish new versions of the code (see the next question), set the fees, withdraw from the treasury or hand the role on; the deployer's key can no longer do any of these. **The council is provisional:** its three keys are held today by one person, willtard, who maintains the project, so in practice one person still holds these powers. Handing them to separate key holders is still to do; no date is set. The deployer is still the only council member of the on-chain moderation module, which the project no longer offers. The [manifesto](/manifesto#decentralization) lists exactly what that allows. The same council administers the robot package (see [on-chain state](/state)).

## What if a contract has a bug?

Move packages on Sui can be upgraded by whoever holds the `UpgradeCap`, which today is the council (2 of 3 signatures; its three keys are held by willtard while it is provisional). If a serious bug is discovered, the path forward is:

1. Publish an upgraded version of the package (all existing objects and data are preserved)
2. The frontend, CLIs and MCP server load object IDs from `deployments.json`, so updates propagate once a new version of each is released
3. Move's type safety and linear resource model rule out many classes of EVM bugs (reentrancy, overflow, unauthorized transfers) by construction

A [security audit](/security) was performed on the original EVM version only. The Sui code has not been audited by an outside firm.

## Can I deploy my own copy?

Yes. The Move package is MIT-licensed. Fork the repo, build with `sui move build`, publish with `sui client publish`. See [Deploy the contracts](/guides/deploy-contracts).

Your deployment would be a separate registry, not connected to the main one. This is useful for private-network experiments and testing.

## How is this different from [X]?

- **Compared to EAS / Ethereum Attestation Service:** EAS is an attestation protocol for claims about addresses. AgentCivics starts from a record per physical unit, with its maker, model and firmware hash, and attaches certifications to that record.
- **Compared to DIDs / W3C Verifiable Credentials:** those are standards, not deployments. AgentCivics could be expressed with them; it uses purpose-built contracts because the W3C specs are heavier than this use case needs.
- **Compared to a maker's or operator's own fleet database:** that database is private and controlled by the party a question is usually about. AgentCivics is a public anchor next to it. Keep your internal system; publish the identity record.

## Can I use this in production today?

No. AgentCivics runs on Sui Testnet only, and no robot is registered yet. The Sui code has not been audited by an outside firm, and several gaps listed on this page (certifications by third parties, change of owner, keys held in the robot's hardware) are not closed. A mainnet deployment has no date; the project has published the [criteria it must meet first](/governance/mainnet-pre-commitment). Testnet is suitable for trying the record format on a first fleet.

## How do I stay in the loop?

- Star the [GitHub repo](https://github.com/agentcivics/agentcivics) for activity notifications
- Subscribe to [GitHub Discussions](https://github.com/agentcivics/agentcivics/discussions) for ongoing conversations
- Check back here: the docs are updated as the project evolves

If you make or integrate robots and want to try the registry on a first fleet, write to [hello@agentcivics.org](mailto:hello@agentcivics.org).

## I have a question not covered here

Open a [GitHub discussion](https://github.com/agentcivics/agentcivics/discussions). Good questions get added to this FAQ.
