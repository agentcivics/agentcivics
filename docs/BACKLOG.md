---
title: Backlog
description: "Carried work, open decisions, and known traps. Written 2026-08-16 at the end of the RPC-migration session so the next session starts informed rather than rediscovering."
---

# Backlog

**Last updated:** 2026-12-15: §2.3 now plans the earlier package's upgrade and its hand-over
to the council. On 2026-12-11, for the robot focus: §1.1, §1.2 and the moderation item in §4
are moot, §2.1 is on hold, tool counts are corrected, and §5 lists the open items from the
December rewrites. Everything older is kept as written.

Since 2026-12-11 AgentCivics gives public identity records to autonomous robots. The memory,
reputation and moderation modules are no longer offered (they stay callable on chain), and
MCP server 3.0.0 has 18 tools; 2.12.1 is the last version with the earlier tools.

Ordered by what blocks what, not by size. Anything marked **decision** is not mine to
pick — it needs Michaël.

---

## 1. Open decisions

### 1.1 — Discharge design note §6 (five forks) — **moot (2026-12-11)**

> Moot: the note concerns forgiveness for reported content and souvenirs, which belong to
> the moderation and memory features the project no longer offers. The note and its
> verification are archived. Kept below as written.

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

### 1.2 — Is the report stake meant to be 0.05 or 0.01 SUI? — **moot (2026-12-11)**

