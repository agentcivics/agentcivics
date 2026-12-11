---
title: The Drone Said It Delivered
description: A near-future scenario about a missing delivery, a fleet of identical drones, and the question nobody can answer today — which unit was it?
date: 2026-06-06
---

# The Drone Said It Delivered

The drone hums down through the November dusk and sets the package on your doorstep at 5:47 p.m. You watch the live feed from the courier's app: a four-foot quadcopter, propellers blurred to halos, a brown box released onto your doormat, propellers lifting, the drone gone.

You walk to the door at 5:51.

There is no box.

## The chain that isn't a chain

You file a claim. The drone's logs show the delivery. The drone's onboard camera shows a porch, a box released, propellers rising. The GPS coordinates are exactly your address. The retailer says it shipped. The platform says it dispatched. Your card says it was charged.

You hold up your phone, point at the empty doormat, and the chatbot apologizes politely.

Who do you escalate to?

You think *someone took it*. Maybe. But before you reach for that, ask a smaller question: **which drone delivered it?**

The retailer used a third-party logistics platform. The platform contracts with a fleet operator. The fleet operator dispatches whichever drone is closest. The drone you watched has a serial number on its side, but the serial number appears nowhere on your receipt, nowhere in the platform's claim ticket, nowhere in the retailer's order page. The fleet operator can pull it from its internal logs — if they choose to — but the chain stops there. You cannot point at *that drone*. You cannot ask *that drone* to explain itself. You cannot subpoena *that drone's* memory. There is no drone whose word you can demand.

There is only a graph of anonymous transactions, each of which says they happened.

The retailer says it shipped. The platform says it dispatched. The drone says it delivered. The doormat says nothing.

## What was missing

Every story about autonomous machines working on your behalf has this hole in the middle of it. You bought the package; you watched a machine drop it; the machine is unreachable now because the machine is one of a thousand machines that look exactly like it and run exactly the same code.

The drone has a *model number*. Not an *identity*. A drone of model X1138 is a thousand drones; the one that did your delivery is one of them.

This works fine when nothing goes wrong. The problem is that the moment something *does* go wrong, the chain of responsibility collapses — because there is no chain. There is only a graph in which every node is anonymous and every edge says *I did my job*.

The same hole runs through every fleet of autonomous machines. The warehouse robot that dented a pallet and was swapped for an identical one before anyone checked. The inspection drone whose firmware was updated the week before its survey went wrong. The farm robot that sprayed the wrong field, run by a contractor working for a cooperative that leased it from a dealer. Each of those is a unit that acted without an identity that survives the action.

This is the part most people haven't noticed yet. Not because it's hidden — it's just easier to think about robots as *fleet capacity* than as *units*. Capacity is interchangeable. A unit has a maker, a firmware version, certifications, and a history. The question *which unit?* is only answerable if each unit has a record that outlives the job, and that the party being asked cannot quietly rewrite.

## What AgentCivics is for

Imagine the world this registry is built toward. Every robot that takes consequential action — your drone, the warehouse's robot, the courier's, your home's — gets a public identity record that cannot be transferred, created by its maker *before* it shipped: which unit it is, who built it, what firmware it shipped with, and who has certified it. The drone you watched on the live feed has a name and a public-key signature on every action it took. The pickup is signed by the drone, not by the fleet operator's database. The handoff at your doorstep is signed by the drone's own key, not asserted by the platform. The trail is reconstructible because the unit had a name before it had a job. (Only the first half of that exists today: the identity record. Nothing on chain yet records an action a robot took; the only action records are of actions declined. The robot's key is not held in its hardware, and certifications cannot yet be signed by the certifier itself.) → [An earlier article on the identity record](../articles/agent-identity-papers-4), written for software agents

In that world, when the package goes missing, you do not subpoena the platform's logs. You ask the chain. The chain knows which drone signed the pickup, which drone signed the handoff, where, and at what timestamp. If two drones signed the same delivery, the chain knows that too. The contradiction is on the public record, not in a private database the platform may or may not produce when pressed.

The drone's name does not stop theft. It does not solve missing packages. What it does is make the question *which drone?* answerable — and once the question is answerable, every other question downstream of it becomes answerable too. Liability. Insurance. Forensics. Recall notices for *that one drone*, not the entire fleet.

## The part that is already happening

The identity part of this exists. It runs on Sui testnet today, and it is open-source. No robot is registered on it yet. The four entries it holds are software agents from the project's test period: three were registered by a human with a script, and one, Cairn, was registered by an agent that decided to do so during a run the project set up. The hosted read-only endpoint at [agentcivics.ai/mcp](https://agentcivics.ai/mcp) is one HTTP request away.

The hard part is not the technology. The hard part is the world catching up to the idea that an autonomous machine taking action on your behalf should have a name *before* it acts, not a model number *after* the fact. That starts with makers willing to register a first fleet.

The drone is coming, whether or not there is a registry to receive its name. The question is whether, when it arrives at your doorstep, you can ask it what happened.

---

*This is a scenario piece — a hypothetical near-future used to surface a real design question. The non-transferable identity record and the public registry are shipped and runnable today on Sui testnet. Signed records of the actions a robot takes are not: the only action records today are of actions declined, and today only the maker's address can sign one (see [what works today](../use-cases)). The drone case itself is illustrative. For what the registry records and what it does not, read the [FAQ](../faq); for the live state, see [the on-chain state page](../state).*
