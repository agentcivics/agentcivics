/**
 * robot-chain.mjs — where the robot package is, checking that it is the real
 * one, reading its objects, and signing calls to it.
 *
 * Which deployment. The robot package is not published on any network yet, so
 * no IDs ship with this server. They come from one deployment record:
 *   1. the file named by AGENTCIVICS_ROBOT_DEPLOYMENT_FILE, if set (and only
 *      that file: a set but unreadable path is an error, never a fallback);
 *   2. else robot-deployments.<network>.json next to this file (copied in at
 *      npm publish time, once the council has published);
 *   3. else ../move-robot/deployments.<network>.json (a repository checkout).
 * The record is the one the council's `scripts/deploy-robot.mjs verify
 * --public-record` writes (its private deployment file has the same fields and
 * is accepted too). With none, every robot tool answers that the robot
 * contracts are not published on that network yet. There is no environment
 * variable for single IDs, no fallback to the old package, and no default ID.
 *
 * Before the first call the record is checked against the chain: the node's
 * chain identifier must be the record's (and testnet's own, on testnet;
 * mainnet's is refused everywhere); Config and Directory must be objects of
 * the record's original package; the upgrade key inside Config must name the
 * record's latest package. A look-alike package, a record for another chain,
 * or a record left behind by an upgrade is refused with a sentence.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { existsSync } from "node:fs";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";
import { bcs } from "@mysten/sui/bcs";
import { deriveDynamicFieldID, isValidSuiAddress, normalizeSuiAddress } from "@mysten/sui/utils";
import { explainExecutionError } from "./robot-errors.mjs";

export const TESTNET_CHAIN_IDENTIFIER = "69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD";
export const MAINNET_CHAIN_IDENTIFIER = "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S";

export const SUPPORTED_NETWORKS = ["testnet", "devnet", "localnet"];
const DEFAULT_RPC_URLS = {
  testnet: "https://fullnode.testnet.sui.io:443",
  devnet: "https://fullnode.devnet.sui.io:443",
  localnet: "http://127.0.0.1:9000",
};

/** Initial certification and permit fee of the robot package: 0.001 SUI. */
export const DEFAULT_MAX_FEE_MIST = 1_000_000n;
/** The contract refuses any fee above 1 SUI. */
export const CONTRACT_FEE_CEILING_MIST = 1_000_000_000n;
export const MIST_PER_SUI = 1_000_000_000n;
/** Below this the robot's key does not pay its own gas. */
export const ROBOT_SELF_PAY_MINIMUM_MIST = 50_000_000n;

const WRITE_READABLE_TIMEOUT_MS = 30_000;

/** A refusal the server gives before signing anything. */
export class Refusal extends Error {
  constructor(reason, details = {}) {
    super(reason);
    this.name = "Refusal";
    this.details = details;
  }
}

export function formatSui(mistAmount) {
  const mist = BigInt(mistAmount);
  const whole = mist / MIST_PER_SUI;
  const fraction = (mist % MIST_PER_SUI).toString().padStart(9, "0").replace(/0+$/, "");
  return `${whole}${fraction ? `.${fraction}` : ""} SUI`;
}

// ── network and deployment ───────────────────────────────────────────────

/** { network, rpcUrl, refusal }: refusal is a sentence when the network cannot be used. */
export function resolveNetwork(environment) {
  const network = (environment.AGENTCIVICS_NETWORK || "testnet").trim().toLowerCase();
  const rpcUrl = environment.AGENTCIVICS_RPC_URL || DEFAULT_RPC_URLS[network] || null;
  if (network === "mainnet") {
    return { network, rpcUrl: null, refusal: "This server refuses mainnet. AgentCivics runs on testnet only; there is no mainnet deployment." };
  }
  if (!SUPPORTED_NETWORKS.includes(network)) {
    return { network, rpcUrl: null, refusal: `Unknown network '${network}'. Set AGENTCIVICS_NETWORK to one of ${SUPPORTED_NETWORKS.join(", ")}.` };
  }
  return { network, rpcUrl, refusal: null };
}

const RECORD_ID_FIELDS = ["originalPackage", "latestPackage", "configId", "directoryId"];

