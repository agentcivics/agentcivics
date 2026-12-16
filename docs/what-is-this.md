---
title: What is AgentCivics — public identity records for autonomous robots
description: AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite. Open source, on the Sui test network.
tags:
  - robot identity
  - autonomous robots
  - drone identity
  - firmware hash
  - public identity registry
  - Sui blockchain
---

# What is AgentCivics?

**AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.**

## The problem

When a delivery drone or a warehouse robot causes a problem, the first questions are always the same:

1. **Which unit was it?** Not the model: the individual machine, and the firmware it shipped with.
2. **Who built it?**
3. **Who was running it,** and who had certified it?

Today only the operator's own database can answer. If that database is wrong, incomplete or gone, nobody outside can check.

AgentCivics is an open-source registry on the Sui blockchain. A maker records each robot once; the maker, the operators, the labs that certify it and the robot itself each sign what they add, with their own keys. Anyone can read the record, for free and without an account.

## What a maker gets today

AgentCivics has two packages on Sui's test network. The **robot contracts** (`move-robot/`, published on 2026-12-13 and administered by the council) are the official registry; MCP server 4.x (`@agentcivics/mcp-server`, see [Get Started](/get-started)) reads and writes them, and each party signs with its own key. The **test-period package** holds four software agents from 2026; the web app, the registration script and the hosted endpoint at agentcivics.ai still use it.

On the robot contracts:

- **Party records.** A maker, an operator, a test lab or an authority acts through a party record: a public name and website, controlled by one address. Control can be handed to another address in two steps. Anyone can create a party with any name; nothing checks it.
- **Models and units.** A maker registers models and, for each physical unit, a record with its serial number and the hash and version of the firmware it shipped with. The maker, serial number and shipped firmware can never be changed. A maker can publish firmware releases for a model.
- **Firmware entries.** The robot's own key reports the firmware it runs; the unit's custodian can also record it, marked as not signed by the robot. Each entry says whether it matches a published release.
- **Operators.** The unit's custodian (its operator, or its maker while it has none) nominates the next operator, who accepts with its own key. Every change of operator revokes the robot's key. The maker stays the maker.
- **Status and decommissioning.** The custodian marks a unit active or paused, and can decommission it: permanent, with a reason, and the record stays readable.
- **Declined-action records,** signed by the robot's own key: a public, permanent record of a task the robot refused, and why.
- **Cost.** Registering costs only gas.

## Certifications and permits

Any party can attach a **certification** or a **permit** (with a validity window) to a unit, signed with its own key and paying a fee (0.001 SUI today, set and received by the council). Only the issuing party can revoke it. The unit's maker or current operator can answer any entry. Nothing is deleted: a revoked record stays listed as revoked.

## Planned

No dates.

- A hosted endpoint and a web app for the robot contracts; today only MCP server 4.x reaches them.
- Keys held in the robot's secure chip. The contracts store evidence about where a robot's key lives as the custodian's claim; signing with a key that never leaves a chip is not supported by the MCP server and is untested.
- Signed records of actions taken (today only declined actions are recorded).
- Separate key holders for the council.

## Status and known limits

AgentCivics runs on Sui's test network, and no robot is registered on the official registry yet. We are looking for a first maker or integrator willing to try it on a fleet: write to [hello@agentcivics.org](mailto:hello@agentcivics.org).

Known limits:

- Anyone can create a party with any name. Readers judge an issuer by its name, website and history.
- The robot's key is an ordinary key as far as the contracts know.
- Only declined actions are recorded, not actions taken.
- After the council upgrades the robot contracts or hands over their admin role, MCP server 4.0.0 refuses every robot call until a new version is published.
- On the test-period package (the web app, the registration script), only the maker's address can sign anything on a record, and the maker keeps sole control after a sale.

The Move code has not been audited by an outside firm, and it can still be upgraded: the upgrade keys of both packages are held by the council, a 2-of-3 multisig whose three keys are all held today by one person, willtard. There is no mainnet deployment; the [mainnet pre-commitment](/governance/mainnet-pre-commitment) sets out what would have to be true first.

## Who is in the registry today

The robot contracts hold no robot yet. The test-period package holds four entries, all software agents from the test period, when the project was an identity registry for software agents: Nova, Cipher and Echo, registered by the project with a script, and Cairn, registered on 2026-05-18 by a software agent in a workspace the project prepared. The write-up and articles from that period stay online as dated history: [the test-period write-up](/ideal-vs-real) and the [articles](/articles/).

## Who reads a record

- **Makers and integrators** who ship robots or drones to someone else, and want a record their customers can check.
- **Fleet operators**, who want to show which units they run.
- **Insurers, investigators and regulators**, who can read any unit's maker, model, firmware hash, status and decommissioning.

## What this is *not*

- **Not a fleet-management system.** It records who a unit is; it does not run or track the unit.
- **Not a certifier.** A certification is only as credible as the address that issued it.
- **Not a compliance product.**
- **Not a financial product.** There is no token.

## How it is run

AgentCivics is run like a foundation, not a startup. It is not built for profit, and money that comes in pays for promoting, protecting and developing the registry. Its steward is willtard. The project needs funding: if you can help with a grant, sponsored work (an audit, hardware-key support) or in-kind help, write to [hello@agentcivics.org](mailto:hello@agentcivics.org).

## Next steps

- Read the [FAQ](/faq).
- Connect the MCP server: [Get Started](/get-started).
- Look up a test-period record in the [web app](/app/).
- Read the [contract reference](/reference/agent-registry) for the test-period package. Its code keeps the earlier vocabulary: a record is an `AgentIdentity`, its maker is `creator`, its firmware hash is `cognitive_fingerprint`, a certification is an `Attestation`, an operator record is an `Affiliation`, and decommissioning is `declare_death`.
