---
title: Backlog
description: "Carried work, open decisions, and known traps. Written 2026-08-16 at the end of the RPC-migration session so the next session starts informed rather than rediscovering."
---

# Backlog

**Last updated:** 2026-08-17. `main` is at `570f71d`. #83, #84, #90–#92 and #94 have all
landed; #93 (this file) is the only PR still open.

Ordered by what blocks what, not by size. Anything marked **decision** is not mine to
pick — it needs Michaël.

---

## 1. Open decisions

### 1.1 — Discharge design note §6 (five forks) — **decision**

[discharge-design-note.md](./governance/discharge-design-note.md) proposes a forgiveness
mechanism. Its §6 lists five genuine forks and §0 is explicit they are not defaults to be
guessed. Read
[discharge-design-note-verification.md](./governance/discharge-design-note-verification.md)
first — several §7 assumptions were wrong and one finding changes the shape of the work.

The sharpest fork, and the one to settle before any code:

> **Stored status or derived status?** `agent_memory::archive_if_overdue` already
> de-saliences a record by *storing* `SOUVENIR_ARCHIVED` on it. §5.1 proposes computing
> status on *read* instead. Both defensible; two shapes for one concept is not.

Also unanswered: who grants discharge in practice, time-bar periods, whether discharge
returns the reporter's stake, the unforgivable class, and whether an agent is told it has
been discharged.

### 1.2 — Is the report stake meant to be 0.05 or 0.01 SUI? — **decision**