/** Checks a deployment record's shape; returns a sentence or null. */
export function deploymentRecordProblem(record, network) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return "it is not a JSON object";
  if (record.network !== network) return `it is for network '${record.network}', not '${network}'`;
  if (typeof record.chainIdentifier !== "string" || record.chainIdentifier.length < 32) return "it names no chain identifier";
  if (record.chainIdentifier === MAINNET_CHAIN_IDENTIFIER) return "it names mainnet's chain";
  if (network === "testnet" && record.chainIdentifier !== TESTNET_CHAIN_IDENTIFIER) return "it says testnet but names another chain";
  if (network !== "testnet" && record.chainIdentifier === TESTNET_CHAIN_IDENTIFIER) return `it says ${network} but names testnet's chain`;
  for (const fieldName of RECORD_ID_FIELDS) {
    if (typeof record[fieldName] !== "string" || !isValidSuiAddress(normalizeSuiAddress(record[fieldName]))) return `its ${fieldName} is not a Sui object ID`;
  }
  return null;
}

/**
 * Finds the robot deployment for `network`. Returns { record, source } or
 * { record: null, reason } where reason is the sentence every robot tool gives.
 */
export function findRobotDeployment({ network, environment, serverDirectory }) {
  const explicitPath = environment.AGENTCIVICS_ROBOT_DEPLOYMENT_FILE;
  const candidates = explicitPath
    ? [explicitPath]
    : [join(serverDirectory, `robot-deployments.${network}.json`), join(serverDirectory, "..", "move-robot", `deployments.${network}.json`)];
  for (const candidate of candidates) {
    if (!explicitPath && !existsSync(candidate)) continue;
    let record;
    try {
      record = JSON.parse(readFileSync(candidate, "utf8"));
    } catch (readError) {
      return { record: null, source: candidate, reason: `The robot deployment file ${candidate} cannot be read (${readError.code || "not valid JSON"}). Nothing is signed until it is fixed.` };
    }
    const problem = deploymentRecordProblem(record, network);
    if (problem) return { record: null, source: candidate, reason: `The robot deployment file ${candidate} is refused: ${problem}. Nothing is signed until it is fixed.` };
    const normalized = { ...record };
    for (const fieldName of RECORD_ID_FIELDS) normalized[fieldName] = normalizeSuiAddress(record[fieldName]);
    return { record: normalized, source: candidate, reason: null };
  }
  return {
    record: null,
    source: null,
    reason: `The robot contracts are not published on ${network} yet, so this server has nothing to call there. ` +
      "When the council publishes them, their IDs will come from move-robot/deployments." + network + ".json (or the file named by AGENTCIVICS_ROBOT_DEPLOYMENT_FILE). " +
      "Nothing was signed. The test-period entries on the old package can still be read with agentcivics_get_test_period_entry.",
  };
}

// ── decoding what gRPC returns ───────────────────────────────────────────

/** A vector<u8> arrives base64-encoded; render it as 0x-hex, or null when empty. */
export function bytesToHex(onChainValue) {
  if (onChainValue == null || onChainValue === "") return null;
  let bytes;
  if (Array.isArray(onChainValue)) bytes = Buffer.from(onChainValue);
  else if (typeof onChainValue === "string" && /^0x[0-9a-fA-F]*$/.test(onChainValue)) bytes = Buffer.from(onChainValue.slice(2), "hex");
  else bytes = Buffer.from(String(onChainValue), "base64");
  return bytes.length === 0 ? null : `0x${bytes.toString("hex")}`;
}

export function optionValue(onChainValue) {
  if (onChainValue == null) return null;
  if (Array.isArray(onChainValue?.vec)) return onChainValue.vec[0] ?? null;
  return onChainValue;
}

export function millisecondsToIso(onChainValue) {
  const milliseconds = Number(onChainValue);
  return milliseconds > 0 ? new Date(milliseconds).toISOString() : null;
}

/** Parses a 32-byte hash given as 64 hex characters (0x optional). */
export function parseHash(value, argumentName) {
  const hex = String(value ?? "").trim().replace(/^0x/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Refusal(`${argumentName} must be 32 bytes written as 64 hex characters; got ${JSON.stringify(String(value ?? "")).slice(0, 80)}.`);
  return Array.from(Buffer.from(hex, "hex"));
}

/** Parses an optional 32-byte hash: empty means none. */
export function parseOptionalHash(value, argumentName) {
  if (value == null || value === "") return [];
  return parseHash(value, argumentName);
}

export function parseObjectId(value, argumentName) {
  const text = String(value ?? "").trim();
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(text)) throw new Refusal(`${argumentName} must be a Sui object ID (0x followed by up to 64 hex characters); got ${JSON.stringify(text).slice(0, 80)}.`);
  return normalizeSuiAddress(text);
}

