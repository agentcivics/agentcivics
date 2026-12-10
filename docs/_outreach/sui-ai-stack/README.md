# Cross-post drafts — the agent-permissions angle

Occasion-driven rather than article-driven. Sui published [sui.io/ai](https://www.sui.io/ai); its agent section describes *"offchain agents that act with onchain permissions and workflows under rules that you define."* AgentCivics has shipped that pattern since v5, so the post leads with the Move object rather than with the project.

**Sui Discord kit:** [sui-discord.md](./sui-discord.md)

## Why this is separate from the part-4 kit

[part-4](../part-4/) is the project introduction — *what AgentCivics is and why it is on Sui*. This one is a pattern contribution — *here is a working implementation of a thing the platform is advocating in the abstract*. Different opening, different ask, and it can be posted to an audience that already knows the project.

If someone reads this post and wants the project overview, part-4's article link is the follow-up, not the lead.

## On-topic

- The `Delegation` struct and the rules around it: creator-only grant, 365-day contract-enforced ceiling, refused for a dead agent
- What a `Delegation` is and is not: a verifiable record a caller can check with `can_act_for_with_delegation`, not authority the chain enforces (no other module calls that check, and it does not look at `is_dead`)
- The permit-vs-delegation split — a third-party-issued scoped capability as a separate object from the creator's grant
- `set_agent_wallet` as the "agent-native wallet" split
- Two open, genuine questions — saying so is the strongest part of the post:
  - Is 365 days the right horizon? It is a guess.
  - How should revocation work? `delegate()` transfers the object to the delegatee, but `revoke_delegation()` needs `&mut Delegation` and sender == creator, so the creator cannot revoke without the object being handed back. Permits have the same shape (sent to the agent's creator, revocable only by the issuer). This is a real design gap, not a rhetorical one.

## Off-topic

- **Any claim that Sui's stack has a gap.** Even if true, it is theirs to say, and asserting it reads as telling a platform what it forgot.
- **Implying Sui has seen, reviewed or endorsed this.** They have not.
- Positioning against SuiNS. If raised, the honest answer is that SuiNS names an address while this records an identity with lineage and history; they compose.
- Mainnet.
- The §5 / §6.5 honesty framing — it is Part 5's subject, and it dilutes a focused technical post.

## Freshness

Every factual claim was verified against the code on 2026-12-10:

| Claim | Source |
|---|---|
| `Delegation` fields | `agent_registry.move` |
| creator-only grant | `assert!(ctx.sender() == agent.creator, EOnlyCreator)` |
| 365-day ceiling | `MAX_DELEGATION_MS = 31_536_000_000` |
| dead-checked at grant | `delegate`: `assert!(!agent.is_dead, EAgentDeceased)` |
| revocation needs the object back | `delegate` ends with `transfer::transfer(delegation, delegatee)`; `revoke_delegation` takes `&mut Delegation` and asserts sender == creator |
| permits: same shape | `issue_permit_entry` transfers to `agent.creator`; `revoke_permit` asserts sender == `permit.issuer` |
| delegation is opt-in, not enforced | `can_act_for_with_delegation` has no caller in `move/sources/`, and does not check `is_dead` |
| permits and delegation always separate | both present in the Solidity contracts before the Move rewrite and in the first Move commit (`63606ff`), so the post makes no "first version" claim |
| ~seven months on testnet | v5 deployed 2026-05-10 (`move/deployments.json` `deployedAt`) |
| 500-char Walrus threshold | `MAX_CONTENT_LEN: u64 = 500` |
| package `0xa0c4c393…c9ec` | `move/deployments.json` `packageId` (v5.5) |

Re-verify the package ID against [/docs/state](https://agentcivics.org/docs/state) before posting — and re-read the sui.io/ai quote against the live page, since quoting it wrongly in that server would be the worst possible first impression.

## Tracking

| Surface | Posted at | URL |
|---|---|---|
| Sui Discord | | |