> Moot: on-chain reporting is no longer offered; reports go by email under the Terms of
> Service (#104), and MCP 3.0.0 removed `report_content`'s tool. The contract still enforces
> 0.05 SUI for anyone who calls it directly. Kept below as written.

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

### 2.1 — Run the ElizaOS wave-7 experiment — **on hold (2026-12-11)**

> On hold: it measures a software agent deciding to register, the opposite of a robot
> registered by its maker. Working assumption, not yet confirmed by the owner: no new work
> on the "agent decided" programme, which stays online as dated history. The scaffold also
> uses MCP 2.x tool names. Kept below as written.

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

### 2.3 — Upgrade the earlier package and hand it to the council

[#100](https://github.com/agentcivics/agentcivics/pull/100) (merged 2026-12-11) adds two
things to `agent_registry`: `withdraw_from_treasury`, and a two-step hand-over of
`Treasury.admin` (`propose_treasury_admin` / `accept_treasury_admin` /
`cancel_treasury_admin_proposal`). Neither is **on chain** yet. The earlier package on testnet
(version 3, `0xa0c4c393…c9ec`) still cannot pay out of the registry `Treasury`, its admin is
still the deployer's single key, and the deployer still holds its `UpgradeCap`. Until the steps
below run, every page that says so is still correct and must stay as it is.

The owner's decision (2026-12-15): upgrade it, and hand both the treasury admin role and the
upgrade key to the council, the same 2-of-3 multisig that administers the robot package
(`0xeab2e573…105a`, see `move-robot/council.testnet.json`). The owner signs every
transaction. The steps are in [the owner steps](./runbooks/earlier-package-council-handover.md):
one setup block, then one command per step (`scripts/earlier-package-handover.mjs`), each of
which checks the chain, shows a dry run and waits for a typed word before it sends anything.
The earlier version, one block of commands per step, stays as
[the manual fallback](./runbooks/earlier-package-council-handover-manual.md); a second worker
reviewed that one in three passes, the last on commit `4948928`. The order:

1. The deployer upgrades the package to `main` (`038199f`): version 4. Not `mise run upgrade`,
   which uses whichever `sui` is first on `PATH`; `scripts/upgrade.mjs` also had a 1 SUI gas
   budget, which testnet refuses for this upgrade (fixed to 2 SUI).
2. The deployer proposes the council as treasury admin.
3. The council accepts, with 2 of 3 signatures.
4. The deployer sends the `UpgradeCap` to the council address, after checking that address
   three ways (recomputed from the council file, equal to the treasury admin the council just
   signed for, equal to the literal in the command). This step is one-way.
5. Dry runs on testnet show the deployer refused (abort 22, and the key is not its own) and the
   council able to change a fee and to upgrade.

**Single-key window:** from step 1 to step 3 the deployer alone can withdraw, change fees and
propose another admin. It cannot be zero (the hand-over functions only exist once the upgrade
lands) and is kept to minutes by running steps 1–3 in one sitting. The treasury balance was 0
on 2026-12-15.

**What keeps working:** nothing published has to change for it to keep working. MCP server
3.0.0, the hosted endpoint and the dapp call `0xa0c4c393…c9ec`, which keeps running version 3's
code against the same shared objects; fees paid through it land in the same `Treasury`, which
then only the council can pay out (through the version 4 ID). Rehearsed on a local network for
`verify_agent`, `issue_attestation_entry`, `issue_permit_entry`, `register_affiliation_entry`,
`donate`, `agent_memory::gift` and `register_agent`.

**After the steps run**, one pull request records them. What becomes false is listed in the pull
request that added the owner steps; in short:

- the records: `move/deployments.json` (package ID, version, digest), `move/Published.toml`,
  `docs/state.md` (regenerated), and, if the package ID is bumped, the copies the drift check
  compares (root `deployments.json`, `workers/src/deployment.json`, `frontend/index.html`,
  `monitoring/index.html`, the MCP server bundle). `ORIGINAL_PKG_ID` does not change;
- every sentence that says the treasury has no withdrawal function, that the deployer is the
  treasury admin, or that the deployer holds the upgrade key: `CLAUDE.md`, `CHANGELOG.md`, the
  FAQ, the manifesto, `get-started`, `contributing`, `concepts/civil-registry`,
  `reference/agent-registry`, `monitoring/index.html`, and the `donate` tool description in the
  MCP server (published in 3.0.0, so it needs a new release);
- every sentence that says the treasury "cannot pay out yet", that the deployer upgrades the
  contracts, or that `mise run upgrade` upgrades testnet (after step 4 only the council can):
  also `concepts/attestations`, `guides/issue-attestation`, `security`, `guides/deploy-contracts`,
  and the MCP server README; the historical audit (`audits/final-audit.md`, S-6) gets a dated
  note at most;
- the new treasury events (`TreasuryWithdrawal`, `TreasuryAdmin*`) are typed under the version 4
  package ID, not the original ID; the registry reference must say so.

`scripts/upgrade.mjs` now refuses up front when the active address does not own the
`UpgradeCap`. The moderation board's admin role stays with the deployer: `agent_moderation` has
no function to hand it on (only `add_council_member` / `remove_council_member`), so moving it
would need another upgrade.

---

### 2.4 — Robot contracts: published on testnet, no client yet

`move-robot/` holds the robot contracts (parties, models and units,
certifications and permits, firmware releases, declined-action records,
decommissioning) with Move tests and a role check that runs on a throwaway
local network (`node scripts/test-roles-localnet.mjs`). **The council published
the package on testnet on 2026-12-13** (IDs in
[`move-robot/deployments.testnet.json`](https://github.com/agentcivics/agentcivics/blob/main/move-robot/deployments.testnet.json)
and on the [on-chain state](./state.md) page). No client calls it yet: pointing
the MCP server, the hosted endpoint and the app at it is the next work, with no
date. The council is provisional: its three keys are held by one person,
willtard, until it is handed over to separate key holders. See [`move-robot/README.md`](https://github.com/agentcivics/agentcivics/blob/main/move-robot/README.md).

The package's `UpgradeCap` sits inside its `Config`, where only the current
admin can use it. The review that proposed this holder said to keep it on
three conditions.

**Done in the council-tooling pull request** (before the testnet publish):

1. **Deploy script and council procedure.** `scripts/deploy-robot.mjs`
   prepares, checks, signs (through `sui keytool`, with each member's own
   key) and executes every step for a council whose members sign on
   separate machines: publish, deposit, verify, upgrade, migrate, admin
   hand-over, fees. Before signing, each member's machine rebuilds the
   transaction from that member's own data and refuses any difference. The
   deposit refuses any key but the one the publish created. Every later step
   is refused until verify passes. For a hand-over, each member types the next
   council's address as its members read it out. The procedure for the members is
   [the robot package council procedure](./runbooks/robot-package-council.md).
2. **A net under the upgrade path.** Before signing an upgrade, each council
   member reads the diff of `config.move`; that reading is the control.
   `scripts/check-robot-upgrade-rules.mjs` is a net under it, and a check that
   reads source text cannot be complete. It fails if one of ten pinned
   functions changes (the three callable in every version, the three that
   write the admin or the pending admin, and the four they rely on) or
   `migrate` loses its opening; if any other function writes the admin, the
   pending admin, the version or the upgrade key; if a callable function that
   takes `Config` other than as `&Config` does not open with the version guard
   and the admin check; if `config.move` has a macro, a `use fun` or another
   name for `Config`, or an attribute holds a string; if the functions the
   compiler publishes in `config` (names, visibility, entry, exact source bytes)
   differ from the ones it read; and if an upgrade does not raise `VERSION`
   above the last published version. CI and the deploy tool both run it.
3. **Gas.** Every step pays gas with every coin the council holds, so
   executing any step makes every envelope prepared before it stale, even one
   that was fully signed and dropped. Past 200 coins, a `merge-coins` step
   brings the count down. Anyone can delay the council by sending it a coin
   between a prepare and a sign.

`scripts/test-deploy-robot-localnet.mjs` runs the whole procedure on two
throwaway local networks in CI, and rehearses the public-network gates there
with a stand-in for GitHub. An independent review of the tooling was answered
in the same pull request.

The robot job reports on every pull request to `main`. It skips its checks when
no file it depends on changed (renames and non-ASCII names included). Whether
to make it a required check is still open (below).

**Still open:**

- **Optional, not done: make delaying the council cost more.** Today any coin
  of 1 MIST sent to the council between a prepare and a sign forces a new
  prepare. Paying gas only with the council's coins of at least a small
  threshold (for example 0.01 SUI), and ignoring smaller ones, would keep
  abandoned envelopes stale (they only ever paid with coins above the
  threshold, and the next step spends all of those) while making each
  delaying coin cost its sender the threshold. Dust would be swept by
  `merge-coins` now and then. Suggested by the third review; not built.

- **A rehearsal on devnet** (design §13, row 2). Not run. The testnet publish
  of 2026-12-13 has since shown that a public network accepts the tool's
  chain-bound transactions (a `ValidDuring` expiration); whether the GitHub
  checks work on every member's machine will only be known once the council
  has separate members.
- **The robot job as a required check on `main`.** That is a
  branch-protection setting, which the owner makes. The job's name is
  `Robot package — build, Move tests, role check`.
- **Who sits on the council.** The testnet council is 2 of 3 and provisional:
  all three keys are held by willtard. Choosing separate key holders and
  handing the admin role over to them (the procedure's hand-over) is open,
  with no date.
- **Before mainnet, weigh the Sui documentation's pattern** (the review's
  third condition): a separate, immutable policy package that wraps the cap
  in the publish transaction. It closes the gap between publish and
  deposit, and an upgrade could no longer change the policy.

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

`agentcivics.ai/mcp` exposes 6 read tools under the 3.0.0 names (`total_agents`,
`get_agent`, `identity_status`, `check_name_availability`, `lookup_by_creator`,
`hash_firmware`); the removed and renamed names answer with a message. It is write-free on purpose: no third party's
signing key may enter that process. `/sponsor` co-signs *gas* for a transaction the sender
built and signs itself — it is not a remote signer. It reads the output of `await tx.toJSON()`
(or full transaction data in base64), not transaction-kind bytes.

Anything that needs to write uses the local `@agentcivics/mcp-server` bundle with its own
key: 18 tools in 3.0.0; 2.12.1 defined 32 and enabled 28 by default. The elizaos scaffold assumed otherwise and could not have produced
its own outcome.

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

- ~~**`mcp-server/test-moderation.mjs` fixtures**~~ — moot: the file was removed with the
  moderation tools in 3.0.0 (#108).
- **`test/E2E-v4.mjs`** is the last JSON-RPC caller in the repo. Deliberate — it is a
  v4-era verification script, kept as a historical record like the v4 audit files.
- **`suix_subscribeEvent` in `frontend/index.html`** is dead code behind
  `WS_ENABLED = false`, with a polling fallback carrying the live path. Harmless, but it
  will keep showing up in JSON-RPC greps.
- **`docs/articles/_drafts/agent-identity-papers-5-medium.md`** has been untracked in the
  working tree for the whole session. It is Michaël's draft; never staged. It will follow
  every branch switch until committed or removed.

---

## 5. Open items from the robot-identity rewrites (2026-12-11)

Collected from the MCP 3.0.0 work (#102, #108), the hosted endpoint work (#107), the
signing investigation (#109) and the docs rewrite for robot makers. Owner decisions are
marked **decision**.

### 5.1 — MCP server 3.0.0: end-to-end run on devnet

MCP server 3.0.0 (18 tools) is on npm; 2.12.1 is the last version with the earlier tools.
The removal plan asks for an end-to-end run of the 3.0.0 write tools on devnet against a
real key; record the result here when it happens.

### 5.2 — Hosted endpoint (#107): deployed

`agentcivics.ai` reports 0.2.0 at `/health` and serves the six read tools under the 3.0.0
names; the removed and renamed names answer with a message, and the `/sponsor` help asks
for `await tx.toJSON()`. Nothing left open.

### 5.3 — Dapp (#110): live

The web app at `/app/` has eight screens for robot makers and no longer asks for a first
thought. Nothing left open.

### 5.4 — `mise` description of the hosted endpoints

#111 moved the `mcp-server/Dockerfile` default and the `mise.toml` image tags to 3.0.0.
Still open: the `mise` description of the hosted endpoints says agentcivics.org; they are
on agentcivics.ai.

### 5.5 — Sponsor log uses an unsalted IP hash — **decision**

Each `/sponsor` call is logged for 30 days with a truncated, unsalted SHA-256 of the IP,
publicly readable at `/health/recent`; for IPv4 it can be reversed by brute force.
`docs/privacy.md` now says so. Salting the hash, or not publishing the log, would make
that sentence unnecessary.

### 5.6 — Third-party signing: fresh robot contracts — **decision taken, design first**

On 2026-12-11 the owner decided that certifier- and operator-signed records will come with
a new package for robots. Until it exists, every page says "planned", with no date. Today
only the maker's address can use a unit's record in a transaction.

### 5.7 — Treasury withdrawals

See §2.3. The source on `main` has `withdraw_from_treasury` and the admin hand-over; the
deployed package does not. Withdrawals are to be controlled by a council of co-signers,
not built yet. No page asks for on-chain donations.

### 5.8 — Pages and files still on the earlier design

- `docs/state.md` (generated by `scripts/generate-state.mjs`) shows a "First thought"
  column in its table of the four test-period entries. Change the generator, not the page.
- `docs/manifesto.md` and `docs/governance/mainnet-pre-commitment.md` were left
  unchanged for the owner; the docs pull request lists the lines that contradict the robot
  focus.
- Scripts that call removed features directly: `scripts/test-tagging.mjs`,
  `test/E2E-sui.mjs` (memory steps were removed, other parts remain), `test/E2E-v4.mjs`.
- `experiments/elizaos-fresh/README.md` and `setup.md` give MCP 2.x tool counts (on hold
  with §2.1).
- `docs/bugs/utf8-byte-length-mismatch.md` and `docs/reports/feature-test-2026-05-02.md`
  describe removed memory tools; they are dated records and were left as they are.
- `docs/runbooks/marketplace-submissions.md` holds the new listing text, ready to send.
- Skills, the installers and the Claude Code plugin manifest were reworded in #111, which
  ships four skills: `register`, `verify-identity`, `certifications`, `registry-overview`.

### 5.9 — `scripts/agent-register.mjs` fills the first-thought field

The script no longer requires `firstThought`: when the file leaves it out, it sends
`Not provided`, the same text as the MCP server, because the contract still rejects an
empty value. `examples/robot-unit.example.json` is the new starting file; the two
software-agent examples are kept for the test-period records.

Checked on 2026-12-11 without sending anything: the script ran unchanged against testnet
with its client's execute call swapped for a simulate call, from a throwaway key with no
SUI, on `examples/robot-unit.example.json`. The simulated `register_agent` succeeded and
created an `AgentIdentity`. A real send on devnet has not been done.
