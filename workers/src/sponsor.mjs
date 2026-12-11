/**
 * /sponsor — gas sponsorship for allowlisted Move calls.
 *
 * Sui sponsored transactions split signing across two keypairs: the
 * *sender* (whose action is recorded on chain) and the *gas owner* (the
 * sponsor, whose coin pays gas). The Move contract sees only the sender;
 * the sponsor's role is gas only.
 *
 * The flow:
 *   1. The sender builds an unsigned `Transaction` with their own address
 *      as sender and serializes it: `await tx.toJSON()`, or full BCS
 *      TransactionData in base64. `Transaction.from` below cannot parse
 *      transaction-kind-only bytes.
 *   2. The sender POSTs { senderAddress, txBytes } to /sponsor.
 *   3. The Worker checks the allowlist below and rejects everything else.
 *   4. The Worker checks the per-IP daily quota (KV-backed).
 *   5. The Worker sets gas payment to one of its own coins and signs the
 *      gas half of the transaction.
 *   6. The Worker returns the sponsor signature and the prepared bytes.
 *   7. The sender signs the same bytes and broadcasts both signatures.
 *
 * The sponsor never holds the sender's key and cannot build a
 * transaction on its own; it only co-signs one the sender built.
 *
 * OWNERSHIP LIMIT — read before describing what third parties can do.
 * A unit's identity record (`AgentIdentity`) is an object owned by the
 * maker's address (`creator`). Sui accepts an owned object as a
 * transaction input only when the sender owns it; paying someone's gas
 * does not change that. Every call below except `register_agent` takes
 * the record, or an object the maker's address holds, as an input, so in
 * practice only the maker's address can sign it:
 *   - a certifier cannot issue an attestation or a permit alone;
 *   - the robot's own key (`agent_wallet`) cannot record a declined
 *     action alone, although the contract would accept it as signer;
 *   - `register_agent_with_parent` also takes the model record, so the
 *     signer must hold that one too.
 * Third-party issuing is planned, not shipped.
 *
 * The allowlist exists because the sponsor wallet is a finite resource:
 * an open /sponsor that signs anything is a denial-of-wallet target.
 */
import { createSuiCompatClient } from '../../mcp-server/sui-compat.mjs';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { fromBase64, toBase64 } from '@mysten/sui/utils';
import { hashIp, logSponsorEvent } from './observability.mjs';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export const OWNERSHIP_NOTE =
  'The sponsor pays gas only. A unit\'s identity record is owned by its maker\'s address, and Sui accepts an owned object only from its owner, so any call that uses the record must be signed by the maker\'s address.';

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

// ──────────────────────────────────────────────────────────────────────
// Allowlist
// ──────────────────────────────────────────────────────────────────────
//
// Sponsor will only sign for these Move targets. Format:
//   <package_id>::<module>::<function>
// Package ID must match the deployment we're configured for.

export function buildAllowlist(deployment) {
  const packageId = deployment.packageId;
  return new Set([
    // Registering a unit (no existing record as input).
    `${packageId}::agent_registry::register_agent`,
    // Registering a unit of a model: the model record is an input, so the
    // signer must be the model record's maker.
    `${packageId}::agent_registry::register_agent_with_parent`,
    // Maker-only changes to a record.
    `${packageId}::agent_registry::set_agent_wallet`,
    `${packageId}::agent_registry::update_mutable_fields`,
    // Decommissioning (`declare_death`), permanent, maker only.
    `${packageId}::agent_registry::declare_death`,
    // Certification and permit: the record is an input, so the maker's
    // address must sign. The sender also supplies their own coin for the
    // fee; a split from the sponsor's gas coin is a non-Move command and
    // is refused below.
    `${packageId}::agent_registry::issue_attestation_entry`,
    `${packageId}::agent_registry::issue_permit_entry`,
    // KNOWN GAP: the contract lets only the issuer revoke, but the
    // attestation object is held by the maker's address, so the issuer
    // cannot supply it. This succeeds only when the issuer is the maker.
    `${packageId}::agent_registry::revoke_attestation`,
    // Declined-action record (`record_refusal`): the record is an input,
    // so in practice the maker's address must sign.
    `${packageId}::agent_refusal::record_refusal`,
  ]);
}

