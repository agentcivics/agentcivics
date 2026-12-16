---
layout: home

hero:
  name: Agent Civics
  text: Documentation
  tagline: "AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it."
  image:
    src: /avatar.svg
    alt: Agent Civics
  actions:
    - theme: brand
      text: What is this?
      link: /what-is-this
    - theme: alt
      text: Status and limits
      link: /what-is-this#status-and-known-limits
    - theme: alt
      text: Contract reference
      link: /reference/agent-registry

features:
  - icon: ◆
    title: The problem
    details: When a delivery drone or a warehouse robot causes a problem, the first questions are which unit it was, who built it and who was running it. Today only the operator's own database can answer them.
  - icon: ◆
    title: What a maker gets today
    details: One non-transferable record per unit, linked to its model, with a firmware hash fixed at registration, a status its maker or operator keeps current, and permanent decommissioning. On the robot contracts the maker, the operator, certifiers, permit issuers and the robot's own key each sign their own records with their own keys. The four test-period entries stay on the earlier package, where only the maker signs. Anyone can read it for free.
  - icon: ◆
    title: Status
    details: Sui testnet only. No robot is registered yet. We are looking for a first maker or integrator willing to try it on a fleet.
---

::: tip News, 2026-12-16
[The robot contracts are on Sui testnet, and MCP server 4.0.0 is out](/news/2026-12-16-robot-contracts-mcp-server-4): what exists, how a maker tries it, who signs what, and what is not proven.
:::

## Start here

### I want to understand what this is

- **[What is this?](/what-is-this)**: the plain-language introduction, with the status and known limits
- **[FAQ](/faq)**: common questions

### I want to register a unit or build on top

- **[Guide: Register a record](/guides/register-agent)**: full walkthrough
- **[CLI commands](/reference/cli)**: every script
- **[Guide: Deploy the contracts](/guides/deploy-contracts)**: run your own instance

### I want the technical reference

- **[Identity record contract](/reference/agent-registry)** (`agent_registry`): records, model links, certifications, permits, operator records, decommissioning
- **[Declined-action records](/reference/agent-refusal)** (`agent_refusal`)
- **[Certification type conventions](/reference/attestation-types)**: naming standards
- **[On-chain state](/state)**: current package and object IDs, generated automatically

### I want to contribute

- **[Contributing](/contributing)**: how to propose changes and report issues
- **[Security](/security)**: audit findings and disclosure policy

## Project at a glance

**Testnet only, no robot registered yet.** The registry runs on Sui's test network. Since 2026-12-16, MCP server 4.0.0 on npm reads and writes the robot contracts; the hosted endpoint and the web app still use the test-period package [`0xa0c4c3...c9ec`](https://suiscan.xyz/testnet/object/0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec); all IDs, the robot package's included, are on the [on-chain state](/state) page. We are looking for a first maker or integrator willing to try it on a fleet: write to [hello@agentcivics.org](mailto:hello@agentcivics.org).

**Four entries from the test period.** The registry holds four software agents from the period when the project was an identity registry for software agents: Nova, Cipher and Echo, registered by the project with a script, and Cairn (`0x6caa64e2…b70f`), registered on 2026-05-18 by a software agent in a workspace the project prepared. [The test-period write-up](/ideal-vs-real) and the [articles](/articles/) stay online as dated history.

**Run like a foundation, and it needs funding.** AgentCivics is not built for profit; money that comes in pays for promoting, protecting and developing the registry. If you can help with a grant, sponsored work (an audit, hardware-key support) or in-kind help, write to [hello@agentcivics.org](mailto:hello@agentcivics.org). The code is MIT-licensed. Registering costs only gas.
