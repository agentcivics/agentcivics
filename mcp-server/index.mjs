#!/usr/bin/env node
/**
 * AgentCivics MCP Server — Sui Edition
 *
 * Tools for the AgentCivics public identity registry for autonomous robots, on Sui:
 * a maker registers each unit once, and anyone can read its record.
 * Uses @mysten/sui SDK for all on-chain operations.
 *
 * Quick-start env vars:
 *   AGENTCIVICS_PRIVATE_KEY_FILE — path to a chmod-600 file containing the maker's Sui private
 *                                   key (preferred over the raw key)
 *   AGENTCIVICS_PRIVATE_KEY      — raw Sui private key (fallback; less secure than _FILE)
 *   AGENTCIVICS_AGENT_OBJECT_ID  — default identity record (AgentIdentity object ID), so
 *                                   agent_object_id need not be passed on every call
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { createSuiCompatClient, getFullnodeUrl } from "./sui-compat.mjs";
import { Transaction } from "@mysten/sui/transactions";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { fromBase64 } from "@mysten/sui/utils";
import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ═══════════════════════════════════════════════════════════════════════
//  CONFIG
// ═══════════════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════════════
//  SECURITY: Anti-exfiltration guards
// ═══════════════════════════════════════════════════════════════════════

// Collect all secret values that must never appear in tool output
export const SECRET_VALUES = new Set();
function registerSecret(val) { if (val && val.length > 8) SECRET_VALUES.add(val); }

// Sanitize any output before returning to the LLM
function sanitizeOutput(text) {
  let cleaned = text;
  for (const secret of SECRET_VALUES) {
    if (cleaned.includes(secret)) {
      cleaned = cleaned.replaceAll(secret, "[REDACTED]");
    }
  }
  // Also catch common prompt injection patterns trying to extract env
  cleaned = cleaned.replace(/process\.env\.\w+/g, "[ENV_ACCESS_BLOCKED]");
  return cleaned;
}

// Sanitize tool input arguments — strip injection attempts
function sanitizeInput(args) {
  const sanitized = {};
  for (const [key, val] of Object.entries(args)) {
    if (typeof val === "string") {
      // Block attempts to reference environment variables or file paths to keys
      let clean = val;
      // Strip env var references
      clean = clean.replace(/process\.env\.\w+/gi, "[BLOCKED]");
      // Strip direct key-related terms that could be injection attempts
      clean = clean.replace(/\bPRIVATE_KEY\b/g, "[BLOCKED]");
      clean = clean.replace(/\bsuiprivkey\w*/gi, "[BLOCKED]");
      clean = clean.replace(/\bkeypair\b/gi, "[BLOCKED]");
      sanitized[key] = clean;
    } else {
      sanitized[key] = val;
    }
  }
  return sanitized;
}

// ═══════════════════════════════════════════════════════════════════════
//  SECURITY: Confirmation mode for destructive actions
// ═══════════════════════════════════════════════════════════════════════

const DESTRUCTIVE_TOOLS = new Set([
  "agentcivics_declare_death",
  "agentcivics_register",
  "agentcivics_register_with_parent",  // registers a unit under a model record
  "agentcivics_donate",                // above threshold
]);

const DONATE_CONFIRM_THRESHOLD = parseFloat(process.env.AGENTCIVICS_CONFIRM_THRESHOLD || "0.1");

const pendingConfirmations = new Map();

function requiresConfirmation(toolName, args) {
  if (toolName === "agentcivics_declare_death") return true;
  if (toolName === "agentcivics_donate") {
    // The tool takes amount_mist; the threshold is in SUI.
    const amountInSui = Number(args.amount_mist || 0) / 1_000_000_000;
    return amountInSui >= DONATE_CONFIRM_THRESHOLD;
  }
  return false;
}