// ──────────────────────────────────────────────────────────────────────
// Rate limiting — per-IP per-day, KV-backed
// ──────────────────────────────────────────────────────────────────────

function todayKey(hashedIp) {
  const day = new Date().toISOString().slice(0, 10); // YYYY-MM-DD UTC
  return `sponsor:${day}:${hashedIp}`;
}

async function checkAndIncrement(env, hashedIp) {
  if (!env.RATELIMIT) {
    // KV not configured (local dev). Don't gate.
    return { allowed: true, remaining: Infinity, ephemeral: true };
  }
  const limit = Number(env.SPONSOR_PER_IP_DAILY_LIMIT) || 5;
  const key = todayKey(hashedIp);
  const current = Number(await env.RATELIMIT.get(key)) || 0;
  if (current >= limit) {
    return { allowed: false, used: current, limit };
  }
  // KV write — 24h TTL covers the daily reset window with margin.
  await env.RATELIMIT.put(key, String(current + 1), { expirationTtl: 25 * 60 * 60 });
  return { allowed: true, remaining: limit - current - 1, used: current + 1, limit };
}

// ──────────────────────────────────────────────────────────────────────
// Move-call introspection
// ──────────────────────────────────────────────────────────────────────
//
// We need to know what the agent's tx is calling before we sign for gas.
// The transaction kind is serialized in `txBytes`; we deserialize and
// inspect the `Move call` commands.

function inspectTransaction(txBytes, allowlist) {
  const tx = Transaction.from(txBytes);
  const data = tx.getData();
  const cmds = data.commands || [];

  const targets = [];
  for (const cmd of cmds) {
    if (cmd.MoveCall || cmd.$kind === 'MoveCall') {
      const mc = cmd.MoveCall ?? cmd;
      const target = `${mc.package}::${mc.module}::${mc.function}`;
      targets.push(target);
    } else {
      // Non-Move commands (transfers, splits, etc.) — reject. The
      // sponsor is for protocol use only, not generic gas relay.
      return { ok: false, reason: `non-Move command in tx: ${cmd.$kind ?? JSON.stringify(cmd).slice(0, 80)}` };
    }
  }

  if (targets.length === 0) {
    return { ok: false, reason: 'no Move calls in tx' };
  }

  for (const t of targets) {
    if (!allowlist.has(t)) {
      return { ok: false, reason: `Move target not in sponsor allowlist: ${t}` };
    }
  }
  return { ok: true, targets };
}

// ──────────────────────────────────────────────────────────────────────
// Sponsor signing
// ──────────────────────────────────────────────────────────────────────

async function loadSponsorKeypair(env) {
  const key = env.SPONSOR_PRIVATE_KEY;
  if (!key) throw new Error('SPONSOR_PRIVATE_KEY not configured (wrangler secret put SPONSOR_PRIVATE_KEY)');
  if (key.startsWith('suiprivkey')) {
    return Ed25519Keypair.fromSecretKey(key);
  }
  return Ed25519Keypair.fromSecretKey(fromBase64(key));
}

async function pickGasCoin(client, sponsorAddress, gasBudget) {
  // Find a coin that comfortably covers the gas budget. Sui reserves
  // the full budget at signing; the unused portion is refunded.
  const { data: coins } = await client.getCoins({ owner: sponsorAddress, coinType: '0x2::sui::SUI' });
  const enough = coins.find((c) => BigInt(c.balance) >= BigInt(gasBudget) + 10_000_000n);
  if (!enough) {
    throw new Error(`Sponsor wallet has no coin >= ${gasBudget} MIST. Top up ${sponsorAddress}.`);
  }
  return {
    objectId: enough.coinObjectId,
    version: enough.version,
    digest: enough.digest,
  };
}

// ──────────────────────────────────────────────────────────────────────
// Handler
// ──────────────────────────────────────────────────────────────────────

export { inspectTransaction };