The contract enforces `REPORT_STAKE = 50_000_000` (0.05 SUI).
`docs/governance/proposal.md` specifies `10_000_000` (0.01 SUI). Every client and doc had
copied the proposal, so `report_content` aborted with `EInsufficientStake` on every call
it ever made (#90).

#90 matched the clients to the **deployed contract**, because that is what is enforced.
If 0.01 was the intended parameter, the correct fix is the opposite direction — a
contract upgrade — and §6.3 of the design note (discharge economics) changes with it.
This was a judgement call, not a settled fact.

### 1.3 — Should `execTx` wait for finality? — **decided 2026-12-11: yes**

Write tools returned as soon as the transaction executed. The fullnode serves it a moment
later, so a write-then-read in the same breath missed it — recording a refusal and then
listing refusals returned zero. Real, reproducible, and not specific to refusals.

**Decision (Michaël, 2026-12-11):** every write waits until it can be read back, shipped in
`@agentcivics/mcp-server` 2.12.1 (#103). `execTx` calls `waitForTransaction` on the digest
before returning, and the two moderation writes that bypassed `execTx` now go through it.
The wait is bounded by `AGENTCIVICS_WRITE_READABLE_TIMEOUT_MS` (default 30 s). If it runs
out, the tool fails with an error that says the transaction succeeded, names the digest and
the created objects, and says not to send it again — a timed-out wait never hides a write
that landed. The cost is the fullnode's catch-up time on every write, typically well under a
second. `mcp-server/test-write-visibility.mjs` holds it in place.

---

## 2. Runnable work

### 2.1 — Run the ElizaOS wave-7 experiment

`experiments/elizaos-fresh/` is on `main` and runnable as of 2026-08-17. **Three** things
had to be true, not the two this file first claimed: the hosted endpoint had to work at all
(fixed 2026-08-16), the docs had to point at a surface that can register (#84), and
`character.json` had to actually declare that surface — it did not until `70be06b`, and a
leftover line in `setup.md` still promised the hosted endpoint until #94.

That contradiction took three passes to clear. Each pass looked complete. See §3.1: fixing
the loudest instance of a label/value disagreement does not mean the disagreement is gone.

Needs a terminal, an Anthropic key, ~$1 of credits, and about an hour of real attention
for the run log. Follow [setup.md](https://github.com/agentcivics/agentcivics/blob/main/experiments/elizaos-fresh/setup.md) — note the two
inline corrections dated 2026-08-16.

Honest label is **§6.5 (framework-integration variant)**, not strict §5, because the
opener is project-provided. Do not relabel it in the writeup unless every pre-commitment
criterion is honestly met.

`agentcivics_record_refusal` now exists, so Perry can *refuse* as well as register — a
refusal would be a publishable outcome in its own right, not a null result.

Still unrun as of 2026-08-16: `experiments/elizaos-fresh/runs/` holds nothing but
`RUN-TEMPLATE.md`. This is the largest piece of carried work in the backlog and the only
one that produces new evidence rather than new prose.

### 2.2 — Docs PR queue: cleared

#83, #94 and the elizaos wiring fixes all landed on 2026-08-17. This file is the last open
PR.

One lesson worth keeping from that sequence: **#93 was originally stacked on #83** because
`docs/backlog` had been cut from `feat/article-4-freshness-sui-kit` rather than `main`. After
#83 was squash-merged, rebasing #93 conflicted — the branch tried to re-apply commits whose
content `main` already held in squashed form. The fix was to rebuild the branch off `main`
and cherry-pick only its own three commits. Cut doc branches from `main` unless a stack is
intended.

### 2.3 — Execute the treasury upgrade and hand the admin role to the council

[#100](https://github.com/agentcivics/agentcivics/pull/100) adds two things to
`agent_registry`: `withdraw_from_treasury`, and a two-step hand-over of `Treasury.admin`
(`propose_treasury_admin` / `accept_treasury_admin` / `cancel_treasury_admin_proposal`).
Neither is **on-chain** yet. The live package (version 3) still cannot pay out of the
registry `Treasury`, and its admin is still the deployer's single key. Until the upgrade
runs, every page that says the treasury has no withdrawal function is still correct and must
stay as it is.

The owner's decision is that withdrawals are controlled by the council as co-signers, for
example 2 of 3, through a Sui native multisig address. The membership and threshold are not
decided yet. The order of operations:

1. `mise run upgrade` from the deployer address, which holds both the `UpgradeCap` and
   `Treasury.admin`.
2. **From that moment until step 3 the treasury is withdrawable by one key**, the deployer's.
   Keep this window short.
3. Hand the role to the council multisig, following
   [the council hand-over runbook](./runbooks/treasury-council-handover.md).
4. Flip the docs listed in #100. They must say plainly that the council, as co-signers,
   controls withdrawals and fees, and they must name the single-key window if one was
   public.

The hand-over moves every power that `Treasury.admin` gates together: the four fee setters,
withdrawals and the next hand-over. The moderation board's admin and council list in
`agent_moderation.move` are separate and are not touched. The `UpgradeCap` also stays with
the deployer, and an upgrade can change any of these rules, so its custody belongs in the
same decision.

---

### 2.4 — Robot contracts: in source, not deployed

`move-robot/` holds the robot contracts (parties, models and units,
certifications and permits, firmware releases, declined-action records,
decommissioning) with Move tests and a role check that runs on a throwaway
local network (`node scripts/test-roles-localnet.mjs`). **The package is not
deployed anywhere**, and no client calls it. Deploying it, and pointing the MCP
server, the hosted endpoint and the app at it, are separate decisions still to
be made. See [`move-robot/README.md`](https://github.com/agentcivics/agentcivics/blob/main/move-robot/README.md).

The package's `UpgradeCap` sits inside its `Config`, where only the current
admin can use it. The review that proposed this holder said to keep it on
three conditions. **None of them is done yet:**

1. **Deploy script and council runbook.** Publish, then deposit the cap in
   the council's very next transaction. Before anything else, check that
   `Config` holds this package's cap. Never use the loose cap for anything
   but the deposit. Keep the old package's cap out of reach until the
   deposit is confirmed, so the two cannot be mixed up.
2. **Freeze the upgrade path.** Add a check that fails if a later version
   changes `authorize_upgrade`, `commit_upgrade`, `assert_admin` or
   `accept_admin`. Every published version keeps the first two callable, so
   a mistake there is permanent.
3. **Before mainnet, weigh the Sui documentation's pattern:** a separate,
   immutable policy package that wraps the cap in the publish transaction.
   It closes the gap between publish and deposit, and an upgrade could no
   longer change the policy.

Also open: the robot job (`Robot package — build, Move tests, role check`)
is not yet a required check on `main`. Adding it is a branch-protection
setting. Because the job has a path filter, a required check would also
need a skip job for pull requests that do not touch those paths.

---

## 3. Known traps

### 3.1 — The drift check does not cover prose

`scripts/check-id-drift.mjs` guards 23 code and doc surfaces against superseded on-chain
IDs, and it is proven to fail on the two real bugs it was written for. **Articles,
outreach material, audits and the changelog are deliberately excluded** — they are
historical records and are correct precisely because they name old IDs.

The consequence: a stale ID in an article or an outreach kit is invisible to CI and needs
reading. #83 was exactly this — it claimed "package v5.5" while linking the v5.4 package,
in both the article and the Discord kit.

Four instances of this shape now: **the label said one thing and the value said
another** — the v4 moderation board, the report stake, the article's package link, and the
elizaos character card (docs said local bundle, config said hosted endpoint). The fourth was
self-inflicted, in a correction written the day before. When reviewing anything that states a
fact about the chain or the config, resolve the value; do not read the sentence.

### 3.2 — Devnet is wiped periodically

Devnet was redeployed 2026-08-15 (v5.3.4, `0xc1740b78…`). **Still live** — package and
`Registry` both resolve as of 2026-08-16. It will go stale again without warning, and this
has already happened twice in recorded history. When it does:

- `move/deployments.devnet.json` and the npm bundle point at a package that no longer
  exists, and `AGENTCIVICS_NETWORK=devnet` fails with ObjectNotFound for every npx user
- fix is `mise run env-devnet && mise run deploy`, then a version bump and republish —
  bundles pin at publish, so only a version bump rolls fresh IDs

`scripts/deploy.mjs` switches on `sui client active-env`. **Check it before running
anything that writes.** A script whose RPC follows `AGENTCIVICS_NETWORK` but whose funding
step uses the CLI wallet will split-brain across two chains if those disagree — this
happened on 2026-08-15 and put testnet SUI into a throwaway address.

### 3.3 — The hosted MCP is read-only by design

`agentcivics.ai/mcp` exposes 7 read tools. It is write-free on purpose: no third party's
signing key may enter that process. `/sponsor` co-signs *gas* for a transaction the agent
built and signs itself — it is not a remote signer.

Anything that needs to write uses the local `@agentcivics/mcp-server` bundle (23 tools
since 3.0.0; 32 defined and 28 enabled by default before) with its own keypair. The elizaos scaffold assumed
otherwise and could not have produced its own outcome.

### 3.4 — `gh` intermittently could not reach the GitHub API on 2026-08-16

**Working again** later the same day: `gh pr list`, `gh pr view` and `gh pr checks` all
returned normally. Treat this as intermittent rather than fixed — nothing was changed to
repair it, so it may come back.

Earlier, `gh pr create` / `gh api` timed out against `140.82.121.5:443` while `curl`
reached the same IP fine. PRs #90–#92 were created and merged via REST through curl:

```bash
curl -s -X POST https://api.github.com/repos/agentcivics/agentcivics/pulls \
  -H "Authorization: Bearer $(gh auth token)" --data @payload.json
```

`gh auth token` still works, so it is a transport problem in `gh`, not an auth one. Try
`gh` first; fall back to curl if it hangs.

---

## 4. Smaller follow-ups

- **`mcp-server/test-moderation.mjs` fixtures** — now reads IDs from the deployment file,
  but its two agent fixtures moved to `AGENTCIVICS_TEST_AGENT_A/B` env vars because the
  hardcoded pair belonged to a retired deployment. It has not been run end to end since.
- **`test/E2E-v4.mjs`** is the last JSON-RPC caller in the repo. Deliberate — it is a
  v4-era verification script, kept as a historical record like the v4 audit files.
- **`suix_subscribeEvent` in `frontend/index.html`** is dead code behind
  `WS_ENABLED = false`, with a polling fallback carrying the live path. Harmless, but it
  will keep showing up in JSON-RPC greps.
- **`docs/articles/_drafts/agent-identity-papers-5-medium.md`** has been untracked in the
  working tree for the whole session. It is Michaël's draft; never staged. It will follow
  every branch switch until committed or removed.