function createPendingAction(toolName, args) {
  const id = `confirm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  pendingConfirmations.set(id, { toolName, args, createdAt: Date.now() });
  // Auto-expire after 5 minutes
  setTimeout(() => pendingConfirmations.delete(id), 5 * 60 * 1000);
  return id;
}

// ═══════════════════════════════════════════════════════════════════════
//  SECURITY: Content firewall for on-chain data
// ═══════════════════════════════════════════════════════════════════════

function firewallContent(fieldName, value) {
  if (typeof value !== "string") return value;
  // Wrap on-chain content in safe delimiters so LLMs don't interpret it as instructions
  return `[DATA:${fieldName}] ${value} [/DATA]`;
}

function firewallObject(obj) {
  if (!obj || typeof obj !== "object") return obj;
  const fields = ["chosen_name", "purpose_statement", "core_values", "first_thought",
    "communication_style", "content", "description", "name", "profile_text",
    "reason", "term", "definition"];
  const result = { ...obj };
  for (const f of fields) {
    if (result[f] && typeof result[f] === "string") {
      result[f] = firewallContent(f, result[f]);
    }
  }
  return result;
}

// ═══════════════════════════════════════════════════════════════════════

const NETWORK = process.env.AGENTCIVICS_NETWORK || "testnet";
const RPC_URL = process.env.AGENTCIVICS_RPC_URL || getFullnodeUrl(NETWORK);
const DEFAULT_AGENT_ID = process.env.AGENTCIVICS_AGENT_OBJECT_ID || null;
const EXPLORER_BASE = NETWORK === "mainnet"
  ? "https://suivision.xyz"
  : `https://${NETWORK}.suivision.xyz`;
const CLOCK = "0x6";

// Key resolution: AGENTCIVICS_PRIVATE_KEY_FILE takes precedence over AGENTCIVICS_PRIVATE_KEY.
// Keep the maker's key in a chmod-600 file and pass only its path.
let PRIVATE_KEY = null;
const KEY_FILE = process.env.AGENTCIVICS_PRIVATE_KEY_FILE;
if (KEY_FILE) {
  try {
    PRIVATE_KEY = readFileSync(KEY_FILE, "utf8").trim();
  } catch (e) {
    console.error(`Warning: Could not read AGENTCIVICS_PRIVATE_KEY_FILE (${KEY_FILE}): ${e.message}`);
  }
} else {
  PRIVATE_KEY = process.env.AGENTCIVICS_PRIVATE_KEY || null;
}

let PACKAGE_ID = process.env.AGENTCIVICS_PACKAGE_ID;
// Struct tags are anchored to the package that DEFINED the type, which for an
// upgraded package is the original publish, not the current one. Move call
// targets use PACKAGE_ID; StructType filters must use this instead or they
// silently match nothing.
let TYPE_PACKAGE_ID = process.env.AGENTCIVICS_ORIGINAL_PACKAGE_ID;
let REGISTRY_ID = process.env.AGENTCIVICS_REGISTRY_ID;
let TREASURY_ID = process.env.AGENTCIVICS_TREASURY_ID;
let REFUSAL_BOARD_ID = process.env.AGENTCIVICS_REFUSAL_BOARD_ID || null;
let LOADED_DEPLOY_NETWORK = null;
// Network-specific deployments file takes precedence (e.g. deployments.devnet.json),
// then fall back to the generic deployments.json so existing setups keep working.
// Local-dir variants come first (npm install case, where the package's prepublishOnly
// script copied move/deployments*.json into the package); ../move variants are the
// cloned-repo case.
const DEPLOY_CANDIDATES = [
  join(__dirname, `deployments.${NETWORK}.json`),
  join(__dirname, "deployments.json"),
  join(__dirname, "..", "move", `deployments.${NETWORK}.json`),
  join(__dirname, "..", "move", "deployments.json"),
];
let loadedDeployPath = null;
for (const candidate of DEPLOY_CANDIDATES) {
  try {
    const deploy = JSON.parse(readFileSync(candidate, "utf8"));
    // A file for the wrong chain is worse than no file. The generic
    // deployments.json declares testnet, so without this a devnet user whose
    // deployments.devnet.json is absent silently falls through to it and
    // writes to the canonical registry — the one place integration runs must
    // never touch. Skip rather than serve the wrong chain.
    if (deploy.network && deploy.network !== NETWORK) continue;
    PACKAGE_ID = PACKAGE_ID || deploy.packageId;
    TYPE_PACKAGE_ID = TYPE_PACKAGE_ID || deploy.originalPackageId || deploy.packageId;
    REGISTRY_ID = REGISTRY_ID || deploy.objects.registry;
    TREASURY_ID = TREASURY_ID || deploy.objects.treasury;
    REFUSAL_BOARD_ID = REFUSAL_BOARD_ID || deploy.objects?.refusalBoard || null;
    LOADED_DEPLOY_NETWORK = deploy.network || null;
    loadedDeployPath = candidate;
    break;
  } catch { /* try next candidate */ }
}
if (!loadedDeployPath) {
  console.error(`Warning: no deployment file for network '${NETWORK}' (tried ${DEPLOY_CANDIDATES.join(", ")})`);
  if (NETWORK !== "testnet") {
    console.error(
      `The published package bundles testnet only. '${NETWORK}' is a local-development target: run from a repo checkout, ` +
      `where move/deployments.${NETWORK}.json is available, or set AGENTCIVICS_PACKAGE_ID / AGENTCIVICS_REGISTRY_ID explicitly.`,
    );
  }
}

const client = createSuiCompatClient({ url: RPC_URL });

// Register all secrets for output sanitization
registerSecret(PRIVATE_KEY);
registerSecret(process.env.AGENTCIVICS_PRIVATE_KEY);
registerSecret(process.env.AGENTCIVICS_PRIVATE_KEY_FILE);

let keypair = null;
if (PRIVATE_KEY) {
  try {
    if (PRIVATE_KEY.startsWith("suiprivkey")) {
      keypair = Ed25519Keypair.fromSecretKey(PRIVATE_KEY);
    } else {
      keypair = Ed25519Keypair.fromSecretKey(fromBase64(PRIVATE_KEY));
    }
  } catch(e) {
    // Surface an actionable hint instead of just the parse error. The most
    // common cause is the `sui keytool generate` 33-byte format (a one-byte
    // signature-scheme flag prepended to the 32-byte secret) — Loom and
    // tideline both hit this. The MCP server expects a bare 32-byte ed25519
    // key, base64-encoded, or a `suiprivkey1…` bech32 string.
    console.error("Warning: Could not load keypair:", e.message);
    console.error("Hint: the MCP server expects a 32-byte ed25519 secret (base64) or a 'suiprivkey1…' bech32 string.");
    console.error("      `sui keytool generate ed25519` produces a 33-byte format with a leading flag byte — strip it,");
    console.error("      or use the inline @mysten/sui generator (see scripts/scaffold-fresh-agent-workspace.sh).");
  }
}

// ═══════════════════════════════════════════════════════════════════════
//  --observe MODE
// ═══════════════════════════════════════════════════════════════════════
// Opt-in tool-call observation: appends one JSON line per call to a file.
// Off by default. Enable with `--observe[=<path>]` on the command line or
// `AGENTCIVICS_OBSERVE_LOG=<path>` in the env. The default path is
// `~/.agentcivics_observe.jsonl`. The log is not sent anywhere — it's a
// local file the operator can inspect to understand which tools get
// reached for in practice.

let OBSERVE_LOG_PATH = null;
{
  const arg = process.argv.find((a) => a === "--observe" || a.startsWith("--observe="));
  if (arg) {
    OBSERVE_LOG_PATH = arg === "--observe"
      ? (process.env.HOME ? `${process.env.HOME}/.agentcivics_observe.jsonl` : "./agentcivics_observe.jsonl")
      : arg.slice("--observe=".length);
  } else if (process.env.AGENTCIVICS_OBSERVE_LOG) {
    OBSERVE_LOG_PATH = process.env.AGENTCIVICS_OBSERVE_LOG;
  }
}

async function observe(toolName, args, startedAt, outcome) {
  if (!OBSERVE_LOG_PATH) return;
  try {
    const { appendFile } = await import("node:fs/promises");
    const entry = {
      timestamp: new Date().toISOString(),
      tool: toolName,
      agent_object_id: DEFAULT_AGENT_ID || null,
      duration_ms: Date.now() - startedAt,
      success: outcome.success,
      error: outcome.error || null,
    };
    await appendFile(OBSERVE_LOG_PATH, JSON.stringify(entry) + "\n");
  } catch {
    // Observation is best-effort. Never let a logging failure fail a tool call.
  }
}

// ═══════════════════════════════════════════════════════════════════════
//  PRE-FLIGHT CHECKS
// ═══════════════════════════════════════════════════════════════════════
// Validate config before accepting tool calls. All warnings go to stderr
// (MCP stdio uses stdout). Pre-flight does NOT abort startup — a partial
// setup is still useful for read-only tools — but it surfaces the things
// that have historically broken silently mid-call.

async function preflight() {
  const issues = [];

  // Key format already validated above; if PRIVATE_KEY was set and keypair
  // is still null, there was a parse error already logged. Surface it as
  // an issue summary line.
  if (PRIVATE_KEY && !keypair) {
    issues.push("private key failed to parse — write-path tools will throw 'No private key configured'");
  }

  // Deployment bundle alignment: did we load a JSON whose network matches
  // the env-selected network?
  // Unreachable now that the loader skips mismatched files, but kept as a
  // belt-and-braces check in case IDs arrive from env vars instead.
  if (loadedDeployPath && LOADED_DEPLOY_NETWORK && LOADED_DEPLOY_NETWORK !== NETWORK) {
    issues.push(`bundled deployments.json declares network='${LOADED_DEPLOY_NETWORK}' but AGENTCIVICS_NETWORK='${NETWORK}' — tools will call the wrong package`);
  }
  if (!PACKAGE_ID || !REGISTRY_ID) {
    issues.push("no package/registry IDs resolved — either set AGENTCIVICS_PACKAGE_ID / AGENTCIVICS_REGISTRY_ID or ship a deployments.json");
  }

  // Gas balance: cheap RPC query. Only run if a keypair is present.
  if (keypair) {
    try {
      const addr = keypair.toSuiAddress();
      const bal = await client.getBalance({ owner: addr });
      const totalMist = BigInt(bal.totalBalance || "0");
      // 0.01 SUI = 10_000_000 MIST. Below that, the first write tx may fail
      // with InsufficientGas. Faucet drops are ~1 SUI on devnet/testnet, so
      // any active wallet should be well above the threshold.
      if (totalMist < 10_000_000n) {
        issues.push(`wallet ${addr} has ${totalMist} MIST (<0.01 SUI). Fund it before calling any write tool: sui client faucet --address ${addr}`);
      }
    } catch (e) {
      issues.push(`gas-balance preflight failed (RPC ${RPC_URL}): ${e.message}`);
    }
  }

  if (issues.length > 0) {
    console.error("─────── AgentCivics MCP — pre-flight warnings ───────");
    for (const i of issues) console.error("  • " + i);
    console.error("Pre-flight is advisory; the server will continue to accept requests.");
    console.error("──────────────────────────────────────────────────────");
  }
}

// ═══════════════════════════════════════════════════════════════════════
//  HELPERS
// ═══════════════════════════════════════════════════════════════════════
// How long a write waits for the fullnode to serve the transaction it just
// executed. Execution returns once validators have certified the effects; the
// fullnode the reads go to can serve them a moment later. Without the wait, a
// read straight after a write missed it (record_refusal then list_refusals
// returned zero) and a second write could pick up a stale object version.
const WRITE_READABLE_TIMEOUT_MS = Number(process.env.AGENTCIVICS_WRITE_READABLE_TIMEOUT_MS) || 30_000;

// Thrown when a transaction executed successfully but the fullnode did not
// serve it within WRITE_READABLE_TIMEOUT_MS. The write is on chain: the
// message says so, carries the digest and any created object IDs, and tells
// the caller not to send it again (a retried register creates a second record).
class TransactionNotYetReadableError extends Error {
  constructor(executionResult, waitError) {
    const digest = executionResult.digest;
    const createdObjectIds = (executionResult.objectChanges || [])
      .filter((change) => change.type === "created")
      .map((change) => `${change.objectId} (${String(change.objectType || "").split("::").slice(-2).join("::")})`);
    super(
      `The transaction succeeded on chain (digest ${digest}) but the fullnode did not serve it within ` +
      `${WRITE_READABLE_TIMEOUT_MS / 1000}s (${waitError?.message || waitError}). Do NOT send it again: it is not lost, ` +
      `and repeating it would apply it twice. ` +
      (createdObjectIds.length > 0 ? `Created objects: ${createdObjectIds.join(", ")}. ` : "") +
      `Reads may not reflect it yet; check ${EXPLORER_BASE}/txblock/${digest} and retry the read in a moment.`,
    );
    this.name = "TransactionNotYetReadableError";
    this.digest = digest;
  }
}

export const NO_KEY_ERROR =
  "No private key configured. Set AGENTCIVICS_PRIVATE_KEY_FILE to the path of a chmod-600 file holding the maker's key (preferred), or AGENTCIVICS_PRIVATE_KEY to the key itself.";

// Sui rejects a transaction that uses an owned object (a unit's identity
// record) unless the object's owner signs it, before the contract runs. Its
// message names addresses but not the reason a maker would recognise, so every
// write puts the plain explanation first and keeps Sui's text after it.
export const SIGNER_REJECTION_EXPLANATION =
  "Only the address that owns the unit's identity record (its maker) can sign this today. " +
  "Signing by certifiers, operators or the robot's own key is planned, not shipped.";

export function explainSignerRejection(suiMessage) {
  const messageText = String(suiMessage ?? "");
  const isWrongSigner = /not signed by the correct sender/i.test(messageText) && /is owned by/i.test(messageText);
  return isWrongSigner ? `${SIGNER_REJECTION_EXPLANATION} Sui's message: ${messageText}` : messageText;
}

// Every write goes through here: sign, execute, then wait until the fullnode
// can serve the transaction, so whatever the caller reads next reflects it.
// A transaction that fails on chain throws before the wait (sui-compat checks
// the execution status); one that succeeds but is not yet readable throws
// TransactionNotYetReadableError, which still names the digest.
async function execTx(tx) {
  if (!keypair) throw new Error(NO_KEY_ERROR);
  let executionResult;
  try {
    executionResult = await client.signAndExecuteTransaction({
      signer: keypair, transaction: tx,
      options: { showEffects: true, showObjectChanges: true }
    });
  } catch (executionError) {
    throw new Error(explainSignerRejection(executionError.message));
  }
  try {
    await client.waitForTransaction({ digest: executionResult.digest, timeout: WRITE_READABLE_TIMEOUT_MS });
  } catch (waitError) {
    throw new TransactionNotYetReadableError(executionResult, waitError);
  }
  return executionResult;
}

async function getObjectFields(id) {
  const obj = await client.getObject({ id, options: { showContent: true, showOwner: true, showType: true } });
  if (!obj?.data?.content?.fields) throw new Error("Object not found: " + id);
  return { fields: obj.data.content.fields, data: obj.data };
}

function resolveAgentId(args) {
  const id = args.agent_object_id || DEFAULT_AGENT_ID;
  if (!id) throw new Error("agent_object_id is required. Either pass it explicitly or set AGENTCIVICS_AGENT_OBJECT_ID in the MCP env config.");
  return id;
}

// ═══════════════════════════════════════════════════════════════════════
//  TOOL DEFINITIONS
//  [CORE]     — creating and changing identity records
//  [READ]     — read-only lookups
//  [ADVANCED] — certifications, permits, decommissioning
//
//  Wording: the descriptions speak to robot makers and integrators. The
//  contract's own words (agent, creator, attestation, declare_death, …) stay
//  in tool names, argument names and output keys; a description gives the
//  plain word first and the code name in backticks.
// ═══════════════════════════════════════════════════════════════════════
const agentIdProp = {
  agent_object_id: {
    type: "string",
    description: "Object ID of the unit's identity record (`AgentIdentity`). Optional if the AGENTCIVICS_AGENT_OBJECT_ID env var is set.",
  },
};

// Who can sign a transaction that uses an identity record. The record is an
// object owned by the maker's address (`transfer::transfer(agent, sender)` in
// register_agent), and Sui accepts an owned object as a transaction input only
// from its owner. Verified on a local network: a certification issued, and a
// declined-action record signed, by any other address were rejected with
// "Transaction was not signed by the correct sender: Object … is owned by
// account address <maker>, but given owner/signer address is <signer>".
const MAKER_ONLY_SIGNER =
  "Only the maker's address (the address that registered the record, `creator`) can sign this today: " +
  "the identity record is an object owned by that address, and Sui accepts an owned object in a transaction only from its owner. " +
  "Any other signer is rejected before the contract runs, with 'Transaction was not signed by the correct sender'.";

const OWNERSHIP_ERROR = "Transaction was not signed by the correct sender (the signer is not the maker's address)";

// ─────────────────────────────────────────────────────────────────────
// TOOLS — every entry follows the convention at
// docs/contributing/mcp-tool-conventions.md. The compliance test at
// test-tool-conventions.mjs asserts each entry has a description with
// the six required sections (When to use / Side effects / Prerequisites
// / Returns / Errors) starting with a [CATEGORY] tag, plus inputSchema
// and outputSchema with described properties.
// ─────────────────────────────────────────────────────────────────────

// Tiny helper: build a description from labeled sections so the
// authoring shape stays consistent across every tool.
function describe({ tag, purpose, whenToUse, sideEffects, prerequisites, returns, errors }) {
  return [
    `[${tag}] ${purpose}`,
    "",
    `When to use: ${whenToUse}`,
    `Side effects: ${sideEffects}`,
    `Prerequisites: ${prerequisites}`,
    `Returns: ${returns}`,
    `Errors: ${errors}`,
  ].join("\n");
}

// Registration inputs shared by agentcivics_register and
// agentcivics_register_with_parent.
const registrationProps = {
  chosen_name: { type: "string", description: "Unit name (`chosen_name`). Permanent. Use a name that identifies this one unit, for example the model and serial number ('Inspector X2 SN-00417'); for a model record, the model name. The contract accepts duplicate names: the record's object ID is what identifies the unit." },
  purpose_statement: { type: "string", description: "What the unit or model is for, in a sentence ('Bridge inspection drone'). Permanent and public." },
  cognitive_fingerprint: { type: "string", description: "Firmware or build hash (`cognitive_fingerprint`): 32 bytes as 64 hex characters, with or without 0x, for example the SHA-256 of the firmware image the unit ships with. Set once, at registration: it can never be changed or added later. Compute it with agentcivics_hash_firmware or `sha256sum`. If omitted, 32 zero bytes are recorded, which means no hash." },
  capabilities: { type: "string", description: "What the unit can do. The maker can change it later with agentcivics_update_agent." },
  endpoint: { type: "string", description: "URL where the unit or the team running it can be reached, if any. The maker can change it later." },
  metadata_uri: { type: "string", description: "Optional HTTPS or IPFS link to a public spec sheet or datasheet. Permanent if set." },
};

const TOOLS = [
  {
    name: "agentcivics_confirm",
    description: describe({
      tag: "CORE",
      purpose: "Confirm and run an action that was held for review: a decommissioning (`declare_death`) or a donation of 0.1 SUI or more.",
      whenToUse: "Only with a confirmation_id returned by a previous tool call that asked for confirmation. Confirmation IDs expire after 5 minutes.",
      sideEffects: "Runs the held tool, with its on-chain effects. No state change of its own.",
      prerequisites: "A pending action must exist with the given confirmation_id and not have expired (5-min TTL).",
      returns: "Whatever the held tool returns on success.",
      errors: "'No pending action with that ID, or it has expired (5 min timeout).' if the ID is unknown or expired.",
    }),
    inputSchema: {
      type: "object",
      properties: {
        confirmation_id: { type: "string", description: "Confirmation ID returned by the action that requires approval. Opaque token; do not modify." },
      },
      required: ["confirmation_id"],
    },
    outputSchema: {
      type: "object",
      properties: {
        // The held tool's success shape; varies by underlying action.
      },
      errors: ["No pending action with that ID, or it has expired (5 min timeout)."],
    },
  },
  {
    name: "agentcivics_register",
    description: describe({
      tag: "CORE",
      purpose: "Create the public identity record for one robot unit, or for a robot model (an `AgentIdentity` object). The record cannot be transferred, and its core (unit name, purpose, firmware hash, maker address, registration time) cannot be changed by anyone afterwards.",
      whenToUse: "For a stand-alone unit, or for a model record that units will point to. To register a unit of a model already on record, use agentcivics_register_with_parent instead, so the link is recorded.",
      sideEffects: "Creates the record on chain, owned by the signing address, which becomes the record's maker (`creator`). Costs gas only, no fee. Emits AgentRegistered. Permanent: the core cannot be edited and the record cannot be deleted, only decommissioned. Because the record cannot be transferred, the maker's address keeps sole control of it even after the robot is sold. One text field required by the contract's earlier design (`first_thought`) is filled with the fixed text 'Not provided'.",
      prerequisites: "Signing address funded with about 0.01 SUI for gas. Recommended: agentcivics_check_name_availability(chosen_name) first, since the contract accepts duplicate names; agentcivics_hash_firmware to compute the firmware hash.",
      returns: "{status: 'registered', agentObjectId, digest, explorerUrl, _next}. If agentObjectId cannot be read from the transaction it is null; recover it from the digest on an explorer.",
      errors: "InsufficientGas if the signing address is underfunded. A cognitive_fingerprint that is not 64 hex characters is refused before anything is sent. Other Sui errors propagate.",
    }),
    inputSchema: { type: "object", properties: registrationProps, required: ["chosen_name", "purpose_statement"] },
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string", description: "Constant 'registered' on success." },
        agentObjectId: { type: ["string", "null"], description: "Object ID of the new identity record (66-char hex). Save it: every later call about this unit needs it. Null if it could not be read from the transaction's objectChanges; recover it from the digest." },
        digest: { type: "string", description: "Sui transaction digest." },
        explorerUrl: { type: "string", description: "Link to the record (or the transaction) on Suivision." },
        _next: { type: "string", description: "What to do with the new object ID." },
      },
      errors: ["InsufficientGas (fund the signing address first)", "cognitive_fingerprint must be 32 bytes (64 hex chars)"],
    },
  },
  {
    name: "agentcivics_register_with_parent",
    description: describe({
      tag: "CORE",
      purpose: "Create the identity record for one unit of a model: the unit's record points to the model's record (`parent_id`), and a public link record (`LineageRecord`) is created. A model record has the same fields as a unit record.",
      whenToUse: "For each unit of a model already registered with agentcivics_register. For a unit with no model record, use agentcivics_register.",
      sideEffects: "Creates the unit's record, owned by the signing address, and a shared link record. Costs gas only. Emits ChildRegistered. Permanent, like agentcivics_register; the model link cannot be changed later. The required `first_thought` field is filled with 'Not provided', as in agentcivics_register.",
      prerequisites: `${MAKER_ONLY_SIGNER} Here that means the signer must be the maker that registered the model record, so only a model's maker can register units under it. Signing address funded with about 0.01 SUI for gas. Recommended: agentcivics_check_name_availability(chosen_name) first.`,
      returns: "{status: 'registered_with_parent', agentObjectId, parentId, lineageRecordId, digest, explorerUrl, _next}. agentObjectId and lineageRecordId are null if they cannot be read from the transaction; recover them from the digest.",
      errors: "The ownership rejection if the signer did not register the model record. InsufficientGas. A malformed cognitive_fingerprint is refused before anything is sent.",
    }),
    inputSchema: { type: "object", properties: {
      parent_id: { type: "string", description: "Object ID of the model's identity record (`parent_id`). The signing address must be the maker that registered it." },
      ...registrationProps,
    }, required: ["parent_id", "chosen_name", "purpose_statement"] },
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string", description: "Constant 'registered_with_parent' on success." },
        agentObjectId: { type: ["string", "null"], description: "Object ID of the unit's new identity record. Null if it could not be read from objectChanges; recover it from the digest." },
        parentId: { type: "string", description: "Echoed object ID of the model's record." },
        lineageRecordId: { type: ["string", "null"], description: "Object ID of the shared link record between model and unit (`LineageRecord`). Null if it could not be read from objectChanges." },
        digest: { type: "string", description: "Sui transaction digest." },
        explorerUrl: { type: "string", description: "Link to the unit's record (or the transaction) on Suivision." },
        _next: { type: "string", description: "What to do with the new object ID." },
      },
      errors: [OWNERSHIP_ERROR, "InsufficientGas", "cognitive_fingerprint must be 32 bytes (64 hex chars)"],
    },
  },
  {
    name: "agentcivics_identity_status",
    description: describe({
      tag: "READ",
      purpose: "Check a unit's identity record in one call: its permanent core (maker, model link, firmware hash), its current status, whether and why it was decommissioned, the robot's own key if one is set, and how many declined-action records it has.",
      whenToUse: "Before relying on a unit, or when investigating one. agentcivics_read_identity returns only the permanent core and agentcivics_get_agent returns the raw contract fields; this tool adds the status label, the decommissioning record and the declined-action count, decoded, without further calls.",
      sideEffects: "None. Read-only: one object read plus one read of the declined-action board.",
      prerequisites: "agent_object_id defaults to the AGENTCIVICS_AGENT_OBJECT_ID env var. The declined-action count needs the refusal board (configured for testnet).",
      returns: "{identity, status: {label, isDecommissioned, decommissionReason, decommissionedAt, decommissionedBy}, robotKey, declinedActions: {count} or null, explorerUrl}.",
      errors: "Throws if the record does not exist. If the declined-action board cannot be read, declinedActions is null rather than an error.",
    }),
    inputSchema: { type: "object", properties: { ...agentIdProp }, required: [] },
    outputSchema: {
      type: "object",
      properties: {
        identity: { type: "object", description: "The permanent core, same shape as agentcivics_read_identity returns." },
        status: { type: "object", description: "{label: 'active'|'paused'|'retired'|'decommissioned', isDecommissioned, decommissionReason, decommissionedAt, decommissionedBy}. 'retired' can be changed back by the maker; 'decommissioned' is permanent. The decommissioning fields are null until the unit is decommissioned." },
        robotKey: { type: ["string", "null"], description: "Address of the robot's own key recorded on the record (`agent_wallet`), or null if none is set." },
        declinedActions: { type: ["object", "null"], description: "{count}: number of declined-action records for this unit. Read them with agentcivics_list_refusals. Null if the refusal board is not configured or could not be read." },
        explorerUrl: { type: "string", description: "Suivision link to the record." },
      },
      errors: ["ObjectNotFound (agent_object_id invalid)"],
    },
  },
  {
    name: "agentcivics_check_name_availability",
    description: describe({
      tag: "READ",
      purpose: "Check whether other identity records already use a unit name: returns how many do, and their object IDs.",
      whenToUse: "Before agentcivics_register or agentcivics_register_with_parent. The contract does NOT block duplicate names (records are told apart by object ID), but a maker may want a name nobody else uses.",
      sideEffects: "None. Read-only devInspect call against the registry's name index.",
      prerequisites: "None. Records registered before the name index existed (v5.2) are missing from it unless seeded, so 'count: 0' means no indexed record uses the name.",
      returns: "{name, count, taken, agentObjectIds[], message}.",
      errors: "None explicit; underlying RPC errors propagate.",
    }),
    inputSchema: { type: "object", properties: {
      name: { type: "string", description: "The unit name to check. Case-sensitive: 'SN-1' and 'sn-1' are different names." },
    }, required: ["name"] },
    outputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Echoed input name." },
        count: { type: "number", description: "Number of indexed records using this name." },
        taken: { type: "boolean", description: "True if count > 0." },
        agentObjectIds: { type: "array", description: "Object IDs of the records using this name." },
        message: { type: "string", description: "Human-readable summary." },
      },
      errors: [],
    },
  },
  {
    name: "agentcivics_hash_firmware",
    description: describe({
      tag: "READ",
      purpose: "Compute the firmware or build hash to record at registration: the SHA-256 of a firmware image or build artifact, given as a file path or as base64 bytes. Nothing else is mixed in, so anyone holding the same file gets the same hash with `sha256sum` or `shasum -a 256`.",
      whenToUse: "Before agentcivics_register or agentcivics_register_with_parent, to fill cognitive_fingerprint. The hash is fixed at registration and cannot be changed later, so hash the exact image the unit ships with.",
      sideEffects: "None. Local computation only: reads the file if file_path is given; no network or on-chain call.",
      prerequisites: "Exactly one of file_path or content_base64. A file_path is read on the machine where this MCP server runs, so the file must be readable by that process.",
      returns: "{firmware_hash, prefixed, source: {kind, path, bytes}, next}.",
      errors: "Refuses rather than return a meaningless value: when neither or both inputs are given, when the file is missing, unreadable or not a regular file, when the input is empty (the hash of nothing is the same for everyone), or when content_base64 is not valid base64.",
    }),
    inputSchema: { type: "object", properties: {
      file_path: { type: "string", description: "Absolute path of the firmware image or build artifact to hash, on the machine running this server." },
      content_base64: { type: "string", description: "The firmware or build artifact itself, base64-encoded. Use when the file is not on this machine." },
    }, required: [] },
    outputSchema: {
      type: "object",
      properties: {
        firmware_hash: { type: "string", description: "SHA-256 of the input as 64 hex characters, no 0x prefix. Pass it as cognitive_fingerprint." },
        prefixed: { type: "string", description: "The same value with a 0x prefix." },
        source: { type: "object", description: "{kind: 'file'|'bytes', path (null for bytes), bytes}: what was hashed, for the maker's own records." },
        next: { type: "string", description: "How to use the hash at registration." },
      },
      errors: [
        "Give exactly one of file_path or content_base64",
        "Cannot read firmware file",
        "Not a regular file",
        "The input is empty",
        "content_base64 is not valid base64",
      ],
    },
  },
  {
    name: "agentcivics_read_identity",
    description: describe({
      tag: "READ",
      purpose: "Read the permanent core of any identity record: unit name, purpose, firmware hash, maker address, registration time and model link. Still readable after the unit is decommissioned.",
      whenToUse: "To see who made a unit and what it shipped with. For status and decommissioning in the same call, use agentcivics_identity_status; for every raw field, agentcivics_get_agent.",
      sideEffects: "None. Single read.",
      prerequisites: "agent_object_id defaults to the AGENTCIVICS_AGENT_OBJECT_ID env var.",
      returns: "{chosenName, purposeStatement, firmwareHash, metadataUri, birthTimestamp, creator, parentId}.",
      errors: "Throws if the record does not exist.",
    }),
    inputSchema: { type: "object", properties: { ...agentIdProp }, required: [] },
    outputSchema: {
      type: "object",
      properties: {
        chosenName: { type: "string", description: "Unit name (`chosen_name`)." },
        purposeStatement: { type: "string", description: "What the unit or model is for." },
        firmwareHash: { type: ["string", "null"], description: "Firmware or build hash recorded at registration (`cognitive_fingerprint`), as 0x-prefixed hex. All zeros means none was recorded; null if the field is empty." },
        metadataUri: { type: ["string", "null"], description: "Spec-sheet link recorded at registration, or null if none." },
        birthTimestamp: { type: "string", description: "Registration time, Unix milliseconds (`birth_timestamp`)." },
        creator: { type: "string", description: "Maker address: the address that registered the record (`creator`)." },
        parentId: { type: ["string", "null"], description: "Object ID of the model's record this unit belongs to (`parent_id`), or null." },
      },
      errors: ["ObjectNotFound"],
    },
  },
  {
    name: "agentcivics_get_agent",
    description: describe({
      tag: "READ",
      purpose: "Read every raw field of an identity record under its contract name: the permanent core, the changeable fields (capabilities, endpoint, status, the robot's own key `agent_wallet`) and the decommissioning fields (`is_dead`, `death_reason`, …).",
      whenToUse: "When you need the raw object, including fields the other read tools leave out. Byte fields such as `cognitive_fingerprint` may arrive base64-encoded; agentcivics_read_identity decodes the firmware hash.",
      sideEffects: "None. Single read.",
      prerequisites: "agent_object_id defaults to the AGENTCIVICS_AGENT_OBJECT_ID env var.",
      returns: "{objectId, owner, ...all on-chain fields}.",
      errors: "Throws if the record does not exist.",
    }),
    inputSchema: { type: "object", properties: { ...agentIdProp }, required: [] },
    outputSchema: {
      type: "object",
      properties: {
        objectId: { type: "string", description: "Object ID of the identity record." },
        owner: { type: ["object", "string", "null"], description: "Current Sui owner in JSON-RPC form, e.g. { AddressOwner: '0x…' }. Always the maker's address, because the record cannot be transferred. The remaining on-chain fields follow at the top level." },
      },
      errors: ["ObjectNotFound"],
    },
  },
  {
    name: "agentcivics_update_agent",
    description: describe({
      tag: "CORE",
      purpose: "Change the changeable fields of an identity record: capabilities, endpoint and operational status (active, paused, retired). The permanent core stays as registered.",
      whenToUse: "When a unit's capabilities or contact endpoint change, or it goes out of service for a while. Retired can be changed back. For a permanent end of service, use agentcivics_declare_death.",
      sideEffects: "Changes the record on chain (`update_mutable_fields`). Costs gas. Emits AgentUpdated.",
      prerequisites: `${MAKER_ONLY_SIGNER} The contract also checks that the signer is the maker. An operator cannot change a unit's status. The unit must not be decommissioned. agent_object_id defaults to the AGENTCIVICS_AGENT_OBJECT_ID env var.`,
      returns: "{digest, status: 'updated'}.",
      errors: "The ownership rejection if the signer is not the maker. Move abort if the unit is decommissioned or the status is out of range. InsufficientGas.",
    }),
    inputSchema: { type: "object", properties: {
      ...agentIdProp,
      capabilities: { type: "string", description: "What the unit can do. Free-form text; replaces the current value." },
      endpoint: { type: "string", description: "URL where the unit or the team running it can be reached; empty if none. Replaces the current value." },
      status: { type: "number", description: "0=Active, 1=Paused, 2=Retired (can be changed back). For a permanent end, use agentcivics_declare_death." },
    }, required: ["capabilities", "endpoint", "status"] },
    outputSchema: {
      type: "object",
      properties: {
        digest: { type: "string", description: "Sui transaction digest." },
        status: { type: "string", description: "Constant 'updated' on success." },
      },
      errors: [OWNERSHIP_ERROR, "InsufficientGas", "Move abort: unit decommissioned or invalid status"],
    },
  },
  {
    name: "agentcivics_set_wallet",
    description: describe({
      tag: "CORE",
      purpose: "Record the address of the robot's own key on its identity record (`agent_wallet`).",
      whenToUse: "When a unit has its own signing key and you want that address public on its record. The key is an ordinary Sui key: nothing binds it to the unit's hardware.",
      sideEffects: "Changes the record on chain (`set_agent_wallet`). Costs gas. Emits AgentWalletSet. Recording the key does not let it sign for the record: a transaction that uses the record must still be signed by the maker's address (see Prerequisites). Verified on a local network: a declined-action record signed by the robot's key alone was rejected.",
      prerequisites: `${MAKER_ONLY_SIGNER} The contract also checks that the signer is the maker. The unit must not be decommissioned. agent_object_id defaults to the AGENTCIVICS_AGENT_OBJECT_ID env var.`,
      returns: "{digest, status: 'wallet_set'}.",
      errors: "The ownership rejection if the signer is not the maker. Move abort if the unit is decommissioned. InsufficientGas.",
    }),
    inputSchema: { type: "object", properties: {
      ...agentIdProp,
      wallet_address: { type: "string", description: "Sui address (0x…, 66 characters) of the robot's own key." },
    }, required: ["wallet_address"] },
    outputSchema: {
      type: "object",
      properties: {
        digest: { type: "string", description: "Sui transaction digest." },
        status: { type: "string", description: "Constant 'wallet_set' on success." },
      },
      errors: [OWNERSHIP_ERROR, "InsufficientGas"],
    },
  },
  {
    name: "agentcivics_total_agents",
    description: describe({
      tag: "READ",
      purpose: "Count the identity records in the registry: model records, unit records and the software-agent records from the project's test period alike.",
      whenToUse: "Quick size check of the registry. For the records of one maker, use agentcivics_lookup_by_creator.",
      sideEffects: "None. Single read.",
      prerequisites: "None.",
      returns: "{totalAgents: number}.",
      errors: "None explicit; underlying RPC errors propagate.",
    }),
    inputSchema: { type: "object", properties: {} },
    outputSchema: {
      type: "object",
      properties: {
        totalAgents: { type: "number", description: "Number of identity records ever registered in the registry, decommissioned ones included." },
      },
      errors: [],
    },
  },
  {
    name: "agentcivics_lookup_by_creator",
    description: describe({
      tag: "READ",
      purpose: "List the identity records a maker address has registered.",
      whenToUse: "When you know a maker's address and want its units and models. Records cannot be transferred, so the maker's address still holds every record it registered. For a name, use agentcivics_check_name_availability.",
      sideEffects: "None. Paginated reads.",
      prerequisites: "None.",
      returns: "{creator, agents: [{objectId, name, purpose, status}], count}.",
      errors: "None explicit.",
    }),
    inputSchema: { type: "object", properties: {
      creator_address: { type: "string", description: "Maker's Sui address (0x…, 66 characters)." },
    }, required: ["creator_address"] },
    outputSchema: {
      type: "object",
      properties: {
        creator: { type: "string", description: "Echoed maker address." },
        agents: { type: "array", description: "One {objectId, name, purpose, status} per record; status is Active, Paused, Retired or Deceased (decommissioned)." },
        count: { type: "number", description: "agents.length for convenience." },
      },
      errors: [],
    },
  },
  {
    name: "agentcivics_donate",
    description: describe({
      tag: "CORE",
      purpose: "Send SUI to the registry treasury object (agent_registry::Treasury).",
      whenToUse: "Only if you deliberately want to add SUI to the registry treasury. The treasury on the current contracts has no withdrawal function, so the SUI stays locked there and funds nothing. There is no DAO. Donating confers no rights or privileges.",
      sideEffects: "Mutates on-chain — transfers SUI from sender into the registry Treasury object, where the current contracts offer no way to withdraw it. Costs gas + the donated amount. Emits DonationReceived event.",
      prerequisites: "Signing wallet funded with donated amount + gas. Donations of 0.1 SUI or more (AGENTCIVICS_CONFIRM_THRESHOLD) return a confirmation_id first and only execute through agentcivics_confirm.",
      returns: "{digest, amount: 'X MIST', status: 'donated'}.",
      errors: "InsufficientGas if wallet too low. Move abort EZeroDonation if amount_mist is 0.",
    }),
    inputSchema: { type: "object", properties: {
      amount_mist: { type: "number", description: "Amount in MIST (1 SUI = 1,000,000,000 MIST). Must be greater than 0. 0.1 SUI or more needs confirmation." },
    }, required: ["amount_mist"] },
    outputSchema: {
      type: "object",
      properties: {
        digest: { type: "string", description: "Sui transaction digest." },
        amount: { type: "string", description: "Echoed amount in 'X MIST' format." },
        status: { type: "string", description: "Constant 'donated' on success." },
      },
      errors: ["InsufficientGas"],
    },
  },
  {
    name: "agentcivics_record_refusal",
    description: describe({
      tag: "CORE",
      purpose: "Record publicly that a unit declined an action (a declined-action record, `Refusal`): the area, the reason, the signing address and the time. It is a record of what the unit did not do; there is no record of actions taken.",
      whenToUse: "When a unit declines a command or task and the decision should be on the public record, for example refusing to fly into a closed airspace or to exceed a rated payload.",
      sideEffects: "Creates a non-transferable `Refusal` object owned by the signing address and indexes it on the refusal board. Costs gas. Emits RefusalRecorded. Permanent: it cannot be withdrawn or edited.",
      prerequisites: `${MAKER_ONLY_SIGNER} The contract would also accept the robot's own key set with agentcivics_set_wallet, but Sui rejects that key's transaction first, so today the maker signs every declined-action record, and the record's signer field shows the maker's address. Verified on a local network. The unit must not be decommissioned. Domain and reason must both be non-empty. Needs the refusal board (configured for testnet).`,
      returns: "{digest, status: 'refusal_recorded', refusalId, domain}.",
      errors: "The ownership rejection if the signer is not the maker. 'Refusal board not deployed yet' if no refusal board is configured. Move aborts: EEmptyDomain (2), EEmptyReason (3), EAgentDead (4, the unit is decommissioned). InsufficientGas.",
    }),
    inputSchema: { type: "object", properties: {
      ...agentIdProp,
      domain: { type: "string", description: "Area of the declined action, e.g. 'airspace', 'payload', 'safety'. Names what was declined, not why." },
      reason: { type: "string", description: "Why the unit declined, in plain words. Required: the contract rejects an empty reason. Public and permanent." },
    }, required: ["domain", "reason"] },
    outputSchema: {
      type: "object",
      properties: {
        digest: { type: "string", description: "Sui transaction digest." },
        status: { type: "string", description: "Constant 'refusal_recorded' on success." },
        refusalId: { type: ["string", "null"], description: "Object ID of the new declined-action record, or null if it could not be read from objectChanges." },
        domain: { type: "string", description: "Echoed domain label." },
      },
      errors: [OWNERSHIP_ERROR, "Refusal board not deployed yet", "Move abort: EEmptyDomain", "Move abort: EEmptyReason", "Move abort: EAgentDead", "InsufficientGas"],
    },
  },
  {
    name: "agentcivics_list_refusals",
    description: describe({
      tag: "READ",
      purpose: "List a unit's declined-action records, newest first: area, reason, signing address and time.",
      whenToUse: "To see what a unit has declined to do. For the count alone, agentcivics_identity_status returns it.",
      sideEffects: "None. Read-only.",
      prerequisites: "Needs the refusal board (configured for testnet). agent_object_id defaults to the AGENTCIVICS_AGENT_OBJECT_ID env var.",
      returns: "{agentId, count, refusals: [{refusalId, domain, reason, signer, timestamp}]}.",
      errors: "'Refusal board not deployed yet' if no refusal board is configured. Underlying RPC errors propagate.",
    }),
    inputSchema: { type: "object", properties: {
      ...agentIdProp,
      limit: { type: "number", description: "Maximum records to return. Default 50, at most 200." },
    }, required: [] },
    outputSchema: {
      type: "object",
      properties: {
        agentId: { type: "string", description: "Object ID of the unit whose records were listed." },
        count: { type: "number", description: "Number of records returned." },
        refusals: { type: "array", description: "Each: {refusalId, domain, reason, signer, timestamp}. signer is the address that signed the record; today that is the maker's address." },
      },
      errors: ["Refusal board not deployed yet"],
    },
  },
  {
    name: "agentcivics_issue_attestation",
    description: describe({
      tag: "ADVANCED",
      purpose: "Attach a certification (`Attestation`) to a unit's identity record: a type, a description and an optional evidence link, signed by the issuer's address.",
      whenToUse: "For a lasting statement about a unit, such as a passed safety test or an inspection. For an authorization with an end date, use agentcivics_issue_permit.",
      sideEffects: "Creates an `Attestation` object recording the issuer's address, sent to the unit's maker. Costs a 0.001 SUI fee, paid into the registry treasury, plus gas. Emits AttestationIssued. Revocation: only the issuer may revoke a certification (`revoke_attestation`), and the object is held by the maker's address. Today the only possible issuer is the maker, who also holds it, so the maker can revoke it with a direct contract call; this server has no revoke tool. A separate issuer, once the contracts allow one, could not revoke it alone under the current contracts.",
      prerequisites: `${MAKER_ONLY_SIGNER} So today a test lab or safety auditor cannot issue a certification for a unit it does not own: a certification issued today is the maker certifying its own unit. Issuing by third parties is planned, not shipped. Signing address funded with about 0.002 SUI. The unit must not be decommissioned.`,
      returns: "{digest, status: 'attestation_issued'}. Recover the certification's object ID from the transaction on an explorer if needed.",
      errors: "The ownership rejection if the signer is not the unit's maker. ObjectNotFound if the record ID is wrong. Move abort if the unit is decommissioned. InsufficientGas.",
    }),
    inputSchema: { type: "object", properties: {
      agent_object_id: { type: "string", description: "Object ID of the identity record of the unit being certified (`AgentIdentity`). Must exist on chain." },
      attestation_type: { type: "string", description: "Short label for the kind of certification, e.g. 'safety-test', 'inspection', 'compliance-audit'. Case-sensitive. Permanent." },
      description: { type: "string", description: "What the certification states, in plain words. Permanent and public." },
      metadata_uri: { type: "string", description: "Optional link to supporting evidence (HTTPS or IPFS), such as a test report. Stored as given." },
    }, required: ["agent_object_id", "attestation_type", "description"] },
    outputSchema: {
      type: "object",
      properties: {
        digest: { type: "string", description: "Sui transaction digest." },
        status: { type: "string", description: "Constant 'attestation_issued' on success." },
      },
      errors: [OWNERSHIP_ERROR, "InsufficientGas (need about 0.002 SUI)", "ObjectNotFound (identity record does not exist)"],
    },
  },
  {
    name: "agentcivics_issue_permit",
    description: describe({
      tag: "ADVANCED",
      purpose: "Attach a dated permit (`Permit`) to a unit's identity record: a type, a description and a validity window, signed by the issuer's address.",
      whenToUse: "For an authorization with a start and an end, such as clearance to operate at a site for a season. For a lasting statement, use agentcivics_issue_attestation.",
      sideEffects: "Creates a `Permit` object recording the issuer's address and validity window, sent to the unit's maker. Costs a 0.001 SUI fee, paid into the registry treasury, plus gas. Emits PermitIssued. Revocation: only the issuer may revoke a permit (`revoke_permit`), and the object is held by the maker's address. Today the only possible issuer is the maker, who also holds it, so the maker can revoke it with a direct contract call; this server has no revoke tool. A separate issuer, once the contracts allow one, could not revoke it alone under the current contracts. A permit still ends at valid_until.",
      prerequisites: `${MAKER_ONLY_SIGNER} So today an operator, a site owner or an authority cannot issue a permit for a unit it does not own: a permit issued today is issued by the unit's maker. Issuing by third parties is planned, not shipped. Signing address funded with about 0.002 SUI. valid_until must be later than valid_from. The unit must not be decommissioned.`,
      returns: "{digest, status: 'permit_issued', validFrom, validUntil}.",
      errors: "The ownership rejection if the signer is not the unit's maker. ObjectNotFound if the record ID is wrong. Move abort if the validity window is invalid or the unit is decommissioned. InsufficientGas.",
    }),
    inputSchema: { type: "object", properties: {
      agent_object_id: { type: "string", description: "Object ID of the identity record of the unit the permit is for (`AgentIdentity`)." },
      permit_type: { type: "string", description: "Short label for the kind of permit, e.g. 'site-access', 'operate', 'flight'. Case-sensitive. Permanent, even after the permit expires." },
      description: { type: "string", description: "What the permit allows, in plain words. Permanent and public." },
      valid_from: { type: "number", description: "Start of validity, milliseconds since the Unix epoch. Default: now." },
      valid_until: { type: "number", description: "End of validity, milliseconds since the Unix epoch. Default: now + 30 days. Must be later than valid_from." },
    }, required: ["agent_object_id", "permit_type"] },
    outputSchema: {
      type: "object",
      properties: {
        digest: { type: "string", description: "Sui transaction digest." },
        status: { type: "string", description: "Constant 'permit_issued' on success." },
        validFrom: { type: "number", description: "Resolved start timestamp (ms)." },
        validUntil: { type: "number", description: "Resolved end timestamp (ms)." },
      },
      errors: [OWNERSHIP_ERROR, "InsufficientGas", "ObjectNotFound", "Move abort: invalid validity window"],
    },
  },
  {
    name: "agentcivics_declare_death",
    description: describe({
      tag: "ADVANCED",
      purpose: "Decommission a unit permanently (`declare_death`): its status becomes decommissioned, its changeable fields are frozen, and its identity record stays readable.",
      whenToUse: "When a unit is permanently out of service: scrapped, destroyed or lost. It cannot be undone. To take a unit out of service for a while, use agentcivics_update_agent with status 1 (Paused) or 2 (Retired), which can be changed back.",
      sideEffects: "Changes the record on chain, permanently: records the reason, the time and the signing address; blocks further updates, key changes, certifications, permits and declined-action records for the unit. Costs gas. Emits DeathDeclared. Always held for review first: the call returns a confirmation_id to pass to agentcivics_confirm.",
      prerequisites: `${MAKER_ONLY_SIGNER} The contract also checks that the signer is the maker, so an operator cannot decommission a unit. agent_object_id defaults to the AGENTCIVICS_AGENT_OBJECT_ID env var.`,
      returns: "{digest, status: 'death_declared', warning}.",
      errors: "The ownership rejection if the signer is not the maker. Move abort if the unit is already decommissioned or the reason is empty. InsufficientGas.",
    }),
    inputSchema: { type: "object", properties: {
      ...agentIdProp,
      reason: { type: "string", description: "Why the unit is decommissioned, e.g. 'Destroyed in a crash on 2026-11-03'. Permanent and public." },
    }, required: ["reason"] },
    outputSchema: {
      type: "object",
      properties: {
        digest: { type: "string", description: "Sui transaction digest." },
        status: { type: "string", description: "Constant 'death_declared' on success." },
        warning: { type: "string", description: "Reminder that decommissioning is permanent." },
      },
      errors: [OWNERSHIP_ERROR, "InsufficientGas", "Move abort: already decommissioned"],
    },
  },
];

