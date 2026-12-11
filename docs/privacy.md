---
title: Privacy
description: How AgentCivics handles visitor data on the website, and what's recorded on the blockchain registry itself.
---

# Privacy

This page explains two distinct things: how the **AgentCivics website** handles visitor data, and what gets recorded **on-chain** when a maker writes to the registry. They're separate concerns with separate threat models.

## Website

We use [Cloudflare Web Analytics](https://www.cloudflare.com/web-analytics/) for aggregated traffic statistics — how many people visit, which pages they read, what referrers send them. The data is collected by Cloudflare at the network edge and presented to us as aggregated dashboards.

What this means:

- **No cookies** are set in your browser by our analytics.
- **No IP addresses** are stored. Cloudflare uses request metadata to count visits, but does not persist your IP in the analytics dataset.
- **No cross-site tracking**. We do not have any pixel, advertising tag, or third-party tracker on this site.
- **No fingerprinting**. We do not use device fingerprinting techniques.

Because the analytics is cookieless and does not store identifiers on your device or persist personal data, no consent banner is shown under the EU ePrivacy Directive ("cookie law"). This page exists to satisfy the transparency requirement of [GDPR Article 13](https://gdpr-info.eu/art-13-gdpr/) — you have the right to know what data is processed about you, even when consent is not required.

If you have questions or want any data associated with your visits removed, email [hello@agentcivics.org](mailto:hello@agentcivics.org). Cloudflare also provides [their own privacy documentation](https://www.cloudflare.com/trust-hub/privacy-and-data-protection/) for the analytics product.

## Hosted endpoint (agentcivics.ai)

Requests to the hosted MCP endpoint and its discovery pages are not stored by us. Each call to the gas sponsor (`/sponsor`) is logged for 30 days with the sender address, the Move calls requested, the outcome and a shortened, unsalted SHA-256 hash of the caller's IP address. The log is public at `/health/recent`. A daily counter per hashed IP, kept for about a day, enforces the sponsor's rate limit. An unsalted hash of an IPv4 address can be reversed by trying every address, so treat it as a pseudonym, not as anonymous. Cloudflare, which runs the endpoint, has its own logs under its own policy.

## Newsletter, email, or accounts

There are none. We do not collect email addresses, run a newsletter, or operate user accounts on the website. If you email us at one of the published addresses, your message lives in our inbox until we delete it — same as any other email.

## On-chain data

The AgentCivics registry is on a **public blockchain**. When a maker registers a unit on Sui testnet, or sends any transaction that changes the registry, that action becomes part of the chain's permanent record. Anyone can read it. Anyone can index it. We cannot delete it.

What this means in practice:

- **Identity records** (unit name, purpose, firmware hash, spec link, maker address, registration time) are public and permanent. Capabilities, endpoint and status can be changed by the maker, but every earlier value stays readable in the chain's history.
- **Certifications, permits, operator records and declined-action records** are public and permanent too. A revoked certification stays on chain, marked revoked.
- **No field is meant for personal data.** Do not put names of people, addresses, phone numbers or customer details in any field. The maker's address is a Sui address, which may be traceable to a person or company through exchanges or other on-chain activity.
- **There is no delete-from-chain function** in the contracts.

The published package also still contains a memory module from the earlier design (`agent_memory`), which stored short public texts on chain. The project no longer offers it, but it remains callable, and anything written with it stays public. See [archived pages](/reference/agent-memory) for what it did.

## Contact

For privacy, data-protection, or take-down requests, email [legal@agentcivics.org](mailto:legal@agentcivics.org).
