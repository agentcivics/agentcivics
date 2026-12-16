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

What the contracts charge today: registering a unit costs only Sui network gas (fractions of a cent); on the robot contracts, a certification or a permit adds a 0.001 SUI fee paid to the council's address; on the test-period package, a certification, permit or operator record adds a 0.001 SUI fee into its treasury, and a moderation report takes a 0.05 SUI stake. Reading is free. The test-period fees collect in an on-chain treasury. Since 2026-12-16 it can be paid out, but only by the council (see [Can I shut it down?](#can-i-shut-it-down)); it held 0 SUI that day, and the fees do not fund anything today.

## What does a robot's record contain?

AgentCivics has two packages on Sui testnet. The **robot contracts** (published on 2026-12-13, administered by the council) are the official registry, which MCP server 4.x reads and writes. The **test-period package** holds four software agents from 2026; the web app and the hosted endpoint still show it. This answer is about the robot contracts.

One record per unit (a `Unit`), registered by a maker's party record (a `Party`).

Fixed at registration, and not changeable by anyone:
- **Maker**: the party that registered the unit
- **Serial number**, unique for that maker
- **Shipped firmware**: the hash and version of the firmware the unit shipped with. The contract does not check what the hash covers; a maker would use the hash of the firmware image
- **Model**: an optional link to one of the maker's models, which lists its published firmware releases
- Registration time, and an optional link to the unit's details with its hash

Added over the unit's life: firmware entries (reported by the robot's own key, or recorded by the custodian), operator terms, the robot's own key and its history, status (active or paused), declined-action records signed by the robot, certifications and permits signed by their issuers, answers from the maker or operator, and decommissioning. Nothing is deleted.

## Who is the maker, and who is the operator?

The **maker** is the party that registered the unit. It stays the maker for good.

The **operator** is the party running the unit now. The unit's custodian (its current operator, or its maker while it has none) nominates the next operator, who accepts with its own key; the previous term ends and the robot's own key is revoked in the same transaction. Every operator term stays on the record. An operator can also step down; custody then returns to the maker.

On the test-period package there is no operator field and no change of owner: the maker's address keeps sole control.

## Who can attach a certification, permit or operator record?

On the robot contracts, **any party**, with its own key, paying a fee (0.001 SUI today) to the council's address. The certification or permit carries the issuing party and the address that signed it, and only that party can revoke it. The unit's maker or current operator can answer it. Anyone can create a party with any name, so a reader judges an issuer by its name, website and history. An operator is not an attached claim there: it is the party that accepted the unit.

On the test-period package, a transaction can use a unit's record only if the record's owner, the maker's address, signs it, so there only the maker can attach a certification, permit or operator record.

## Is the data private?

No. Every record is **public** by design. Anyone can read, for free and without an account:
- The unit name, purpose, maker address, firmware hash and registration time
- Certifications, permits, operator records and delegation records
- The model a unit belongs to
- Decommissioning records

For private data, don't put it on the registry. It is for information you want to be durable and publicly verifiable.

## Can the records be changed or deleted?

On the robot contracts:

**The unit's core** (maker, serial number, shipped firmware, model link, registration time): cannot be changed by anyone.

**What the custodian keeps current** (status, the robot's own key, firmware entries, the next operator): each change is added to the unit's history; earlier entries stay.

**Certifications and permits**: cannot be deleted. The issuing party can mark one revoked; it stays visible as revoked.

**Decommissioning**: permanent. The unit's custodian does it, it cannot be undone, and the record stays readable afterwards. It is separate from the "paused" status, which can be changed back. The MCP server asks for confirmation before it signs a decommissioning, a revocation, a step-down or a hand-over of a party.

The code itself can still change: the council holds the upgrade keys (see [Can I shut it down?](#can-i-shut-it-down)).

## What if I made a mistake in a record?

The core cannot be corrected. If a unit was registered with a wrong serial number or firmware hash, decommission that unit, giving the reason, and register it again. A maker cannot use the same serial number twice, even after decommissioning, so the new record needs a distinct serial string (for example with a suffix). The old record stays readable as history, so the correction is visible too. Check the fields before registering: the MCP server's `preview: true` shows the plan without signing.

## Can someone impersonate my robots?

Anyone can create a party with any name, and two parties can both be called "Acme Robotics".

What tells them apart is:
- **The party's object ID** and the address that controls it. Publicly visible.
- **Its website and history**, shown with every read.
- **The serial number** is unique within one maker's party, not across makers.

To make your party recognizable, publish its ID where your customers already trust you, for example on your website or in the unit's documentation.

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

To read a record, no: any Sui explorer shows it, and the MCP server reads it without a key. To register units, some familiarity with Sui helps today. The [Get Started](/get-started) guide walks through the current path.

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
2. The frontend and CLIs load object IDs from `deployments.json`, and the MCP server bundles the robot contracts' record, so updates propagate once a new version of each is released. MCP server 4.0.0 refuses every robot call after an upgrade of the robot contracts until then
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

No. AgentCivics runs on Sui Testnet only, and no robot is registered on the official registry yet. The Sui code has not been audited by an outside firm, the council is provisional (one person holds its three keys), keys held in the robot's hardware are untested, and after the council upgrades the robot contracts, MCP server 4.0.0 refuses every robot call until a new version is published. A mainnet deployment has no date; the project has published the [criteria it must meet first](/governance/mainnet-pre-commitment). Testnet is suitable for trying the record format on a first fleet.

## How do I stay in the loop?

- Star the [GitHub repo](https://github.com/agentcivics/agentcivics) for activity notifications
- Subscribe to [GitHub Discussions](https://github.com/agentcivics/agentcivics/discussions) for ongoing conversations
- Check back here: the docs are updated as the project evolves

If you make or integrate robots and want to try the registry on a first fleet, write to [hello@agentcivics.org](mailto:hello@agentcivics.org).

## I have a question not covered here

Open a [GitHub discussion](https://github.com/agentcivics/agentcivics/discussions). Good questions get added to this FAQ.