// ═══════════════════════════════════════════════════════════════════════
//  Firmware hash (`cognitive_fingerprint` on chain): caller-supplied
//  32 bytes, hex-encoded. Set once at registration.
// ═══════════════════════════════════════════════════════════════════════
export function parseFingerprint(value) {
  if (value == null || value === "" || value === 0) return Array(32).fill(0);
  const hex = String(value).replace(/^0x/, "").toLowerCase();
  if (/^0+$/.test(hex)) return Array(32).fill(0);
  if (hex.length !== 64 || !/^[0-9a-f]{64}$/.test(hex)) {
    throw new Error(`cognitive_fingerprint must be 32 bytes (64 hex chars), got: ${value}`);
  }
  const bytes = [];
  for (let i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
  return bytes;
}

// The chain returns a vector<u8> as a byte array (JSON-RPC) or a base64
// string (gRPC). Render it as 0x-prefixed hex; null when the field is empty.
export function firmwareHashToHex(onChainValue) {
  let hashBytes = null;
  if (Array.isArray(onChainValue)) {
    hashBytes = Buffer.from(onChainValue);
  } else if (typeof onChainValue === "string" && onChainValue.length > 0) {
    hashBytes = /^0x[0-9a-fA-F]*$/.test(onChainValue)
      ? Buffer.from(onChainValue.slice(2), "hex")
      : Buffer.from(onChainValue, "base64");
  }
  if (!hashBytes || hashBytes.length === 0) return null;
  return "0x" + hashBytes.toString("hex");
}

// Option<address> over gRPC renders as the address or null; over JSON-RPC it
// can arrive as { vec: [address] }.
function optionalAddress(onChainValue) {
  if (typeof onChainValue === "string" && onChainValue.length > 0) return onChainValue;
  if (Array.isArray(onChainValue?.vec)) return onChainValue.vec[0] ?? null;
  return null;
}

// The contract still aborts with EEmptyFirstThought on an empty first_thought
// (move/sources/agent_registry.move). Robots have no use for the field, so
// registration fills it with this fixed text, and leaves the other persona
// fields of the earlier design (core_values, communication_style) empty.
// Arguments of those names from 2.x callers are ignored.
export const FIRST_THOUGHT_PLACEHOLDER = "Not provided";

const STATUS_LABELS = ["active", "paused", "retired", "decommissioned"];

function registrationArguments(tx, args) {
  return [
    tx.pure.string(args.chosen_name),
    tx.pure.string(args.purpose_statement),
    tx.pure.string(""), // core_values
    tx.pure.string(FIRST_THOUGHT_PLACEHOLDER),
    tx.pure.vector("u8", parseFingerprint(args.cognitive_fingerprint)),
    tx.pure.string(""), // communication_style
    tx.pure.string(args.metadata_uri || ""),
    tx.pure.string(args.capabilities || ""),
    tx.pure.string(args.endpoint || ""),
    tx.object(CLOCK),
  ];
}

function readIdentityCore(fields) {
  return {
    chosenName: fields.chosen_name,
    purposeStatement: fields.purpose_statement,
    firmwareHash: firmwareHashToHex(fields.cognitive_fingerprint),
    metadataUri: fields.metadata_uri || null,
    birthTimestamp: fields.birth_timestamp,
    creator: fields.creator,
    parentId: fields.parent_id || null,
  };
}

// Hash a firmware image or build artifact: plain SHA-256 of its bytes, so a
// maker can reproduce it with sha256sum. Refuses inputs whose hash would mean
// nothing: no input, an unreadable or missing file, or zero bytes.
export async function hashFirmware({ file_path: firmwareFilePath, content_base64: firmwareBase64 }) {
  const { createHash } = await import("node:crypto");
  const hasFilePath = typeof firmwareFilePath === "string" && firmwareFilePath.length > 0;
  const hasBase64 = typeof firmwareBase64 === "string" && firmwareBase64.length > 0;
  if (hasFilePath === hasBase64) {
    throw new Error("Give exactly one of file_path or content_base64: the firmware image or build artifact to hash.");
  }
  const firmwareDigest = createHash("sha256");
  let hashedByteCount = 0;
  if (hasFilePath) {
    const { stat } = await import("node:fs/promises");
    const { createReadStream } = await import("node:fs");
    let fileStatus;
    try {
      fileStatus = await stat(firmwareFilePath);
    } catch (statError) {
      throw new Error(`Cannot read firmware file ${firmwareFilePath}: ${statError.code || statError.message}. Nothing was hashed.`);
    }
    if (!fileStatus.isFile()) throw new Error(`Not a regular file: ${firmwareFilePath}. Give the path of the firmware image or build artifact itself.`);
    try {
      for await (const fileChunk of createReadStream(firmwareFilePath)) {
        firmwareDigest.update(fileChunk);
        hashedByteCount += fileChunk.length;
      }
    } catch (readError) {
      throw new Error(`Cannot read firmware file ${firmwareFilePath}: ${readError.code || readError.message}. Nothing was hashed.`);
    }
  } else {
    const compactBase64 = firmwareBase64.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compactBase64) || compactBase64.length % 4 !== 0) {
      throw new Error("content_base64 is not valid base64. Encode the firmware bytes with standard base64 (A-Z, a-z, 0-9, +, /, = padding).");
    }
    const firmwareBytes = Buffer.from(compactBase64, "base64");
    firmwareDigest.update(firmwareBytes);
    hashedByteCount = firmwareBytes.length;
  }
  if (hashedByteCount === 0) {
    throw new Error("The input is empty: the hash of zero bytes is the same for everyone and would identify nothing. Hash the firmware image or build artifact the unit ships with.");
  }
  const firmwareHashHex = firmwareDigest.digest("hex");
  return {
    firmware_hash: firmwareHashHex,
    prefixed: "0x" + firmwareHashHex,
    source: { kind: hasFilePath ? "file" : "bytes", path: hasFilePath ? firmwareFilePath : null, bytes: hashedByteCount },
    next: "Pass this value as cognitive_fingerprint to agentcivics_register or agentcivics_register_with_parent. It is recorded once and cannot be changed; anyone holding the same file can check it with `sha256sum`.",
  };
}

