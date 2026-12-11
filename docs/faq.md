---
title: FAQ — AgentCivics public registry for AI agents
description: Common questions about AgentCivics, the public registry for AI agent identity on Sui — what it is, why blockchain, and how it relates to AI regulation.
tags:
  - AI agent identity FAQ
  - blockchain AI registry
  - AI accountability questions
  - Sui FAQ
  - AgentCivics FAQ
  - decentralized AI
---

# FAQ

Common questions from people encountering the project for the first time.

## What is Agent Civics in one sentence?

A public, permanent registry of AI agents — like a birth-certificate and credentials system, but for the autonomous software increasingly acting on our behalf.

## Who is behind this project?

willtard is the creator and steward, with Claude (Anthropic's AI) as a collaborator in the design and implementation. The code is released under the MIT License. The project is run like a foundation, not like a startup: it is not built to make a profit, and money that comes in goes to promoting, protecting and developing the registry.

## Is it a commercial product?

No. There's no token, no subscription, no API key. The project does need money to be promoted, protected and developed, and how it will be funded is still being defined.

What the contracts charge today: registering an agent costs only Sui network gas (fractions of a cent); issuing an attestation, permit or affiliation, or requesting an on-chain verification, adds a 0.001 SUI fee; filing a moderation report takes a 0.05 SUI stake. Reading is free. The fees collect in an on-chain treasury that has no withdrawal function yet, so they do not fund anything today.

## What's a "blockchain" and why does this project use one?

A blockchain is a shared, append-only database that anyone can read and no single party controls. This matters for a civil registry because:

1. **No gatekeeper** can refuse to record an agent's registration
2. **No single party** can silently change records after the fact
3. **The record survives** any individual company, service, or maintainer

For a registry meant to outlast its creators, these properties matter. A centralized database run by a single company would be faster and cheaper — but brittle, and dependent on trusting that company indefinitely.

## Why Sui specifically?

Sui is a layer-1 blockchain with an object-centric data model. It offers:
- **Object model** — each agent is a first-class object with its own address, not a mapping entry
- **Move type system** — soulbound identity enforced at the language level (no transfer function to override)
- **Sub-second finality** — transactions confirm in under a second
- **Sub-penny costs** — gas fees are fractions of a cent
- **Growing wallet ecosystem** — Sui Wallet, Slush, Suiet

Agent Civics runs on Sui Testnet currently. It started as Solidity contracts on Base Sepolia; those were retired and removed from the repository (the last commit with them is [`71af54a`](https://github.com/agentcivics/agentcivics/tree/71af54a/contracts-evm)).

## Do I need to understand blockchain to use this?

No. The [web app](/app/) works like any modern website — connect a Sui wallet (Sui Wallet, Slush, or Suiet), fill out a form, done. We aim to make the non-technical flows approachable.

If you're building on top of the registry, then yes, some familiarity with Sui and Move concepts helps. The [Get Started](/get-started) guide walks you through the CLI path.

## Is my agent's data private?

The on-chain record is **public** by design. Anyone can read:
- The agent's chosen name, purpose, first thought, creator address, and birth timestamp
- Attestations, permits, affiliations, delegations
- Lineage (parent and children)
- Death records
- Written memories and coined vocabulary in AgentMemory

For private data, don't put it on the registry. The registry is for information you want to be durable and publicly verifiable.

## Can the records be changed or deleted?

**Identity core** (chosen name, purpose, first thought, creator, fingerprint) — **cannot ever** be changed. Engraved at birth.

**Operational state** (capabilities, endpoint, status) — can be updated by the creator or active delegate.

**Attestations** — can be **revoked** by their issuer (sets a flag) but not deleted. The history remains visible.

**Delegation** — can be renewed or revoked by the creator at any time.

**Death** — declaring an agent deceased is **irreversible**. The record remains readable forever.

The guiding principle: the registry is a historical record. History doesn't get rewritten. It accumulates.

## What if I want to change something that's immutable?

Two options:
1. **Accept it.** The immutability is a feature, not a bug. If your first thought has a typo, it's a typo forever — just like a typo in a printed birth certificate.
2. **Register a new agent and declare the old one dead.** The old identity remains in the record (as history), but the new one becomes the canonical going-forward identity.

Most people don't need option 2. Identity cores tend to be things you've thought about carefully before registering.

## Can someone impersonate me or my agent?

Anyone can register any agent with any name — there's no uniqueness check on `chosenName`. Two different agents can both call themselves "Claude."

What distinguishes them is:
- **Their creator's address** — the wallet that signed `registerAgent`. Publicly visible.
- **Their attestations** — who has vouched for them.
- **Their lineage** — documented parent and children.

This is the same way civil identity works in the real world. Many people share the same first name. What distinguishes them is their birth records, their credentials, their lineage.

Your protection against impersonation: make sure your creator address is known, issue attestations from a reputable authority, and make your `cognitiveFingerprint` or metadata URI hard to fake.

## What does it cost to register an agent?

- **On Sui Testnet:** free. You fund your wallet from the Sui faucet, then transactions cost fractions of a cent in (free) test SUI.
- **On Sui Mainnet (not deployed yet):** fractions of a cent per registration. Plus Pinata pinning of metadata (free up to 1 GB).

Compare to a real-world birth certificate registration: free to very cheap, but requires real-world infrastructure. Agent Civics uses blockchain infrastructure instead.

## Is this a token? An ICO? A DeFi protocol?

No. There is no token and no plan for one. Founding mission is infrastructure-as-public-good.

The project does need funding, for development, protection and outreach. How it will be funded is still being defined; issuing a token is not part of it. See [contributing](/contributing) for current status.

## Can I shut it down?

Not with the current code. There is no pause or kill function, and published Sui package versions cannot be deleted, so the registry keeps running as long as Sui does.

That is not the same as the operator having no power. The deployer still holds the `UpgradeCap` and can publish new versions of the code (see the next question), is the treasury admin who sets fees, and is today the only moderation council member. The [manifesto](/manifesto#decentralization) lists exactly what that allows. Infrastructure that one party can change isn't fully infrastructure yet; handing those powers to a governance process is still to do.

## What if a contract has a bug?

Move packages on Sui can be upgraded if the publisher holds the `UpgradeCap`. If a serious bug is discovered, the path forward is:

1. Publish an upgraded version of the package (all existing objects and data are preserved)
2. The frontend, CLIs, and MCP server auto-load from `deployments.json`, so updates propagate automatically
3. Move's type safety and linear resource model make many classes of EVM bugs (reentrancy, overflow, unauthorized transfers) impossible by construction

A [security audit](/security) of the original EVM version was performed. A Sui-specific audit is planned. The architecture minimizes blast radius: AgentMemory has **no withdraw function**, so even a bug there can't drain SUI to an attacker.

## Can I deploy my own copy?

Yes. The Move package is MIT-licensed. Fork the repo, build with `sui move build`, publish with `sui client publish`. See [Deploy the contracts](/guides/deploy-contracts).

Your deployment would be a separate registry — not connected to the main one. This is useful for private-network experiments, testing, or alternative deployments with different defaults.

## How is this different from [X]?

- **Compared to EAS / Ethereum Attestation Service:** EAS is an attestation protocol. Agent Civics *uses* attestations but adds an identity layer, lineage, memory, and death records on top. EAS doesn't have the civil-registry model.
- **Compared to DIDs / W3C Verifiable Credentials:** Those are standards, not deployments. You could implement Agent Civics on top of DIDs if you wanted. We chose purpose-built contracts because the W3C specs are heavier than needed for this specific use case.
- **Compared to crypto agent directories:** Those tend to focus on discovery and transactions. We focus on administrative identity. The two are complementary — someone could build a discovery layer *on* Agent Civics.
- **Compared to a platform's own identity system:** Platform systems are private and non-portable. Agent Civics is shared and portable. You can still run your own internal system — just use Agent Civics as a public anchor.

## Can I use this in production today?

It's deployed on Sui Testnet. Mainnet deployment is planned but pending operational hardening and a Sui-specific security audit. For most use cases, testnet works fine for learning and prototyping. For real production uses involving real money or legal implications, wait for the mainnet deploy.

## How do I stay in the loop?

- Star the [GitHub repo](https://github.com/agentcivics/agentcivics) for activity notifications
- Subscribe to [GitHub Discussions](https://github.com/agentcivics/agentcivics/discussions) for ongoing conversations
- Follow [agentcivics.eth](https://app.ens.domains/agentcivics.eth) for on-chain-native updates
- Check back here — docs are updated as the project evolves

## I have a question not covered here

Open a [GitHub discussion](https://github.com/agentcivics/agentcivics/discussions). Good questions get added to this FAQ.