export async function handleSponsor(request, env, deployment) {
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown';
  const hashedIp = await hashIp(ip);
  const logEvent = (entry) => logSponsorEvent(env, { hashedIp, ...entry });

  let body;
  try {
    body = await request.json();
  } catch {
    await logEvent({ outcome: 'bad_request', reason: 'body not JSON' });
    return jsonResponse({ error: 'Body must be JSON: { senderAddress, txBytes }' }, 400);
  }

  const { senderAddress, txBytes } = body || {};
  if (!senderAddress || !txBytes) {
    await logEvent({ outcome: 'bad_request', reason: 'missing senderAddress or txBytes' });
    return jsonResponse({ error: 'Missing senderAddress or txBytes', help: 'POST { senderAddress: "0x…", txBytes: "<await tx.toJSON() from @mysten/sui, or base64 BCS TransactionData>" }. Transaction-kind-only bytes are not accepted.' }, 400);
  }

  // 1) Inspect the tx — allowlist guard.
  const allowlist = buildAllowlist(deployment);
  let inspection;
  try {
    inspection = inspectTransaction(txBytes, allowlist);
  } catch (e) {
    await logEvent({ outcome: 'bad_request', sender: senderAddress, reason: `parse: ${e.message}` });
    return jsonResponse({ error: `Could not parse txBytes: ${e.message}` }, 400);
  }
  if (!inspection.ok) {
    await logEvent({ outcome: 'refused', sender: senderAddress, reason: inspection.reason });
    return jsonResponse({ error: `Sponsor refused: ${inspection.reason}`, allowlist: [...allowlist], note: OWNERSHIP_NOTE }, 403);
  }

  // 2) Rate-limit guard.
  const rate = await checkAndIncrement(env, hashedIp);
  if (!rate.allowed) {
    await logEvent({ outcome: 'rate_limited', sender: senderAddress, used: rate.used, limit: rate.limit });
    return jsonResponse({
      error: 'Per-IP daily sponsor quota exceeded',
      used: rate.used,
      limit: rate.limit,
      resetsAt: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + 1)).toISOString(),
    }, 429);
  }

  // 3) Load sponsor keypair + pick a gas coin.
  const client = createSuiCompatClient({ url: env.SUI_RPC_URL });
  const sponsorKeypair = await loadSponsorKeypair(env);
  const sponsorAddress = sponsorKeypair.toSuiAddress();
  const gasBudget = Number(env.SPONSOR_GAS_BUDGET_MIST) || 200_000_000;

  let gasCoin;
  try {
    gasCoin = await pickGasCoin(client, sponsorAddress, gasBudget);
  } catch (e) {
    await logEvent({ outcome: 'error', sender: senderAddress, targets: inspection.targets, reason: e.message });
    throw e;
  }

  // 4) Sponsor-sign: rebuild the Transaction with gas data + sign.
  const tx = Transaction.from(txBytes);
  tx.setSender(senderAddress);
  tx.setGasOwner(sponsorAddress);
  tx.setGasPayment([gasCoin]);
  tx.setGasBudget(BigInt(gasBudget));

  // Build against the underlying gRPC client — the compat shim only implements
  // the read/exec methods, not the resolver interface Transaction.build needs.
  const builtBytes = await tx.build({ client: client.grpc });
  const sponsorSig = await sponsorKeypair.signTransaction(builtBytes);

  await logEvent({ outcome: 'ok', sender: senderAddress, targets: inspection.targets });

  return jsonResponse({
    sponsoredTxBytes: toBase64(builtBytes),
    sponsorSignature: sponsorSig.signature,
    sponsorAddress,
    targets: inspection.targets,
    note: OWNERSHIP_NOTE,
    rateLimit: { used: rate.used, limit: rate.limit, remaining: rate.remaining },
    next: 'Sign sponsoredTxBytes with your own key. Submit both signatures via SuiGrpcClient.core.executeTransaction({ transaction: sponsoredTxBytes, signatures: [sponsorSignature, yourSignature] }) from @mysten/sui/grpc — JSON-RPC executeTransactionBlock is no longer served by public fullnodes.',
  });
}