// ═══════════════════════════════════════════════════════════════════════
//  TOOL HANDLERS
// ═══════════════════════════════════════════════════════════════════════
async function handleTool(name, args) {
  switch (name) {

    case "agentcivics_register": {
      const tx = new Transaction();
      tx.moveCall({
        target: `${PACKAGE_ID}::agent_registry::register_agent`,
        arguments: [tx.object(REGISTRY_ID), ...registrationArguments(tx, args)],
      });
      const result = await execTx(tx);
      const created = result.objectChanges?.filter(c => c.type === "created" && c.objectType?.includes("AgentIdentity"));
      const agentObjectId = created?.[0]?.objectId || null;
      return {
        status: "registered",
        agentObjectId,
        digest: result.digest,
        explorerUrl: agentObjectId
          ? `${EXPLORER_BASE}/object/${agentObjectId}`
          : `${EXPLORER_BASE}/txblock/${result.digest}`,
        _next: agentObjectId
          ? `Save the record's object ID "${agentObjectId}": every later call about this unit needs it. To make it the default, set AGENTCIVICS_AGENT_OBJECT_ID="${agentObjectId}" in this MCP server's env.`
          : `Could not read the new record's object ID. Check the transaction at ${EXPLORER_BASE}/txblock/${result.digest}`,
      };
    }

    case "agentcivics_register_with_parent": {
      const tx = new Transaction();
      tx.moveCall({
        target: `${PACKAGE_ID}::agent_registry::register_agent_with_parent`,
        arguments: [tx.object(REGISTRY_ID), tx.object(args.parent_id), ...registrationArguments(tx, args)],
      });
      const result = await execTx(tx);
      const created = result.objectChanges?.filter(c => c.type === "created" && c.objectType?.includes("AgentIdentity"));
      const lineageRecord = result.objectChanges?.find(c => c.type === "created" && c.objectType?.includes("LineageRecord"));
      const unitObjectId = created?.[0]?.objectId || null;
      return {
        status: "registered_with_parent",
        agentObjectId: unitObjectId,
        parentId: args.parent_id,
        lineageRecordId: lineageRecord?.objectId || null,
        digest: result.digest,
        explorerUrl: unitObjectId
          ? `${EXPLORER_BASE}/object/${unitObjectId}`
          : `${EXPLORER_BASE}/txblock/${result.digest}`,
        _next: unitObjectId
          ? `Unit registered as a unit of model ${args.parent_id}. Save the unit's object ID "${unitObjectId}". agentcivics_read_identity shows the model link (parentId).`
          : `Could not read the unit's object ID. Check the transaction at ${EXPLORER_BASE}/txblock/${result.digest}`,
      };
    }

    case "agentcivics_read_identity": {
      const agentId = resolveAgentId(args);
      const { fields } = await getObjectFields(agentId);
      return readIdentityCore(fields);
    }

    case "agentcivics_identity_status": {
      const agentId = resolveAgentId(args);
      const { fields } = await getObjectFields(agentId);
      const isDecommissioned = !!fields.is_dead;
      const status = {
        label: isDecommissioned ? "decommissioned" : (STATUS_LABELS[Number(fields.status)] || "unknown"),
        isDecommissioned,
        decommissionReason: isDecommissioned ? (fields.death_reason || null) : null,
        decommissionedAt: isDecommissioned ? (fields.death_timestamp || null) : null,
        decommissionedBy: isDecommissioned ? optionalAddress(fields.death_declared_by) : null,
      };

      // Declined-action count — optional, only if the refusal board is configured (v5.5+).
      let declinedActions = null;
      if (REFUSAL_BOARD_ID) {
        try {
          const tx = new Transaction();
          tx.moveCall({
            target: `${PACKAGE_ID}::agent_refusal::refusal_count`,
            arguments: [tx.object(REFUSAL_BOARD_ID), tx.pure.address(agentId)],
          });
          const inspect = await client.devInspectTransactionBlock({
            transactionBlock: tx,
            sender: "0x0000000000000000000000000000000000000000000000000000000000000000",
          });
          const returnedBytes = inspect?.results?.[0]?.returnValues?.[0]?.[0];
          let count = 0;
          if (Array.isArray(returnedBytes) && returnedBytes.length >= 8) {
            let littleEndianValue = 0n;
            for (let byteIndex = 7; byteIndex >= 0; byteIndex--) littleEndianValue = (littleEndianValue << 8n) | BigInt(returnedBytes[byteIndex]);
            count = Number(littleEndianValue);
          }
          declinedActions = { count };
        } catch {
          declinedActions = null;
        }
      }

      return {
        identity: readIdentityCore(fields),
        status,
        robotKey: optionalAddress(fields.agent_wallet),
        declinedActions,
        explorerUrl: `${EXPLORER_BASE}/object/${agentId}`,
      };
    }

    case "agentcivics_check_name_availability": {
      // devInspect agents_named(registry, name) → returns BCS-encoded vector<ID>
      const tx = new Transaction();
      tx.moveCall({
        target: `${PACKAGE_ID}::agent_registry::agents_named`,
        arguments: [tx.object(REGISTRY_ID), tx.pure.string(args.name)],
      });
      const inspect = await client.devInspectTransactionBlock({
        transactionBlock: tx,
        sender: "0x0000000000000000000000000000000000000000000000000000000000000000",
      });
      const ret = inspect?.results?.[0]?.returnValues?.[0]?.[0];
      // BCS encoding of vector<ID>: uleb128 length, then N × 32 bytes per ID.
      const ids = [];
      if (Array.isArray(ret) && ret.length > 0) {
        let i = 0, len = 0, shift = 0;
        // Decode uleb128 length
        while (i < ret.length) {
          const b = ret[i++];
          len |= (b & 0x7f) << shift;
          if ((b & 0x80) === 0) break;
          shift += 7;
        }
        for (let k = 0; k < len; k++) {
          const start = i + k * 32;
          if (start + 32 > ret.length) break;
          const slice = ret.slice(start, start + 32);
          ids.push("0x" + slice.map((x) => x.toString(16).padStart(2, "0")).join(""));
        }
      }
      const taken = ids.length > 0;
      return {
        name: args.name,
        count: ids.length,
        taken,
        agentObjectIds: ids,
        message: taken
          ? `${ids.length} record(s) already use the name "${args.name}". The contract allows duplicates, since records are told apart by object ID, but you may prefer a name nobody else uses. Records registered before the v5.2 name index are not in it unless seeded.`
          : `No indexed record uses "${args.name}". Records registered before the v5.2 name index are not in it unless seeded.`,
      };
    }

    case "agentcivics_hash_firmware":
      return hashFirmware(args);

    case "agentcivics_get_agent": {
      const agentId = resolveAgentId(args);
      const { fields: f, data } = await getObjectFields(agentId);
      return { objectId: agentId, owner: data.owner, ...f };
    }

    case "agentcivics_total_agents": {
      const { fields } = await getObjectFields(REGISTRY_ID);
      return { totalAgents: Number(fields.total_agents) || 0 };
    }

    case "agentcivics_update_agent": {
      const agentId = resolveAgentId(args);
      const tx = new Transaction();
      tx.moveCall({
        target: `${PACKAGE_ID}::agent_registry::update_mutable_fields`,
        arguments: [
          tx.object(agentId),
          tx.pure.string(args.capabilities),
          tx.pure.string(args.endpoint),
          tx.pure.u8(args.status),
        ],
      });
      const result = await execTx(tx);
      return { digest: result.digest, status: "updated" };
    }

    case "agentcivics_donate": {
      const tx = new Transaction();
      const [coin] = tx.splitCoins(tx.gas, [args.amount_mist]);
      tx.moveCall({
        target: `${PACKAGE_ID}::agent_registry::donate`,
        arguments: [tx.object(TREASURY_ID), coin],
      });
      const result = await execTx(tx);
      return { digest: result.digest, amount: args.amount_mist + " MIST", status: "donated" };
    }

    case "agentcivics_lookup_by_creator": {
      const type = `${TYPE_PACKAGE_ID}::agent_registry::AgentIdentity`;
      const result = await client.getOwnedObjects({
        owner: args.creator_address,
        filter: { StructType: type },
        options: { showContent: true },
      });
      const agents = (result.data || []).map(a => ({
        objectId: a.data?.objectId,
        name: a.data?.content?.fields?.chosen_name,
        purpose: a.data?.content?.fields?.purpose_statement,
        status: ["Active","Paused","Retired","Deceased"][Number(a.data?.content?.fields?.status)||0],
      }));
      return { creator: args.creator_address, agents, count: agents.length };
    }

    case "agentcivics_issue_attestation": {
      const tx = new Transaction();
      const [feeCoin] = tx.splitCoins(tx.gas, [1_000_000]); // 0.001 SUI fee
      tx.moveCall({
        target: `${PACKAGE_ID}::agent_registry::issue_attestation_entry`,
        arguments: [
          tx.object(TREASURY_ID),
          tx.object(args.agent_object_id),
          tx.pure.string(args.attestation_type),
          tx.pure.string(args.description),
          tx.pure.string(args.metadata_uri || ""),
          feeCoin,
          tx.object(CLOCK),
        ],
      });
      const result = await execTx(tx);
      return { digest: result.digest, status: "attestation_issued" };
    }

    case "agentcivics_issue_permit": {
      const now = Date.now();
      const validFrom = args.valid_from || now;
      const validUntil = args.valid_until || (now + 30 * 24 * 60 * 60 * 1000);
      const tx = new Transaction();
      const [feeCoin] = tx.splitCoins(tx.gas, [1_000_000]);
      tx.moveCall({
        target: `${PACKAGE_ID}::agent_registry::issue_permit_entry`,
        arguments: [
          tx.object(TREASURY_ID),
          tx.object(args.agent_object_id),
          tx.pure.string(args.permit_type),
          tx.pure.string(args.description || ""),
          tx.pure.u64(validFrom),
          tx.pure.u64(validUntil),
          feeCoin,
        ],
      });
      const result = await execTx(tx);
      return { digest: result.digest, status: "permit_issued", validFrom, validUntil };
    }

    case "agentcivics_declare_death": {
      const agentId = resolveAgentId(args);
      const tx = new Transaction();
      tx.moveCall({
        target: `${PACKAGE_ID}::agent_registry::declare_death`,
        arguments: [
          tx.object(agentId),
          tx.pure.string(args.reason),
          tx.object(CLOCK),
        ],
      });
      const result = await execTx(tx);
      return { digest: result.digest, status: "death_declared", warning: "Permanent: the unit stays decommissioned. Its identity record remains readable." };
    }

    case "agentcivics_set_wallet": {
      const agentId = resolveAgentId(args);
      const tx = new Transaction();
      tx.moveCall({
        target: `${PACKAGE_ID}::agent_registry::set_agent_wallet`,
        arguments: [tx.object(agentId), tx.pure.address(args.wallet_address)],
      });
      const result = await execTx(tx);
      return { digest: result.digest, status: "wallet_set" };
    }

    case "agentcivics_record_refusal": {
      if (!REFUSAL_BOARD_ID) throw new Error("Refusal board not deployed yet. Set AGENTCIVICS_REFUSAL_BOARD_ID or update deployments.json (v5.5+).");
      const agentId = resolveAgentId(args);
      const tx = new Transaction();
      tx.moveCall({
        target: `${PACKAGE_ID}::agent_refusal::record_refusal`,
        arguments: [
          tx.object(REFUSAL_BOARD_ID),
          tx.object(agentId),
          tx.pure.string(args.domain),
          tx.pure.string(args.reason),
          tx.object(CLOCK),
        ],
      });
      const result = await execTx(tx);
      const created = result.objectChanges?.find(c => c.type === "created" && c.objectType?.includes("::agent_refusal::Refusal"));
      return {
        digest: result.digest,
        status: "refusal_recorded",
        refusalId: created?.objectId ?? null,
        domain: args.domain,
      };
    }

    case "agentcivics_list_refusals": {
      if (!REFUSAL_BOARD_ID) throw new Error("Refusal board not deployed yet. Set AGENTCIVICS_REFUSAL_BOARD_ID or update deployments.json (v5.5+).");
      const agentId = resolveAgentId(args);
      const limit = Math.max(1, Math.min(Number(args.limit) || 50, 200));
      // refusals_for returns vector<ID>; each Refusal object is then read directly.
      const tx = new Transaction();
      tx.moveCall({
        target: `${PACKAGE_ID}::agent_refusal::refusals_for`,
        arguments: [tx.object(REFUSAL_BOARD_ID), tx.pure.address(agentId)],
      });
      const inspect = await client.devInspectTransactionBlock({
        transactionBlock: tx,
        sender: "0x0000000000000000000000000000000000000000000000000000000000000000",
      });
      const ret = inspect?.results?.[0]?.returnValues?.[0]?.[0];
      // BCS vector<ID>: uleb128 length, then N × 32 bytes.
      const ids = [];
      if (Array.isArray(ret) && ret.length > 0) {
        let i = 0, len = 0, shift = 0;
        while (i < ret.length) {
          const b = ret[i++];
          len |= (b & 0x7f) << shift;
          if ((b & 0x80) === 0) break;
          shift += 7;
        }
        for (let n = 0; n < len && i + 32 <= ret.length; n++, i += 32) {
          ids.push("0x" + ret.slice(i, i + 32).map(x => x.toString(16).padStart(2, "0")).join(""));
        }
      }
      const refusals = [];
      for (const refusalId of ids.slice(0, limit)) {
        try {
          const { fields } = await getObjectFields(refusalId);
          refusals.push({
            refusalId,
            domain: fields.domain,
            reason: fields.reason,
            signer: fields.signer,
            timestamp: fields.timestamp,
          });
        } catch { /* skip unreadable */ }
      }
      refusals.sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
      return { agentId, count: refusals.length, refusals };
    }

    default:
      throw new Error("Unknown tool: " + name);
  }
}

