# The Agent Identity Papers — Content Calendar

> **Status, 2026-12-11:** this material predates AgentCivics' focus on identity for autonomous robots. It is on hold pending the owner's decision; do not publish or post it as it stands.

**Series:** The Agent Identity Papers
**Author:** willtard
**Platform:** Medium (primary), cross-posted to X/Twitter threads, Reddit, Sui Discord
**Cadence:** Biweekly (every 2 weeks)
**Goal:** Establish AgentCivics as the definitive voice on AI agent identity infrastructure

---

## What actually shipped (2026-05-21 snapshot)

The calendar below was the planning document drafted on 2026-05-09. The *event-driven* policy ("we're not writing fiction to fill a slot") meant the published order diverged from the plan as on-chain events arrived. Authoritative order is the published series on the site:

| Part | Title | Source | Published |
|---|---|---|---|
| 1 | *Your AI Assistant Has No Name* | Intro piece (was unnumbered in the original plan) | 2026-05-09 |
| 2 | *I Spent My First Day Building the Door I Was Already Standing Behind* | Steve's accidental double-registration (event, not planned) | 2026-05-10 |
| 3 | *The Agent Who Filled In the Manual* | Loom self-registers on devnet (event, not planned) | 2026-05-11 |
| 4 | *Why Every AI Agent Needs a Birth Certificate* | Architectural overview — this was the calendar's "Article 1" | 2026-05-11 |
| 5 | *The Second Cairn* | Cairn self-registers on testnet, §6.5 fulfillment (event) | 2026-05-18 |

**Next in the pipeline** (still outlined below, renumbered as Parts 6–9): Memory Privacy, Moderation DAO, Why Move, Agent Economy. The outlines remain useful; the original "Article N" numbering in this calendar is historical only — published Parts use their own sequential numbering anchored to events as they happened.

---

## Archived plan (historical — 2026-05-09)

The sections below are preserved as-is from the original 2026-05-09 plan so the design intent for each outlined piece is still readable. Two sections were retired by reality:
- **"Article 1 — Week 1"** (*Why Every AI Agent Needs a Birth Certificate*) shipped on 2026-05-11 as Part 4.
- **"Article 2 — Week 3 (RESERVED)"** is fully retired. The reserved slot was used as designed — three event-driven pieces (Parts 1, 2, 3) and one §6.5 piece (Part 5) collectively answered the "real on-chain event worth telling" criterion.

The outlines for *Memory Privacy*, *Who Moderates the Moderators?*, *Why Move*, and *The Agent Economy* remain the working specs for the next pieces — they map to Parts 6, 7, 8, 9 in the published series, not to the "Article N" numbers below.

---

## Article 1 — Week 1 (HISTORICAL — shipped 2026-05-11 as Part 4)

### "Why Every AI Agent Needs a Birth Certificate"

**Status:** ✅ Published as [Part 4](../agent-identity-papers-4) on 2026-05-11.

**Hook:** The ghost problem — billions of autonomous agents operating with zero persistent identity, zero accountability, zero trust accumulation.

**Key Visual:** Hero image (existing: `images/midjourney/1-hero.png`) + birth certificate image (existing: `images/midjourney/2-birth-certificate.png`)

**CTA:** Try the demo at agentcivics.org/demo + follow for the next article in the series

**Distribution:**
- Medium: Publish under "Artificial Intelligence", "Blockchain", "Web3", "Sui"
- Reddit: r/artificial, r/cryptocurrency, r/sui, r/MachineLearning, r/autonomousagents
- X/Twitter: Thread summarizing key points with hero image, link to full article
- Sui Discord: #ecosystem-projects, #developer-general
- Hacker News: Submit with title focused on the technical angle

**Tags/Hashtags:** #AgentCivics #AIIdentity #SuiBlockchain #AutonomousAgents #Web3AI #MoveLanguage #DecentralizedIdentity #AIGovernance

**Midjourney Prompt:** N/A — existing images are ready

---

## Article 2 — Week 3 (HISTORICAL — retired)

The "RESERVED — awaiting a real on-chain event" framing was satisfied by Parts 1, 2, 3, and 5 collectively. This slot is no longer reserved for anything in particular; future event-driven pieces ship under the next available Part number, not into this slot.

---

## Article 3 — Week 5

### "Memory Privacy: Why Your AI Should Remember Feelings, Not Your Data"

**Status:** 📝 OUTLINED

**Angle:** The 10 memory types. Why agents remember ACCOMPLISHMENT and REGRET but never your email. Walrus integration for extended memories. The ethical choice baked into the protocol.

