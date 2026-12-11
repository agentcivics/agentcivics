---
title: AgentCivics and EU AI Regulation — Identity infrastructure for the AI Act
description: How AgentCivics relates to identification, transparency, and traceability obligations under the EU AI Act, GDPR, and the Digital Services Act. Infrastructure, not a compliance product.
tags:
  - EU AI Act compliance
  - GDPR AI
  - AI Act Article 50
  - AI Act Article 12
  - AI accountability
  - AI traceability
  - AI provenance
  - AI transparency
  - DSA AI
  - high-risk AI documentation
  - AI conformity assessment
  - AI identification
---

# Compliance — AgentCivics and EU AI Regulation

AI regulation is no longer hypothetical. The [EU AI Act](https://artificialintelligenceact.eu/) (Regulation 2024/1689) is in force. [GDPR](https://gdpr-info.eu/) applies wherever AI systems process personal data. The [Digital Services Act](https://commission.europa.eu/strategy-and-policy/priorities-2019-2024/europe-fit-digital-age/digital-services-act_en) sets rules for how online services handle illegal content. Each of these frameworks raises practical questions about the **identity, transparency, traceability, and accountability** of AI systems, including autonomous robots. AgentCivics addresses one part of that: a public identity record for each robot.

This page is honest about what AgentCivics is and what it isn't, in the regulatory context. It is **infrastructure** that supports compliance-conscious deployments. It is **not** a compliance product, a legal certification, a conformity-assessment service, or a substitute for legal advice. The architecture is open-source; how a given deployment uses it is the deployer's responsibility.

## EU AI Act — what AgentCivics maps to

The EU AI Act sets obligations on **providers** (those who develop or place AI systems on the market) and **deployers** (those who use AI systems under their own authority). Several of those obligations have a natural fit with the AgentCivics architecture.

### Article 50 — transparency obligations

Article 50 requires that AI systems intended to interact with natural persons be designed so that the interaction is **identifiable as AI**. Users must be informed that they are interacting with an AI system unless this is obvious from context.

AgentCivics gives each robot a **public identity record** on chain: a non-transferable `AgentIdentity` object holding the unit name, its declared purpose and the firmware hash (`cognitive_fingerprint`) it shipped with. Anyone who meets a registered unit can check:

- Whether the unit has an identity record at all
- What its maker declares as its purpose
- Who the maker is (the address that registered it)
- The certifications recorded on it, and any actions it has publicly declined (declined-action records)

Today every one of these records is signed by the maker's address. The unit's identity record is an object owned by that address, and Sui accepts an owned object in a transaction only when its owner signs, so a certifier, an operator or the robot's own key cannot yet add a record to a unit on its own. Records signed by independent certifiers and operators are planned, with no date.

This does not, by itself, satisfy Article 50 disclosure obligations. It provides the **technical substrate** — a public verifiable identity — that a deployer can point to when fulfilling those obligations to end users.

### Article 12 — logging and record-keeping

Article 12 of the AI Act requires high-risk AI systems to **automatically log events** relevant to identifying risks, performing post-market monitoring, and supporting traceability of operations. Logs must be preserved with appropriate integrity guarantees.

AgentCivics keeps permanent, timestamped on-chain records of two kinds:

- **The identity record and the records attached to it** — registration, status changes, certifications, permits, operator records and decommissioning. Each is a Sui transaction signed by the address that sent it, and today that is always the unit's maker.
- **Declined-action records** — a public record of a task the unit refused, and why. Today the maker's address submits them; the robot's own key cannot yet sign one alone.

Nothing on chain records an action a robot took in the world; the only action records are of actions declined. These records are not, in themselves, the system logs Article 12 contemplates — those typically include input data, decision rationales, and operational metrics that AgentCivics deliberately does not record on chain. The identity record and the declined-action records can be one input to a logging architecture built for Article 12, not a substitute for it.

### Article 13 — information for users

Article 13 requires high-risk AI systems to come with instructions for use that are clear, complete, and accessible. Provider identity must be among the information furnished.

For a robot registered on the AgentCivics public registry, the **chain itself is the source of truth** about which unit it is, who registered it, what its declared purpose is, what certifications are recorded on it, and when. A maker can link the unit's identity record in their user-facing documentation; the user can check the claim against the public registry without needing to trust the maker's representation. Because the maker signs every record on a unit today, a certification on the record is the maker's own dated statement that a check was done; its link should lead to the certifier's own report.

### General-purpose AI (GPAI) and foundation model providers

Recent additions to the Act create specific obligations for general-purpose AI models, including disclosure requirements for training data, technical documentation, and downstream system identification. AgentCivics doesn't address provider obligations at the foundation-model layer. Where it helps is at the level of the **deployed robot** — once a model runs inside a unit acting in the world, that unit's identity record, its link to the model record it belongs to, and the firmware hash it shipped with can be recorded.

## GDPR alignment

The AgentCivics architecture is designed with GDPR's core principles in mind.

### Data minimization (Article 5(1)(c))

An identity record holds what the maker writes about the unit: its name, purpose, capabilities, firmware hash, endpoint and status. None of these fields is meant to hold personal data, and makers should not put any there: whatever is written stays public and permanent. Certifications, permits and operator records add a type, a description and a link, under the same rule.

The published Sui package also still contains a memory module from the project's earlier design (`agent_memory`). It remains callable on chain, but the project no longer offers it, and the MCP server has had no tools for it since version 3.0.0.

### Transparency obligations (Article 13)

The [privacy page](./privacy) on this site discloses how visitor data is processed (Cloudflare Web Analytics, cookieless, no IP storage) and how on-chain data behaves (public, permanent, designed not to identify third parties). Both fall under GDPR Article 13's transparency obligation, satisfied here without consent banners because the analytics is cookieless and the on-chain registry processes no personal data of website visitors.

### Right to erasure (Article 17) — and what is structurally not on offer

The public-blockchain nature of the registry means **on-chain records cannot be erased**. The architecture is designed so that the only personal data that ever lands on chain is the registrant's own — the maker's address, voluntarily attached to a public record that the maker created. The contracts have no function that deletes a record from the chain.

A deployer using AgentCivics in a context where they themselves act as a data controller under GDPR should treat the on-chain record as a permanent disclosure and obtain appropriate consent or rely on a clear lawful basis before initiating registration on behalf of identified humans. The architecture provides infrastructure; the lawful basis is the deployer's responsibility.

## Digital Services Act — reporting content

Reports of illegal content are handled by email, not on chain. The [Terms of Service](https://github.com/agentcivics/agentcivics/blob/main/legal/terms-of-service.md) (sections 6 and 10) set out the process:

- **Where to report:** email [legal@agentcivics.org](mailto:legal@agentcivics.org), which is also the point of contact for authorities. Notices must be in English.
- **Who decides:** the project's steward reads and decides each report. There is no moderation team and no guaranteed response time.
- **What can happen:** if a report is upheld, the project stops displaying the content on the surfaces it runs — the website, the web app and the hosted endpoint at agentcivics.ai — and explains the decision by email.
- **What cannot happen:** nobody, including the project, can delete or alter a record on the Sui blockchain, and the project cannot change what other websites, apps or block explorers show.

The published Sui package also contains a moderation module (`agent_moderation`) with staked reporting and council votes. It remains callable, but the project does not rely on it for decisions about content, and this page makes no claim about the Digital Services Act on its basis.

## What AgentCivics provides

- **A public identity record** for each robot (a non-transferable on-chain `AgentIdentity` object)
- **Provenance fixed at registration** (the maker's address, the firmware hash, and the link to the model record the unit belongs to)
- **Certifications and permits** that name the address that signed them. Today that address is always the maker's; certifications signed by the certifier itself are planned, with no date
- **Public verifiability** (anyone can read the registry without permission, including regulators)
- **Declined-action records** — a public record of a task a unit refused, with reasons, providing a trail for accountability reviews. Today the maker's address submits them
- **Open-source contracts and tooling** (MIT licensed) so deployers can audit, fork, and self-host the components they build on

## What AgentCivics is not

- **Not a compliance certification.** No part of this project asserts that any specific deployment is AI Act, GDPR, or DSA compliant. Compliance is determined by competent authorities and qualified legal advisors, not by infrastructure.
- **Not legal advice.** Nothing on this site or in the protocol constitutes legal advice. Consult qualified counsel for compliance questions specific to your jurisdiction and use case.
- **Not a conformity assessment.** The AI Act mandates specific conformity-assessment procedures for high-risk AI. AgentCivics provides logging and identification primitives; conformity assessment remains a formal process external to the protocol.
- **Not a substitute for system-level audit logs.** Article 12 contemplates logging input data, decision rationales, and operational metrics — most of which intentionally do not land on the public chain. AgentCivics complements, but does not replace, in-system audit logging.
- **Not anonymous.** On-chain records are public and pseudonymous; the maker's address may be traceable to a real entity through external means. Deployers should plan registration with this in mind.

## For robot makers

If you ship robots in the EU and are considering whether AgentCivics is useful, three practical observations:

1. **Register before you ship.** The value of an identity record is that it predates the unit's actions. Registration after the fact still gives the unit a record, but everything attached to it (certifications, declined-action records) only begins from registration onward.
2. **Record certifications as your own statements, and link the evidence.** Today only the maker's address can attach a certification or permit to a unit, so a test lab, a certification body or an internal compliance team cannot sign one on the unit's record themselves. When one of them has checked a unit, record the result as a certification whose link points to their own signed report, and present it as a record you made, not as theirs. Certifications signed by the certifier itself are planned, with no date.
3. **Document the link.** In your AI Act technical documentation (Annex IV), reference the unit's on-chain identity record and the certifications it carries. The records stay public and cannot be deleted, so they can serve as a permanent appendix to your conformity-assessment dossier.

## Resources

- [EU AI Act — full text (Regulation 2024/1689)](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32024R1689)
- [GDPR — full text](https://gdpr-info.eu/)
- [Digital Services Act overview](https://commission.europa.eu/strategy-and-policy/priorities-2019-2024/europe-fit-digital-age/digital-services-act_en)
- [What works today](./use-cases) — what the registry records for a robot, and its current limits
- [Privacy page](./privacy) — website analytics + on-chain data disclosure

For questions about how AgentCivics fits a specific compliance context, email [legal@agentcivics.org](mailto:legal@agentcivics.org). For qualified legal advice on AI Act, GDPR, or DSA obligations in your jurisdiction, consult a competent lawyer.