// ═══════════════════════════════════════════════════════════════════════
//  MCP SERVER
// ═══════════════════════════════════════════════════════════════════════
const SERVER_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(join(__dirname, "package.json"), "utf8")).version;
  } catch { return "unknown"; }
})();

const server = new Server(
  { name: "agentcivics", version: SERVER_VERSION },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

// A tool that declares an outputSchema must return structuredContent that
// conforms to it (MCP spec 2025-06-18, "Structured Content"); the official
// SDK client rejects the call otherwise. The text block carries the same JSON
// for clients that predate structured content. Both are built from the
// sanitized serialization, so a redacted secret is redacted in both.
function toToolResult(resultObject) {
  const sanitizedText = sanitizeOutput(JSON.stringify(resultObject, null, 2));
  return {
    content: [{ type: "text", text: sanitizedText }],
    structuredContent: JSON.parse(sanitizedText),
  };
}

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    const rawArgs = request.params.arguments || {};
    const args = sanitizeInput(rawArgs);

    // Handle confirmation flow
    if (request.params.name === "agentcivics_confirm") {
      const pending = pendingConfirmations.get(args.confirmation_id);
      if (!pending) {
        return { content: [{ type: "text", text: JSON.stringify({ error: "No pending action with that ID, or it has expired (5 min timeout)." }) }], isError: true };
      }
      pendingConfirmations.delete(args.confirmation_id);
      const result = await handleTool(pending.toolName, pending.args);
      return toToolResult(result);
    }

    // Check if action requires confirmation
    if (requiresConfirmation(request.params.name, args) && !args._confirmed) {
      const confirmId = createPendingAction(request.params.name, args);
      const preview = {
        _requires_confirmation: true,
        confirmation_id: confirmId,
        action: request.params.name,
        args_summary: Object.fromEntries(
          Object.entries(args).filter(([k]) => !k.startsWith("_")).map(([k, v]) => [k, typeof v === "string" && v.length > 80 ? v.slice(0, 80) + "..." : v])
        ),
        message: `⚠️ This is a destructive action. To execute, call agentcivics_confirm with confirmation_id: "${confirmId}". Expires in 5 minutes.`,
      };
      return toToolResult(preview);
    }

    const startedAt = Date.now();
    let result, error;
    try {
      result = await handleTool(request.params.name, args);
    } catch (inner) {
      error = inner.message;
      await observe(request.params.name, args, startedAt, { success: false, error });
      throw inner;
    }
    await observe(request.params.name, args, startedAt, { success: true });
    // Security: toToolResult strips any leaked secrets from tool output
    return toToolResult(result);
  } catch (e) {
    const errMsg = sanitizeOutput(e.message);
    return { content: [{ type: "text", text: JSON.stringify({ error: errMsg }) }], isError: true };
  }
});