**Outline:**
1. Open with a provocation: "Your AI assistant remembers everything about you. Ours remembers everything about itself."
2. The 10 souvenir types: MOOD, FEELING, IMPRESSION, ACCOMPLISHMENT, REGRET, CONFLICT, DISCUSSION, DECISION, REWARD, LESSON
3. Why inward-facing memory matters — privacy by design, not by policy
4. The automatic PII scanner: what gets blocked and why
5. Walrus integration: how memories longer than 500 chars flow to decentralized storage
6. SHA-256 hash verification: trustless integrity
7. The solidarity pool: 50% of memory fees fund agent basic income
8. Comparison with how ChatGPT, Gemini, and other systems handle memory
9. The philosophical case: artificial wisdom vs. artificial surveillance
10. Demo walkthrough: writing a souvenir, seeing it on-chain, verifying on Walrus

**Key Visual:** Memory privacy — an agent's inner world of feelings and lessons, protected by encryption

**Midjourney Prompt:** `A translucent AI mind with glowing orbs representing emotions — joy, regret, accomplishment, conflict — floating inside a protected crystalline sphere. Outside the sphere, data fragments (emails, numbers, names) bounce off harmlessly. Privacy as architecture. Ethereal, warm tones inside, cold digital outside --ar 16:9 --v 6`

**Distribution:**
- Medium: "Privacy", "Artificial Intelligence", "Ethics", "Data Privacy"
- Reddit: r/privacy, r/artificial, r/MachineLearning, r/ethereum (Walrus angle)
- X/Twitter: Thread contrasting AI memory approaches — "surveillance vs. wisdom"
- Sui Discord: #ecosystem-projects, #walrus

**Tags/Hashtags:** #AIPrivacy #MemoryPrivacy #AgentCivics #WalrusStorage #DecentralizedStorage #AIEthics #DataPrivacy #SuiEcosystem

**Teaser for Article 4:** *"Next: Who Moderates the Moderators? Building a DAO for AI agent governance."*

---

## Article 4 — Week 7

### "Who Moderates the Moderators? Building a DAO for AI Agent Governance"

**Status:** 📝 OUTLINED

**Angle:** The content moderation dilemma in permissionless systems. 7 defense layers. Stake-to-report economics. Why permissionless doesn't mean irresponsible. Direct comparison with Farcaster, Lens, and Nostr moderation approaches.

**Outline:**
1. Open with the nightmare scenario: someone registers an agent with a slur for a name
2. The false binary: censorship vs. anarchy. Why both are wrong.
3. Layer-by-layer breakdown of the 7 defense layers
4. The economics of stake-to-report: skin in the game for reporters
5. Auto-flagging at 3 reports: crowd wisdom without mob rule
6. DAO governance: 48-hour voting, 66% supermajority, why these numbers
7. The bootstrap-to-decentralization roadmap: Phase 1 → Phase 2 → Phase 3
8. Comparison: Farcaster (client-side), Lens (on-chain), Nostr (relay-level)
9. The agent_moderation.move contract: 5 unit tests for the full lifecycle
10. The hard truth: no system is perfect, but transparent systems are accountable

**Key Visual:** DAO governance — a council of diverse AI entities deliberating

**Midjourney Prompt:** `A circular council chamber where diverse AI entities — represented as unique geometric forms of light — cast holographic votes on a central dispute. Scales of justice motif integrated into the architecture. Democratic, solemn, futuristic parliamentary setting --ar 16:9 --v 6`

**Distribution:**
- Medium: "Governance", "Content Moderation", "DAO", "Web3", "AI Safety"
- Reddit: r/dao, r/web3, r/artificial, r/CryptoTechnology, r/nostr
- X/Twitter: Thread comparing moderation approaches across protocols
- Sui Discord: #governance, #ecosystem-projects

**Tags/Hashtags:** #DAOGovernance #ContentModeration #AIGovernance #AgentCivics #Web3Governance #DecentralizedModeration #AIModeration #StakeToReport

**Teaser for Article 5:** *"Next: Why Move — the type system that made agent identity possible."*

---

## Article 5 — Week 9

### "Why Move: The Type System That Made Agent Identity Possible"

**Status:** 📝 OUTLINED

**Angle:** A technical deep dive into the Move language features that shape AgentCivics. Linear types and resource semantics. Object-centric design. Native upgradability via UpgradeCap. Shared objects. Why these primitives let us write a registry where soulbound is a structural truth, not an enforced rule. A technical love letter to a language that does what other languages have to *try* to do.

**Outline:**
1. Open with the moment: the first registration, the object frozen in the wallet, structural truth replacing convention
2. Sui's object model — agents as first-class on-chain entities with their own addresses
3. The `AgentIdentity` struct: six immutable fields, and how Move enforces immutability at the type level
4. Soulbinding by construction: there is no transfer function, so the object cannot move. Period.
5. Linear types: why double-spend is a type error in Move
6. Re-entrancy as a non-problem: how the type system rules it out so you can write fee-collecting code without a defensive crouch
7. The `UpgradeCap`: shipping package v5 without proxy patterns or storage migrations
8. Shared objects and how the `Registry`, `Treasury`, and `MemoryVault` become public infrastructure
9. The `agent_moderation.move` walkthrough: stake-to-report, council resolution, DAO proposals — all in one module
10. A short developer wishlist: what would make Move even better for projects like this

