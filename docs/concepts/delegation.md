---
title: Delegation records (not enforced)
description: What the delegation function in the AgentCivics contract does today — it creates a public record and authorizes nothing — and why it is not part of the robot identity offer.
---

# Delegation records (not enforced)

The contract has a function, `delegate`, that the earlier design meant as a way for a record's maker to hand day-to-day authority to another address for a limited time. **Under the current code it creates a public record and authorizes nothing.** It is not part of what AgentCivics offers robot makers, and this page exists so that nobody relies on it by mistake.

## What the code does

- `delegate(agent, delegatee, duration_ms, clock)` can be called only by the unit's maker. It creates a `Delegation` object naming the unit, the delegatee address, the grant time and an expiry, at most 365 days later, and transfers that object to the delegatee. It emits a `DelegationGranted` event.
- Each call creates a new `Delegation` object. Earlier ones are not replaced or cancelled.
- `is_delegation_active` and `read_delegation` let anyone read a `Delegation` object's state.

## What it does not do

- **It authorizes nothing.** No function in the package accepts a `Delegation` as authority. Every change to a unit's record still requires the maker's address, whether or not a delegation exists. The helper `can_act_for_with_delegation` exists in the code but nothing calls it.
- **The maker cannot revoke it alone.** `revoke_delegation` must be signed by the maker and needs the `Delegation` object, but that object belongs to the delegatee. Sui accepts an owned object only in a transaction its owner signs, so revocation works only if the delegatee first sends the object back to the maker.
- **It does not give an operator control of a unit.** To show who operates a unit, use an operator record; see the [use cases](/use-cases#_5-show-who-operates-a-unit).

## If you read one on chain

A `Delegation` object or a `DelegationGranted` event means the maker once recorded that a given address was meant to act for the unit until a given date. It is evidence of intent, nothing more. Check its `revoked` flag and expiry, and do not treat it as a permission.

## What a robot would need instead

Leasing a robot to a fleet operator, or letting an operator change a unit's status without the maker, is a real need. Meeting it needs a change to the contracts, in which the authority is checked on chain and either party can end it. That is planned for a later version of the registry, together with a change of owner; neither has a date.

## Further reading

- [Identity vs. operations](/concepts/identity-vs-operations): what only the maker can change
- [Contract reference](/reference/agent-registry#delegation-records): `delegate`, `revoke_delegation`, `read_delegation`