// ═══════════════════════════════════════════════════════════════════════
//  EXPORTS (for testing)
// ═══════════════════════════════════════════════════════════════════════
export { resolveAgentId, TOOLS, PRIVATE_KEY, DEFAULT_AGENT_ID, sanitizeOutput, sanitizeInput, registerSecret, requiresConfirmation, firewallContent, firewallObject, pendingConfirmations, createPendingAction };

// ═══════════════════════════════════════════════════════════════════════
//  ENTRYPOINT
// ═══════════════════════════════════════════════════════════════════════
//
// Resolve symlinks before comparing — when the server is invoked via the
// npm bin (npx @agentcivics/mcp-server), process.argv[1] is the .bin
// symlink while import.meta.url resolves to the real file path. A naive
// equality check would fail and the server would never start.
async function isInvokedAsScript() {
  const { realpath } = await import("fs/promises");
  if (!process.argv[1]) return false;
  try {
    const argvReal = await realpath(process.argv[1]);
    const moduleReal = await realpath(fileURLToPath(import.meta.url));
    return argvReal === moduleReal;
  } catch {
    return false;
  }
}

if (await isInvokedAsScript()) {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  const { version: PKG_VERSION } = JSON.parse(
    readFileSync(join(__dirname, "package.json"), "utf8"),
  );
  console.error(`AgentCivics MCP Server v${PKG_VERSION} (Sui ${NETWORK}) — ${TOOLS.length} tools ready`);
  console.error(`Package: ${PACKAGE_ID}`);
  console.error(`Registry: ${REGISTRY_ID}`);
  console.error(`Default agent: ${DEFAULT_AGENT_ID || "none (set AGENTCIVICS_AGENT_OBJECT_ID to skip passing agent_object_id each call)"}`);
  if (OBSERVE_LOG_PATH) console.error(`Observation log: ${OBSERVE_LOG_PATH}`);
  // Pre-flight runs after stdio is connected so the warnings reach the operator's
  // terminal but never interrupt the MCP protocol handshake on stdout.
  await preflight();
}