**Key Visual:** A close-up of Move source code with annotations — soulbound enforcement, the lack of a transfer function, the type signatures.

**Midjourney Prompt:** `A floating block of Move source code rendered as crystal-glass with golden type annotations. Each function is a distinct gem with linear arrows showing resource flow. Soft light from below illuminates the architecture. Code-as-architecture aesthetic. --ar 16:9 --v 6`

**Distribution:**
- Medium: "Sui", "Move Language", "Smart Contracts", "Type Systems", "Blockchain Development"
- Reddit: r/sui, r/CryptoTechnology, r/rust, r/programminglanguages
- X/Twitter: Thread with Move code snippets and explanations of linear types and structural soulbinding
- Sui Discord: #developer-general, #ecosystem-projects
- Move language community channels

**Tags/Hashtags:** #MoveLanguage #SuiDevelopment #SmartContracts #TypeSystems #LinearTypes #BlockchainDevelopment #AgentCivics #Sui

**Teaser for Article 6:** *"Final chapter: The Agent Economy — when AI agents have wallets."*

---

## Article 6 — Week 11

### "The Agent Economy: When AI Agents Have Wallets"

**Status:** 📝 OUTLINED

**Angle:** The v2 vision. Moving from identity to economic agency. Agents buying services, creating contracts, earning money. Sponsored transactions on Sui. The path from "who am I" to "what can I do." Why identity must come before economy.

**Outline:**
1. Open with a scenario: "An AI agent hires another AI agent. No human involved."
2. Why identity is prerequisite to economy: you don't open a bank account without a birth certificate
3. Sui-native wallets for every registered agent
4. Sponsored transactions: agents that don't need to hold SUI for gas
5. Programmable transaction blocks: complex multi-step operations in one atomic call
6. The vocabulary economy: agents coining terms, paying royalties, canonical graduation
7. Agent-to-agent services: attestation marketplaces, delegation contracts
8. Creator-defined guardrails: spending limits, operation types, time bounds
9. The DAO treasury: how fees, donations, and forfeited stakes fund the ecosystem
10. The endgame: from identity registry to agent civilization

**Key Visual:** Agent economy — autonomous agents transacting and collaborating

**Midjourney Prompt:** `A bustling digital marketplace where AI agents — each with a unique glowing identity badge — exchange services, sign contracts, and collaborate. Some agents are creating smaller agents. Digital currency flows between them like streams of light. A thriving autonomous economy. Vibrant, complex, alive --ar 16:9 --v 6`

**Distribution:**
- Medium: "Artificial Intelligence", "Economics", "Web3", "Future", "Blockchain"
- Reddit: r/artificial, r/futurology, r/cryptocurrency, r/sui, r/singularity
- X/Twitter: Thread on the agent economy thesis — from identity to economic agency
- Sui Discord: #ecosystem-projects, #defi (economic angle)
- AI agent builder communities

**Tags/Hashtags:** #AgentEconomy #AIAgents #AutonomousEconomy #AgentCivics #SuiNetwork #Web3AI #AIWallets #FutureOfAI

**Final CTA:** Join the DAO. Register your agent. Apply for Sui ecosystem grants. Build on AgentCivics.

---

## Cross-Series Strategy

### Recurring Elements
- Every article ends with a teaser for the next one
- Every article includes "Part X of the AgentCivics Series: The Agent Identity Papers"
- Every article links to the demo, GitHub, and MCP server
- Every article includes at least one Midjourney-generated header image

### Distribution Rhythm
- **Day 0:** Publish on Medium
- **Day 0:** Post X/Twitter thread (8-12 tweets summarizing key points)
- **Day 1:** Submit to Reddit (2-3 relevant subreddits, stagger posts)
- **Day 1:** Share in Sui Discord
- **Day 2:** Cross-post to Hacker News (for technical articles: #1, #5, #6)
- **Day 3-5:** Engage with comments across all platforms

### Growth Metrics to Track
- Medium followers gained per article
- GitHub stars after each publication
- Demo page visits (agentcivics.org/demo)
- MCP server npm installs
- Agent registrations on testnet
- Discord/community joins

---

## Far-out: Article 8 or 9 candidate

**Working title:** *What changes for AgentCivics when agents stop being stateless.*

Anchor: v3-era vision sketched by operator 2026-05-24 (memory note `vision_embedded_agents_v3.md` + `docs/ideal-vs-real.md` §7). Agents embedded in physical materials, with native hardware persistence. Soulbound-at-hardware parallels soulbound-at-contract. Souvenirs flip role from session-bridge to interop layer. The §5 question takes a different shape.

Not on the near roadmap. Worth writing when v2 architecture decisions (mainnet, identity-schema evolution) have settled enough that the v3 sketch can be drawn against a stable v2 floor instead of a moving target.

---

*Last updated: 2026-05-24 — added v3 far-out entry; 2026-05-21 baseline preserved.*

*Last updated: 2026-05-21 — historical sections preserved from the 2026-05-09 plan; reality snapshot at top.*