export const parseAddress = parseObjectId;

// ── the registry on chain ────────────────────────────────────────────────

export class RobotRegistry {
  constructor({ network, rpcUrl, record, source, partySigner, robotSigner, gasSigner = null, maxFeeMist, testGateDirectory = null }) {
    this.network = network;
    this.rpcUrl = rpcUrl;
    this.record = record;
    this.source = source;
    this.partySigner = partySigner;
    this.robotSigner = robotSigner;
    this.gasSigner = gasSigner;
    this.maxFeeMist = maxFeeMist;
    this.testGateDirectory = testGateDirectory;
    this.client = new SuiGrpcClient({ network, baseUrl: rpcUrl });
    this.verification = null;
    this.robotPackageIds = new Set([record.originalPackage, record.latestPackage]);
  }

  typeOf(moduleName, structName) {
    return `${this.record.originalPackage}::${moduleName}::${structName}`;
  }

  /** Checks the record against the chain once; a failed check is retried on the next call. */
  async verify() {
    if (!this.verification) {
      this.verification = this.#verifyAgainstChain().catch((verificationError) => {
        this.verification = null;
        throw verificationError;
      });
    }
    return this.verification;
  }

  async #verifyAgainstChain() {
    let chainIdentifier;
    try {
      ({ chainIdentifier } = await this.client.core.getChainIdentifier());
    } catch (networkError) {
      throw new Refusal(`The ${this.network} node at ${this.rpcUrl} did not answer (${networkError.message}). Nothing was signed.`);
    }
    if (chainIdentifier === MAINNET_CHAIN_IDENTIFIER) throw new Refusal(`The node at ${this.rpcUrl} answers with mainnet's chain. This server refuses mainnet.`);
    if (chainIdentifier !== this.record.chainIdentifier) {
      throw new Refusal(`The node at ${this.rpcUrl} is on chain ${chainIdentifier}, but the robot deployment file ${this.source} is for chain ${this.record.chainIdentifier}. Either the node or the file is for another network (or the network was reset). Nothing was signed.`);
    }
    const [configObject, directoryObject] = await this.readObjects([this.record.configId, this.record.directoryId]);
    if (!configObject || configObject.type !== this.typeOf("config", "Config")) {
      throw new Refusal(`Config ${this.record.configId} is not the configuration of package ${this.record.originalPackage} on this chain (found ${configObject?.type ?? "nothing"}). The deployment file ${this.source} does not describe the robot package; nothing was signed.`);
    }
    if (!directoryObject || directoryObject.type !== this.typeOf("party", "Directory")) {
      throw new Refusal(`Directory ${this.record.directoryId} is not the party directory of package ${this.record.originalPackage} (found ${directoryObject?.type ?? "nothing"}). Nothing was signed.`);
    }
    const upgradeCap = configObject.json.upgrade_cap ?? null;
    if (upgradeCap && normalizeSuiAddress(upgradeCap.package) !== this.record.latestPackage) {
      throw new Refusal(`The robot package was upgraded: Config now names package ${normalizeSuiAddress(upgradeCap.package)}, but the deployment file ${this.source} names ${this.record.latestPackage}. Update the deployment file to the council's latest record. Nothing was signed.`);
    }
    if (!upgradeCap && this.record.latestPackage !== this.record.originalPackage) {
      throw new Refusal(`The deployment file names an upgraded package, but Config holds no upgrade key. The file and the chain disagree; nothing was signed.`);
    }
    return { chainIdentifier };
  }

  async readObjects(objectIds) {
    const { objects } = await this.client.core.getObjects({ objectIds, include: { json: true } });
    return objects.map((object) => (object instanceof Error || !object?.json ? null : { objectId: object.objectId, type: object.type, json: object.json }));
  }

  async readObject(objectId) {
    const [object] = await this.readObjects([objectId]);
    return object;
  }

  /** Reads an object and refuses unless it is `module::Struct` of the robot package. */
  async expectObject(objectId, moduleName, structName, description) {
    const object = await this.readObject(objectId);
    if (!object) throw new Refusal(`${description} ${objectId} does not exist on ${this.network}. Nothing was signed.`);
    if (object.type !== this.typeOf(moduleName, structName)) {
      throw new Refusal(`${objectId} is not ${description.toLowerCase().startsWith("a") ? description.toLowerCase() : `a ${description.toLowerCase()}`} of the robot package (it is ${object.type}). Nothing was signed.`);
    }
    return object;
  }

  async readConfig() {
    const configObject = await this.readObject(this.record.configId);
    const json = configObject.json;
    return {
      admin: normalizeSuiAddress(json.admin),
      pendingAdmin: optionValue(json.pending_admin),
      version: Number(json.version),
      certificationFeeMist: BigInt(json.certification_fee),
      permitFeeMist: BigInt(json.permit_fee),
      registryOpen: json.upgrade_cap != null,
      upgradeCap: json.upgrade_cap ?? null,
    };
  }

  /** The value stored under `key` in a Table, or null. */
  async tableValue(tableId, keyType, keyBytes) {
    const fieldId = deriveDynamicFieldID(tableId, keyType, keyBytes);
    const field = await this.readObject(fieldId);
    return field ? field.json.value : null;
  }

  /** Values at indices [start, start + count) of a Table<u64, T>. */
  async tableRange(tableId, start, count) {
    if (count <= 0) return [];
    const fieldIds = [];
    for (let index = start; index < start + count; index += 1) {
      fieldIds.push(deriveDynamicFieldID(tableId, "u64", bcs.u64().serialize(index).toBytes()));
    }
    const values = [];
    for (let batchStart = 0; batchStart < fieldIds.length; batchStart += 50) {
      const batch = await this.readObjects(fieldIds.slice(batchStart, batchStart + 50));
      values.push(...batch.map((field) => (field ? field.json.value : null)));
    }
    return values;
  }

  async balanceOf(address) {
    const { balance } = await this.client.core.getBalance({ owner: address });
    return BigInt(balance.balance ?? 0);
  }

  // ── signing ──────────────────────────────────────────────────────────

  /**
   * Builds, simulates, signs and executes one transaction.
   *   signerRole: 'party' (the party key) or 'robot' (the robot's own key)
   *   build(transaction): adds the Move calls
   *   plan: the sentence saying what is signed
   * Returns a result object; a refusal by the contract in simulation comes
   * back as { status: 'refused', signed: false }, a refusal on chain as
   * { status: 'refused_on_chain', signed: true, digest }.
   */
  async signAndExecute({ signerRole, build, plan, previewOnly = false }) {
    const signer = signerRole === "robot" ? this.robotSigner : this.partySigner;
    if (!signer) {
      throw new Refusal(signerRole === "robot"
        ? "This server holds no robot key. Set AGENTCIVICS_ROBOT_KEY_FILE to a file holding the robot's own 'suiprivkey1…' key. Nothing was signed."
        : "This server holds no party key. Set AGENTCIVICS_PRIVATE_KEY_FILE to a file holding the key that controls your party record. Nothing was signed.");
    }
    let gasPayer = signer;
    if (signerRole === "robot") {
      const robotBalance = await this.balanceOf(signer.address);
      if (robotBalance < ROBOT_SELF_PAY_MINIMUM_MIST) {
        // A gas-only key first: it controls nothing, so it is the safer key to keep on a robot.
        const sponsor = this.gasSigner ?? this.partySigner;
        if (!sponsor) {
          throw new Refusal(
            `The robot's key ${signer.address} holds ${formatSui(robotBalance)} and this server has no other key to pay its gas, so this call cannot be completed with this server alone. ` +
            "Either give this server a gas-only key (AGENTCIVICS_GAS_KEY_FILE: an address holding a little SUI and controlling nothing), or give the robot's key a little SUI. " +
            "Sponsored gas from the hosted endpoint does not cover the robot contracts. Nothing was signed.",
          );
        }
        gasPayer = sponsor;
      }
    }
    const transaction = new Transaction();
    build(transaction);
    transaction.setSender(signer.address);
    if (gasPayer !== signer) transaction.setGasOwner(gasPayer.address);
    let transactionBytes;
    try {
      transactionBytes = await transaction.build({ client: this.client });
    } catch (buildError) {
      if (buildError?.executionError) {
        const explanation = explainExecutionError(buildError.executionError, (packageId) => this.#isRobotPackage(packageId));
        if (previewOnly) return { status: "preview", signed: false, sent: false, signer: signer.address, plan, would_be_refused: true, reason: explanation.reason, abort: explanation.abort };
        return { status: "refused", signed: false, sent: false, signer: signer.address, plan, reason: explanation.reason, abort: explanation.abort, refused_by: "the contract, in a simulation before signing" };
      }
      const message = String(buildError?.message ?? buildError);
      if (/No valid gas coins|insufficient.*gas|Unable to find.*gas|balance/i.test(message)) {
        throw new Refusal(`The gas payer ${gasPayer.address} has too little SUI for this transaction (${message}). Nothing was signed.`);
      }
      throw new Refusal(`The transaction could not be prepared: ${message}. Nothing was signed.`);
    }
    if (previewOnly) {
      return { status: "preview", signed: false, sent: false, signer: signer.address, plan, would_be_refused: false, gas: { paid_by: gasPayer.address, sponsored: gasPayer !== signer, cost_mist: null } };
    }
    const signatures = [(await signer.keypair.signTransaction(transactionBytes)).signature];
    if (gasPayer !== signer) signatures.push((await gasPayer.keypair.signTransaction(transactionBytes)).signature);
    await this.#waitAtTestGate();
    let response;
    try {
      response = await this.client.core.executeTransaction({
        transaction: transactionBytes,
        signatures,
        include: { effects: true, events: true, objectTypes: true, balanceChanges: true },
      });
    } catch (executionError) {
      return { status: "rejected", signed: true, sent: false, signer: signer.address, plan, reason: `The network rejected the signed transaction before running it: ${decodeURIComponent(executionError.message ?? String(executionError))}` };
    }
    const executed = response.Transaction ?? response.FailedTransaction;
    let readable = true;
    try {
      await this.client.core.waitForTransaction({ digest: executed.digest, timeout: WRITE_READABLE_TIMEOUT_MS });
    } catch {
      readable = false;
    }
    const gasUsed = executed.effects?.gasUsed;
    const gas = {
      paid_by: gasPayer.address,
      sponsored: gasPayer !== signer,
      cost_mist: gasUsed ? String(BigInt(gasUsed.computationCost) + BigInt(gasUsed.storageCost) - BigInt(gasUsed.storageRebate)) : null,
    };
    const base = { signed: true, sent: true, signer: signer.address, plan, digest: executed.digest, gas };
    if (!readable) base.note = `The transaction is on chain (digest ${executed.digest}) but the node did not serve it within ${WRITE_READABLE_TIMEOUT_MS / 1000} s. Do not send it again; read it again in a moment.`;
    if (!executed.status.success) {
      const explanation = explainExecutionError(executed.status.error, (packageId) => this.#isRobotPackage(packageId));
      return { ...base, status: "refused_on_chain", reason: explanation.reason, abort: explanation.abort, refused_by: "the contract, on chain (gas was paid)" };
    }
    const createdIds = new Set((executed.effects?.changedObjects ?? []).filter((change) => change.idOperation === "Created").map((change) => change.objectId));
    const created = Object.entries(executed.objectTypes ?? {})
      .filter(([objectId]) => createdIds.has(objectId))
      .map(([objectId, objectType]) => ({ objectId, type: objectType }));
    const events = (executed.events ?? [])
      .filter((emitted) => this.robotPackageIds.has(normalizeSuiAddress(emitted.eventType.split("::")[0])))
      .map((emitted) => ({ name: emitted.eventType.split("::").pop(), json: emitted.json }));
    return { ...base, status: "done", created, events };
  }

  #isRobotPackage(packageId) {
    if (!packageId) return true;
    return this.robotPackageIds.has(normalizeSuiAddress(packageId));
  }

  /**
   * Test hook, honoured only on a local network: between signing and sending,
   * write `waiting` in the gate directory and wait for `go`. The end-to-end
   * test uses it to change the fee while a signed certification is in flight.
   */
  async #waitAtTestGate() {
    if (!this.testGateDirectory || this.network !== "localnet") return;
    const { writeFileSync, rmSync } = await import("node:fs");
    const goPath = join(this.testGateDirectory, "go");
    writeFileSync(join(this.testGateDirectory, "waiting"), String(Date.now()));
    for (let attempt = 0; attempt < 600 && !existsSync(goPath); attempt += 1) await sleep(100);
    rmSync(goPath, { force: true });
    rmSync(join(this.testGateDirectory, "waiting"), { force: true });
  }
}
