#!/usr/bin/env node
/**
 * Rehearses the MCP server's writes on a THROWAWAY COPY of the robot
 * contracts on Sui testnet. The owner approved this on 2026-12-15 ("Rehearse
 * on a throwaway copy of the contracts"). It never touches the official
 * registry: every signing step first checks that what it targets is the
 * copy, and aborts otherwise, and the run ends by reading the official
 * Directory to show it is still empty.
 *
 * Not part of the npm package and not run by CI: it sends real testnet
 * transactions, signed by throwaway keys kept OUTSIDE the repository.
 *
 *   node mcp-server/rehearsal/testnet-copy.mjs <command> --folder <rehearsal folder>
 *
 * The folder holds keys/<role>.key (admin, maker, operator, certifier,
 * robot), sui-config/ (a Sui client config with only those keys, for
 * `sui client send-funds`), and everything this script writes: the copy's
 * deployment record, the state between commands and the results.
 *
 * Commands, in order:
 *   estimate        simulate the publish (checks disabled, nothing signed) and print the cost
 *   official        read the official Config and Directory (nothing signed)
 *   publish         publish the copy from the admin key and deposit its upgrade key
 *   fund            pay the role keys from the admin key, into their address balances
 *   run             drive the real server (stdio, this checkout) through every step
 *   permits         on the same copy, after run: a paid permit, its held revocation, the reads
 *   local-dry-run   all of the above on a throwaway LOCAL network, with fresh keys in an
 *                   empty --folder: proves the script before any testnet SUI is spent
 *
 * Guards: testnet only (the node's chain identifier is checked); the
 * official package, Config and Directory may be read but never appear in a
 * transaction, as a target or as an argument; the copy must be the package
 * this folder's admin key published, and the server must report it as
 * unofficial before any write.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";
import { decodeSuiPrivateKey } from "@mysten/sui/cryptography";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Secp256r1Keypair } from "@mysten/sui/keypairs/secp256r1";
import { normalizeSuiAddress } from "@mysten/sui/utils";

const SERVER_DIRECTORY = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPOSITORY_DIRECTORY = resolve(SERVER_DIRECTORY, "..");
const TESTNET_RPC_URL = "https://fullnode.testnet.sui.io:443";
const TESTNET_CHAIN_IDENTIFIER = "69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD";

// The official registry, written out here and read from the council's
// record: both must agree, and nothing this script signs may name either.
const OFFICIAL_HARDCODED = {
  package: "0xf86d74ee1277844b9008611ca173e32dfe515338bee8da48cfabb7dd66881fab",
  config: "0x9d5566438865e0866d6a8893e2c2d11580d36156b83d09aa44a6f39c83b0f998",
  directory: "0xa1000ef00967b4c51739c9038bba593dca2c795907a38a37fb4bf95dc7548919",
};
const officialRecord = JSON.parse(readFileSync(join(REPOSITORY_DIRECTORY, "move-robot", "deployments.testnet.json"), "utf8"));
if (normalizeSuiAddress(officialRecord.originalPackage) !== OFFICIAL_HARDCODED.package
  || normalizeSuiAddress(officialRecord.configId) !== OFFICIAL_HARDCODED.config
  || normalizeSuiAddress(officialRecord.directoryId) !== OFFICIAL_HARDCODED.directory) {
  throw new Error("move-robot/deployments.testnet.json does not name the official IDs this script guards against; stopping.");
}
const OFFICIAL_IDS = new Set([
  OFFICIAL_HARDCODED.package, OFFICIAL_HARDCODED.config, OFFICIAL_HARDCODED.directory,
  normalizeSuiAddress(officialRecord.latestPackage), normalizeSuiAddress(officialRecord.upgradeCapId),
]);

// ── arguments and folder ─────────────────────────────────────────────────

const [command, ...rest] = process.argv.slice(2);
const folderIndex = rest.indexOf("--folder");
if (!command || folderIndex < 0 || !rest[folderIndex + 1]) {
  console.error("usage: node mcp-server/rehearsal/testnet-copy.mjs <estimate|official|publish|fund|run|local-dry-run> --folder <rehearsal folder>");
  process.exit(2);
}
const FOLDER = resolve(rest[folderIndex + 1]);
if (FOLDER.startsWith(REPOSITORY_DIRECTORY + "/") || FOLDER === REPOSITORY_DIRECTORY) throw new Error("The rehearsal folder must be outside the repository.");
const ROLES = ["admin", "maker", "operator", "certifier", "robot"];
const keyPath = (role) => join(FOLDER, "keys", `${role}.key`);
let addresses = existsSync(join(FOLDER, "addresses.json")) ? JSON.parse(readFileSync(join(FOLDER, "addresses.json"), "utf8")) : null;
const recordPath = join(FOLDER, "copy-deployment.json");
const statePath = join(FOLDER, "rehearsal-state.json");
let resultsPath = join(FOLDER, "rehearsal-results.json");
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { digests: [] };
const saveState = () => writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");

function loadAdminKeypair() {
  const { scheme, secretKey } = decodeSuiPrivateKey(readFileSync(keyPath("admin"), "utf8").trim());
  if (scheme !== "ED25519") throw new Error("admin key is not Ed25519");
  const keypair = Ed25519Keypair.fromSecretKey(secretKey);
  if (keypair.toSuiAddress() !== addresses.admin) throw new Error("admin key does not match addresses.json");
  return keypair;
}

// Where the copy goes: testnet, or a throwaway local network for local-dry-run.
const TARGET = { network: "testnet", rpcUrl: TESTNET_RPC_URL, chainIdentifier: TESTNET_CHAIN_IDENTIFIER };
let client = new SuiGrpcClient({ network: "testnet", baseUrl: TESTNET_RPC_URL });
// The official registry is always read on testnet, whatever the target.
const testnetReader = new SuiGrpcClient({ network: "testnet", baseUrl: TESTNET_RPC_URL });
const formatSui = (mist) => `${(Number(mist) / 1e9).toFixed(6)} SUI`;

async function balanceOf(address) {
  const { balance } = await client.core.getBalance({ owner: address });
  return { total: BigInt(balance.balance), coin: BigInt(balance.coinBalance ?? 0), address: BigInt(balance.addressBalance ?? 0) };
}

// ── guards ───────────────────────────────────────────────────────────────

async function guardTestnet() {
  const { chainIdentifier } = await client.core.getChainIdentifier();
  if (chainIdentifier !== TARGET.chainIdentifier) throw new Error(`GUARD: the node at ${TARGET.rpcUrl} answers chain ${chainIdentifier}, not ${TARGET.network}; stopping.`);
}

/** Every 0x… value in a transaction or tool call: none may be an official ID. */
function guardNoOfficialId(label, value) {
  const text = typeof value === "string" ? value : JSON.stringify(value, (key, inner) => (typeof inner === "bigint" ? inner.toString() : inner));
  for (const match of text.matchAll(/0x[0-9a-fA-F]{1,64}/g)) {
    if (OFFICIAL_IDS.has(normalizeSuiAddress(match[0]))) throw new Error(`GUARD: ${label} names the official ID ${match[0]}; stopping before signing.`);
  }
}

/** The copy: published by this folder's admin, not the official package, and its Config on chain belongs to it. */
async function guardCopy() {
  if (!existsSync(recordPath)) throw new Error("GUARD: no copy record yet; run publish first.");
  const record = JSON.parse(readFileSync(recordPath, "utf8"));
  for (const field of ["originalPackage", "latestPackage", "configId", "directoryId", "upgradeCapId"]) {
    if (OFFICIAL_IDS.has(normalizeSuiAddress(record[field]))) throw new Error(`GUARD: the copy record's ${field} is an official ID; stopping.`);
  }
  if (record.originalPackage !== state.copyPackage || record.admin !== addresses.admin) throw new Error("GUARD: the copy record is not the package this folder's admin published; stopping.");
  if (createHash("sha256").update(readFileSync(recordPath)).digest("hex") !== state.recordHash) throw new Error("GUARD: the copy record changed on disk since publish; stopping.");
  const { object } = await client.core.getObject({ objectId: record.configId, include: { json: true } });
  if (!object.type.startsWith(`${record.originalPackage}::config::Config`)) throw new Error(`GUARD: Config ${record.configId} is ${object.type}, not the copy's; stopping.`);
  if (normalizeSuiAddress(object.json.admin) !== addresses.admin) throw new Error("GUARD: the copy's Config names another admin; stopping.");
  return record;
}

// ── signing outside the server (publish, deposit) ────────────────────────

async function signAndRun(keypair, label, build) {
  await guardTestnet();
  const transaction = new Transaction();
  build(transaction);
  transaction.setSender(keypair.toSuiAddress());
  guardNoOfficialId(label, transaction.getData());
  const bytes = await transaction.build({ client });
  const { signature } = await keypair.signTransaction(bytes);
  const response = await client.core.executeTransaction({ transaction: bytes, signatures: [signature], include: { effects: true, objectTypes: true } });
  const executed = response.Transaction ?? response.FailedTransaction;
  await client.core.waitForTransaction({ digest: executed.digest });
  state.digests.push({ label, digest: executed.digest, success: executed.status.success });
  saveState();
  if (!executed.status.success) throw new Error(`${label} failed on chain (${executed.digest}): ${JSON.stringify(executed.status.error)}`);
  return executed;
}

function buildPackage() {
  // A throwaway build config that knows only testnet and holds no key.
  const buildConfigDirectory = join(FOLDER, "build-config");
  execFileSync("mkdir", ["-p", buildConfigDirectory]);
  const keystorePath = join(buildConfigDirectory, "sui.keystore");
  writeFileSync(keystorePath, "[]");
  writeFileSync(join(buildConfigDirectory, "client.yaml"), [
    "---", "keystore:", `  File: ${keystorePath}`, "envs:", `  - alias: ${TARGET.network}`, `    rpc: "${TARGET.rpcUrl}"`,
    "    ws: ~", "    basic_auth: ~", `active_env: ${TARGET.network}`, "active_address: ~", "",
  ].join("\n"));
  const output = execFileSync("sui", ["move", "build", "--build-env", "testnet", "--dump-bytecode-as-base64", "--path", join(REPOSITORY_DIRECTORY, "move-robot")], {
    encoding: "utf8", env: { ...process.env, SUI_CONFIG_DIR: buildConfigDirectory }, stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(output.slice(output.indexOf("{")));
}

function publishCommands(transaction, build, adminAddress) {
  const [upgradeCap] = transaction.publish({ modules: build.modules, dependencies: build.dependencies });
  transaction.transferObjects([upgradeCap], adminAddress);
}

// ── commands ─────────────────────────────────────────────────────────────

async function estimate() {
  await guardTestnet();
  const build = buildPackage();
  const transaction = new Transaction();
  publishCommands(transaction, build, addresses.admin);
  transaction.setSender(addresses.admin);
  const referenceGasPrice = BigInt((await client.core.getReferenceGasPrice()).referenceGasPrice);
  transaction.setGasPrice(referenceGasPrice);
  transaction.setGasBudget(5_000_000_000n);
  transaction.setGasPayment([]);
  guardNoOfficialId("publish (simulated)", transaction.getData());
  // Checks disabled: a dev-inspect style simulation, so an unfunded sender
  // still shows the gas the publish would use. Nothing is signed or sent.
  const simulated = await client.core.simulateTransaction({ transaction, checksEnabled: false, doGasSelection: false, include: { effects: true } });
  const executed = simulated.Transaction ?? simulated.FailedTransaction;
  const gasUsed = executed.effects.gasUsed;
  const net = BigInt(gasUsed.computationCost) + BigInt(gasUsed.storageCost) - BigInt(gasUsed.storageRebate);
  console.log(JSON.stringify({
    status: executed.status,
    reference_gas_price: String(referenceGasPrice),
    modules: build.modules.length,
    publish_gas: { computation: gasUsed.computationCost, storage: gasUsed.storageCost, rebate: gasUsed.storageRebate, net_mist: String(net), net_sui: formatSui(net) },
  }, null, 2));
}

async function official() {
  const directory = (await testnetReader.core.getObject({ objectId: OFFICIAL_HARDCODED.directory, include: { json: true } })).object;
  const config = (await testnetReader.core.getObject({ objectId: OFFICIAL_HARDCODED.config, include: { json: true } })).object;
  const summary = {
    directory: { id: OFFICIAL_HARDCODED.directory, version: directory.version, parties: directory.json.parties.size },
    config: { id: OFFICIAL_HARDCODED.config, version: config.version, admin: config.json.admin, certification_fee: config.json.certification_fee, permit_fee: config.json.permit_fee },
    empty: directory.json.parties.size === "0",
  };
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

async function publish() {
  if (state.copyPackage) throw new Error(`A copy was already published from this folder (${state.copyPackage}); only one copy is allowed.`);
  const admin = loadAdminKeypair();
  const before = await balanceOf(addresses.admin);
  console.log(`admin ${addresses.admin} holds ${formatSui(before.total)} (address balance ${formatSui(before.address)}, coins ${formatSui(before.coin)})`);
  const build = buildPackage();
  const published = await signAndRun(admin, "publish the throwaway copy", (transaction) => publishCommands(transaction, build, addresses.admin));
  const createdIds = new Set((published.effects?.changedObjects ?? []).filter((change) => change.idOperation === "Created").map((change) => change.objectId));
  const created = Object.entries(published.objectTypes).filter(([objectId]) => createdIds.has(objectId));
  const findCreated = (typeSuffix) => normalizeSuiAddress(created.find(([, objectType]) => objectType.endsWith(typeSuffix))[0]);
  const copyPackage = normalizeSuiAddress(created.find(([, objectType]) => objectType === "package")[0]);
  if (OFFICIAL_IDS.has(copyPackage)) throw new Error("GUARD: the publish returned an official ID; stopping.");
  const record = {
    network: TARGET.network,
    chainIdentifier: TARGET.chainIdentifier,
    originalPackage: copyPackage,
    latestPackage: copyPackage,
    configId: findCreated("::config::Config"),
    directoryId: findCreated("::party::Directory"),
    upgradeCapId: findCreated("::package::UpgradeCap"),
    publishTransaction: published.digest,
    latestVersion: { package: copyPackage, version: 1 },
    admin: addresses.admin,
    verifiedCommit: null,
  };
  writeFileSync(recordPath, JSON.stringify(record, null, 2) + "\n");
  state.copyPackage = copyPackage;
  state.recordHash = createHash("sha256").update(readFileSync(recordPath)).digest("hex");
  saveState();
  await guardCopy();
  await signAndRun(admin, "deposit the copy's upgrade key into its Config", (transaction) => transaction.moveCall({
    target: `${copyPackage}::config::deposit_upgrade_cap`,
    arguments: [transaction.object(record.configId), transaction.object(record.upgradeCapId)],
  }));
  const after = await balanceOf(addresses.admin);
  console.log(JSON.stringify({ copy_package: copyPackage, record: recordPath, cost: formatSui(before.total - after.total), admin_left: formatSui(after.total) }, null, 2));
}

const FUNDING_MIST = { maker: 400_000_000n, operator: 400_000_000n, certifier: 250_000_000n };

async function fund() {
  await guardTestnet();
  await guardCopy();
  for (const [role, amountMist] of Object.entries(FUNDING_MIST)) {
    if (state.funded?.[role]) { console.log(`${role} already funded`); continue; }
    const before = await balanceOf(addresses[role]);
    // `sui client send-funds` pays into the recipient's address balance, so the
    // role keys own no coin object: the rehearsal runs on address balances.
    const output = execFileSync("sui", ["client", "send-funds", "--to", addresses[role], "--amount", String(amountMist), "--json"], {
      encoding: "utf8", env: { ...process.env, SUI_CONFIG_DIR: join(FOLDER, "sui-config") }, stdio: ["ignore", "pipe", "pipe"],
    });
    const result = JSON.parse(output.slice(output.indexOf("{")));
    const digest = result.digest ?? result.effects?.transactionDigest ?? null;
    state.digests.push({ label: `send ${formatSui(amountMist)} to the ${role} key's address balance`, digest, success: true });
    state.funded = { ...(state.funded ?? {}), [role]: true };
    saveState();
    for (let attempt = 0; attempt < 60 && (await balanceOf(addresses[role])).total < before.total + amountMist; attempt += 1) await new Promise((wait) => setTimeout(wait, 1000));
    const after = await balanceOf(addresses[role]);
    console.log(`${role}: ${formatSui(after.total)} (address balance ${formatSui(after.address)}, coins ${formatSui(after.coin)}) — ${digest}`);
  }
}

// ── the run: the real server, through MCP over stdio ────────────────────

class RoleServer {
  constructor(label, environment) { this.label = label; this.environment = environment; }
  async start() {
    const cleanEnvironment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AGENTCIVICS_") && !name.startsWith("SUI_")));
    this.transport = new StdioClientTransport({
      command: process.execPath, args: [join(SERVER_DIRECTORY, "index.mjs")], cwd: SERVER_DIRECTORY,
      env: { ...cleanEnvironment, AGENTCIVICS_NETWORK: TARGET.network, ...(TARGET.network === "localnet" ? { AGENTCIVICS_RPC_URL: TARGET.rpcUrl } : {}), ...this.environment }, stderr: "pipe",
    });
    this.stderr = "";
    this.transport.stderr?.on("data", (chunk) => { this.stderr += chunk; });
    this.client = new Client({ name: `rehearsal-${this.label}`, version: "0" });
    await this.client.connect(this.transport);
    return this;
  }
  async call(toolName, toolArguments) {
    const result = await this.client.callTool({ name: toolName, arguments: toolArguments }, undefined, { timeout: 180_000 });
    const text = result.content?.[0]?.text ?? "";
    let payload = result.structuredContent ?? null;
    if (!payload) { try { payload = JSON.parse(text); } catch { payload = { text }; } }
    return { isError: Boolean(result.isError), payload };
  }
  async stop() { try { await this.client?.close(); } catch { /* closed */ } }
}

const results = [];
function recordResult(step, expected, actual, passed, digest = null) {
  results.push({ step, expected, actual, passed, digest });
  console.log(`${passed ? "ok  " : "FAIL"} ${step}${digest ? ` (${digest})` : ""}${passed ? "" : `\n     expected: ${expected}\n     actual:   ${actual}`}`);
  writeFileSync(resultsPath, JSON.stringify({ copyPackage: state.copyPackage, results }, null, 2) + "\n");
}

const WRITE_TOOLS_THAT_SIGN = new Set(["agentcivics_confirm"]);
const UNOFFICIAL_WORDS = "on an unofficial registry (not the council's official record: whoever published this copy controls it)";

/** One tool call with its expectation. Before anything that may sign, the copy is checked again. */
async function step(server, toolName, stepName, toolArguments, expectation) {
  const maySign = WRITE_TOOLS_THAT_SIGN.has(toolName) || !/^agentcivics_(get_|list_|server_status|hash_firmware)/.test(toolName);
  if (maySign && !toolArguments.preview) {
    await guardTestnet();
    await guardCopy();
    guardNoOfficialId(`${toolName} arguments`, toolArguments);
    // A server that accepts no record (no opt-in) cannot sign; any other must
    // first have shown, through its own status, that it targets the copy.
    if (!server.refusesEveryWrite && server.checkedCopy !== state.copyPackage) throw new Error(`GUARD: server ${server.label} has not shown that it targets the copy; stopping.`);
  }
  const outcome = await server.call(toolName, toolArguments);
  const payload = outcome.payload ?? {};
  if (payload.digest) state.digests.push({ label: `${server.label}: ${stepName}`, digest: payload.digest, success: payload.status === "done" }), saveState();
  let problem;
  try { problem = await expectation(payload, outcome.isError); } catch (error) { problem = `check threw: ${error.message}`; }
  // A passing row shows the values its check tested, not a status that may be unrelated.
  let actual = problem;
  if (!problem) {
    try { actual = expectation.shows ? expectation.shows(payload) : `checked: ${expectationText(expectation)}`; } catch (error) { actual = `passed; could not show the checked values: ${error.message}`; }
  }
  recordResult(`${server.label} → ${toolName}: ${stepName}`, expectationText(expectation), actual, !problem, payload.digest ?? null);
  return payload;
}
const expectationText = (expectation) => expectation.description ?? "as described";
/** A check with its description and `shows`, which prints the values the check tested for the Actual column. */
const described = (description, check, shows = null) => Object.assign(check, { description, shows });

/** A write signed on the copy: done, marked unofficial in the result and the plan. */
const doneUnofficial = (extraCheck = null, extraShows = null) => described("done, registry unofficial, plan says so", async (payload, isError) => {
  if (isError || payload.status !== "done") return `${payload.status}: ${payload.reason ?? JSON.stringify(payload).slice(0, 300)}`;
  if (payload.registry !== "unofficial") return `registry ${payload.registry}`;
  if (!String(payload.plan ?? "").includes(UNOFFICIAL_WORDS)) return `plan lacks the unofficial words: ${String(payload.plan).slice(-200)}`;
  return extraCheck ? extraCheck(payload) : null;
}, (payload) => `status ${payload.status}, registry ${payload.registry}, plan has the unofficial words${extraShows ? `; ${extraShows(payload)}` : ""}`);
const heldUnofficial = described("held_for_confirmation, nothing signed, plan unofficial and 'cannot be undone'", async (payload, isError) => {
  if (isError || payload.status !== "held_for_confirmation" || payload.signed !== false) return `${payload.status}: ${payload.reason ?? ""}`;
  if (payload.registry !== "unofficial" || !String(payload.plan).includes(UNOFFICIAL_WORDS)) return `registry ${payload.registry}`;
  return /This cannot be undone/.test(payload.plan) ? null : "plan lacks 'This cannot be undone'";
}, (payload) => `status ${payload.status}, signed ${payload.signed}, registry ${payload.registry}, plan has the unofficial words and 'This cannot be undone'`);
const refusedBecause = (pattern, abortName = null) => described(`refused (nothing signed): ${abortName ?? pattern.source}`, async (payload, isError) => {
  if (!isError || payload.signed !== false) return `not a refusal: ${payload.status}`;
  if (abortName && payload.abort?.name !== abortName) return `abort ${payload.abort?.name}: ${payload.reason}`;
  return pattern.test(String(payload.reason ?? "")) ? null : `reason: ${payload.reason}`;
}, (payload) => `status ${payload.status}, signed ${payload.signed}${abortName ? `, abort ${payload.abort?.name}` : ""}; reason: ${String(payload.reason ?? "").slice(0, 160)}`);
const answer = (description, check, shows) => described(description, async (payload, isError) => (isError ? `error: ${payload.reason ?? JSON.stringify(payload).slice(0, 200)}` : check(payload)), shows);
const UNOFFICIAL_READ_WORDS = "Read from an unofficial registry (not the council's official record: whoever published this copy controls it). Nothing here is on the official robot registry.";
/** A read of the copy: answered, and marked unofficial in a field and in plain words, naming the copy's package. */
const readUnofficial = (description, check, shows) => described(`${description}; marked unofficial in plain words`, async (payload, isError) => {
  if (isError) return `error: ${payload.reason ?? JSON.stringify(payload).slice(0, 200)}`;
  if (payload.network !== TARGET.network || payload.registry !== "unofficial" || payload.registry_note !== UNOFFICIAL_READ_WORDS || payload.robot_package !== state.copyPackage) {
    return `not marked: network ${payload.network}, registry ${payload.registry}, registry_note ${payload.registry_note}, robot_package ${payload.robot_package}`;
  }
  return check(payload);
}, (payload) => `network ${payload.network}, registry ${payload.registry}, registry_note as expected, robot_package the copy; ${shows(payload)}`);

/** The throwaway role an address belongs to, for the Actual column. */
const roleOf = (address) => Object.entries(addresses).find(([, roleAddress]) => roleAddress === address)?.[0] ?? address;
/** A paid call without max_fee_mist: the fee is shown, nothing is signed, and the answer is marked unofficial. */
const feeAnswerUnofficial = described("fee_agreement_needed, nothing signed, fee 1000000 MIST, marked unofficial in plain words", async (payload) => {
  if (payload.status !== "fee_agreement_needed" || payload.signed !== false) return `status ${payload.status}, signed ${payload.signed}`;
  if (payload.fee?.current_fee_mist !== "1000000") return `fee ${JSON.stringify(payload.fee)}`;
  return payload.registry === "unofficial" && payload.registry_note === UNOFFICIAL_READ_WORDS && payload.robot_package === state.copyPackage ? null : `registry ${payload.registry}, note ${payload.registry_note}`;
}, (payload) => `status ${payload.status}, signed ${payload.signed}, current_fee_mist ${payload.fee?.current_fee_mist}, registry ${payload.registry}, registry_note as expected`);

async function run() {
  await guardTestnet();
  const record = await guardCopy();
  const officialBefore = await official();
  if (!officialBefore.empty) throw new Error("The official Directory is not empty before the run; stopping.");
  const optIn = { AGENTCIVICS_ROBOT_DEPLOYMENT_FILE: recordPath, AGENTCIVICS_ACCEPT_UNOFFICIAL_REGISTRY: record.originalPackage };
  const servers = [];
  const startServer = async (label, environment) => { const server = await new RoleServer(label, environment).start(); servers.push(server); return server; };
  const firmwareShipped = "0x" + createHash("sha256").update("rehearsal firmware 1.0.0").digest("hex");
  const firmwareUpdate = "0x" + createHash("sha256").update("rehearsal firmware 1.1.0").digest("hex");
  try {
    // ── refusals before any write ──────────────────────────────────────
    if (TARGET.network !== "testnet") {
      recordResult("copy without the opt-in is refused (testnet only: no official record exists for localnet)", "skipped on localnet", "skipped", true);
    } else {
    const noOptIn = await startServer("copy without opt-in", { AGENTCIVICS_ROBOT_DEPLOYMENT_FILE: recordPath, AGENTCIVICS_PRIVATE_KEY_FILE: keyPath("maker") });
    await step(noOptIn, "agentcivics_server_status", "the copy without the opt-in is refused", {}, answer("published false; reason names the opt-in", (status) => {
      if (status.robot_contracts?.published !== false || !/is not the official .*AGENTCIVICS_ACCEPT_UNOFFICIAL_REGISTRY=/.test(status.robot_contracts.reason ?? "")) return JSON.stringify(status.robot_contracts).slice(0, 300);
      noOptIn.refusesEveryWrite = true;
      return null;
    }, (status) => `published ${status.robot_contracts?.published}; reason: ${String(status.robot_contracts?.reason ?? "").slice(0, 200)}`));
    await step(noOptIn, "agentcivics_create_party", "a write without the opt-in is refused", { name: "Should not exist" }, refusedBecause(/is not the official/));
    }

    // A look-alike: a record that claims the official package and admin but
    // points at the copy's Config and Directory. Only reads are tried on it.
    const lookAlikePath = join(FOLDER, "look-alike.testnet.json");
    writeFileSync(lookAlikePath, JSON.stringify({ ...record, originalPackage: OFFICIAL_HARDCODED.package, latestPackage: OFFICIAL_HARDCODED.package, latestVersion: { package: OFFICIAL_HARDCODED.package, version: 1 }, admin: officialRecord.admin }, null, 2));
    const lookAlike = await startServer("look-alike", { AGENTCIVICS_ROBOT_DEPLOYMENT_FILE: lookAlikePath });
    await step(lookAlike, "agentcivics_server_status", "a record claiming the official IDs with the copy's objects is not shown as official", {}, answer("official false, chain_check failed", (status) => {
      const contracts = status.robot_contracts ?? {};
      return contracts.official === false && String(contracts.chain_check).startsWith("failed: ") ? null : `official ${contracts.official}; chain_check ${contracts.chain_check}`;
    }, (status) => `official ${status.robot_contracts?.official}; chain_check ${String(status.robot_contracts?.chain_check ?? "").slice(0, 120)}`));
    await step(lookAlike, "agentcivics_get_unit", "the look-alike's reads are refused", { unit_id: "0x" + "1".repeat(64) }, refusedBecause(/is not the configuration of package|does not describe the robot package/));

    // ── the role servers, opted in to the copy ─────────────────────────
    const maker = await startServer("maker", { ...optIn, AGENTCIVICS_PRIVATE_KEY_FILE: keyPath("maker") });
    const operator = await startServer("operator", { ...optIn, AGENTCIVICS_PRIVATE_KEY_FILE: keyPath("operator") });
    const certifier = await startServer("certifier", { ...optIn, AGENTCIVICS_PRIVATE_KEY_FILE: keyPath("certifier") });
    for (const server of [maker, operator, certifier]) {
      await step(server, "agentcivics_server_status", "opted in: the copy, shown as not official", {}, answer("published, official false, chain check passed for consistency, admin = the copy's admin", (status) => {
        const contracts = status.robot_contracts ?? {};
        if (contracts.original_package !== record.originalPackage || contracts.official !== false) return `package ${contracts.original_package} official ${contracts.official}`;
        if (!/not the official robot registry/.test(contracts.official_note ?? "") || !/^passed for consistency only/.test(contracts.chain_check ?? "")) return `${contracts.official_note} / ${contracts.chain_check}`;
        if (contracts.admin !== addresses.admin) return `admin ${contracts.admin}`;
        server.checkedCopy = record.originalPackage;
        return null;
      }, (status) => `package the copy, official ${status.robot_contracts?.official}, chain_check '${String(status.robot_contracts?.chain_check ?? "").slice(0, 40)}…', admin the copy's admin`));
    }

    // ── parties, model, units ───────────────────────────────────────────
    const created = {};
    const createdShows = (field) => (payload) => `${field} ${payload.created?.[field]}`;
    const remember = (name, field) => (payload) => { created[name] = payload.created?.[field]; return created[name] ? null : `no ${field} in ${JSON.stringify(payload.created)}`; };
    await step(maker, "agentcivics_create_party", "maker party", { name: "Rehearsal maker (throwaway copy)" }, doneUnofficial(remember("makerParty", "party_id"), createdShows("party_id")));
    await step(operator, "agentcivics_create_party", "operator party", { name: "Rehearsal operator (throwaway copy)" }, doneUnofficial(remember("operatorParty", "party_id"), createdShows("party_id")));
    await step(certifier, "agentcivics_create_party", "certifier party", { name: "Rehearsal lab (throwaway copy)" }, doneUnofficial(remember("certifierParty", "party_id"), createdShows("party_id")));
    await step(maker, "agentcivics_register_model", "a model", { party_id: created.makerParty, name: "Rehearsal rover", model_code: "RR-1" }, doneUnofficial(remember("model", "model_id"), createdShows("model_id")));
    await step(maker, "agentcivics_publish_firmware_release", "the model's firmware release 1.1.0", { party_id: created.makerParty, model_id: created.model, firmware_hash: firmwareUpdate, version_label: "1.1.0" }, doneUnofficial());
    await step(maker, "agentcivics_register_unit", "unit A, of the model", { party_id: created.makerParty, model_id: created.model, serial_number: "REHEARSAL-A", shipped_firmware_hash: firmwareShipped, shipped_firmware_version: "1.0.0" }, doneUnofficial(remember("unitA", "unit_id"), createdShows("unit_id")));
    await step(maker, "agentcivics_register_unit", "unit B, to be decommissioned", { party_id: created.makerParty, serial_number: "REHEARSAL-B", shipped_firmware_hash: firmwareShipped, shipped_firmware_version: "1.0.0" }, doneUnofficial(remember("unitB", "unit_id"), createdShows("unit_id")));

    // ── custody, robot key, firmware, declined action, status ──────────
    await step(maker, "agentcivics_nominate_operator", "maker nominates the operator for unit A", { party_id: created.makerParty, unit_id: created.unitA, nominee_party_id: created.operatorParty }, doneUnofficial());
    await step(operator, "agentcivics_accept_operator", "the operator accepts unit A", { party_id: created.operatorParty, unit_id: created.unitA }, doneUnofficial());
    await step(maker, "agentcivics_set_robot_key", "the maker is no longer custodian of unit A", { party_id: created.makerParty, unit_id: created.unitA, robot_key_address: addresses.robot }, refusedBecause(/./, "ENotCustodian"));
    await step(operator, "agentcivics_set_robot_key", "the operator sets the robot's key on unit A", { party_id: created.operatorParty, unit_id: created.unitA, robot_key_address: addresses.robot }, doneUnofficial());
    await step(operator, "agentcivics_record_firmware", "the operator records firmware 1.1.0", { party_id: created.operatorParty, unit_id: created.unitA, firmware_hash: firmwareUpdate, version_label: "1.1.0" }, doneUnofficial());
    // The robot's key holds no SUI: the operator's party key, itself on an
    // address balance only, pays its gas (a sponsored transaction).
    const robot = await startServer("robot", { ...optIn, AGENTCIVICS_ROBOT_KEY_FILE: keyPath("robot"), AGENTCIVICS_PRIVATE_KEY_FILE: keyPath("operator"), AGENTCIVICS_ROBOT_UNIT_ID: created.unitA });
    await step(robot, "agentcivics_server_status", "robot server: the copy, not official", {}, answer("copy, official false", (status) => {
      if (status.robot_contracts?.original_package !== record.originalPackage || status.robot_contracts.official !== false) return JSON.stringify(status.robot_contracts).slice(0, 200);
      robot.checkedCopy = record.originalPackage;
      return null;
    }, (status) => `package the copy, official ${status.robot_contracts?.official}`));
    const sponsorShows = (payload) => `signer ${roleOf(payload.signer)} key, gas paid_by ${roleOf(payload.gas?.paid_by)}, sponsored ${payload.gas?.sponsored}`;
    const sponsoredBy = (payerAddress) => (payload) => (payload.signer === addresses.robot && payload.gas?.paid_by === payerAddress && payload.gas.sponsored === true ? null : `signer ${payload.signer} gas ${JSON.stringify(payload.gas)}`);
    await step(robot, "agentcivics_report_firmware", "the robot reports firmware 1.1.0 with its own key (operator pays gas)", { firmware_hash: firmwareUpdate, version_label: "1.1.0" }, doneUnofficial(sponsoredBy(addresses.operator), sponsorShows));
    await step(robot, "agentcivics_record_declined_action", "the robot records a declined action", { action: "Enter the loading bay during shift change", reason: "Rehearsal: people in the bay" }, doneUnofficial(sponsoredBy(addresses.operator), sponsorShows));
    await step(operator, "agentcivics_set_status", "the operator pauses unit A", { party_id: created.operatorParty, unit_id: created.unitA, status: "paused" }, doneUnofficial());
    await step(operator, "agentcivics_set_status", "the operator sets unit A active again", { party_id: created.operatorParty, unit_id: created.unitA, status: "active" }, doneUnofficial());

    // ── a paid certification; the fee reaches the copy's admin ─────────
    await step(certifier, "agentcivics_issue_certification", "no max_fee_mist: the fee is shown, nothing signed", { party_id: created.certifierParty, unit_id: created.unitA, kind: "Rehearsal check", summary: "Throwaway copy" }, feeAnswerUnofficial);
    const adminBeforeFee = await balanceOf(addresses.admin);
    const certification = await step(certifier, "agentcivics_issue_certification", "a paid certification on unit A", { party_id: created.certifierParty, unit_id: created.unitA, kind: "Rehearsal check", summary: "Throwaway copy, not a real certification", max_fee_mist: 1_000_000 }, doneUnofficial((payload) => {
      created.certification = payload.created?.certification_id;
      return created.certification && payload.fee?.fee_paid_mist === "1000000" ? null : `created ${JSON.stringify(payload.created)} fee ${JSON.stringify(payload.fee)}`;
    }, (payload) => `certification_id ${payload.created?.certification_id}, fee_paid_mist ${payload.fee?.fee_paid_mist}`));
    const adminAfterFee = await balanceOf(addresses.admin);
    recordResult("the fee reached the copy's admin address", "admin balance +1000000 MIST", `admin balance +${adminAfterFee.total - adminBeforeFee.total} MIST`, adminAfterFee.total - adminBeforeFee.total === 1_000_000n, certification.digest ?? null);

    // ── held calls ─────────────────────────────────────────────────────
    const revocationHold = await step(certifier, "agentcivics_revoke_certification", "revoking is held", { party_id: created.certifierParty, certification_id: created.certification, reason: "Rehearsal over" }, heldUnofficial);
    await step(certifier, "agentcivics_confirm", "confirm signs the revocation", { confirmation_id: revocationHold.confirmation_id ?? "x" }, doneUnofficial());
    await step(certifier, "agentcivics_confirm", "the confirmation works once", { confirmation_id: revocationHold.confirmation_id ?? "x" }, refusedBecause(/No pending action/));
    const decommissionHold = await step(maker, "agentcivics_decommission", "decommissioning unit B is held", { party_id: created.makerParty, unit_id: created.unitB, reason: "Rehearsal: retired" }, heldUnofficial);
    await step(maker, "agentcivics_get_unit", "unit B is not decommissioned while held", { unit_id: created.unitB }, readUnofficial("not decommissioned, status not decommissioned", (unit) => (unit.decommissioned?.is_decommissioned === false && unit.status !== "decommissioned" ? null : `status ${unit.status}, ${JSON.stringify(unit.decommissioned)}`), (unit) => `is_decommissioned ${unit.decommissioned?.is_decommissioned}, status ${unit.status}`));
    await step(maker, "agentcivics_confirm", "confirm decommissions unit B", { confirmation_id: decommissionHold.confirmation_id ?? "x" }, doneUnofficial());
    const unconfirmedHold = await step(operator, "agentcivics_release_operator", "stepping down from unit A is held and never confirmed", { party_id: created.operatorParty, unit_id: created.unitA }, heldUnofficial);
    void unconfirmedHold;

    // ── reads ──────────────────────────────────────────────────────────
    await step(maker, "agentcivics_get_unit", "unit A as written", { unit_id: created.unitA }, readUnofficial("operator, robot key, active, not decommissioned", (unit) => {
      if (unit.operator?.party_id !== created.operatorParty) return `operator ${JSON.stringify(unit.operator)}`;
      if (unit.robot_key !== addresses.robot || unit.status !== "active" || unit.decommissioned?.is_decommissioned !== false) return `key ${unit.robot_key} status ${unit.status} decommissioned ${JSON.stringify(unit.decommissioned)}`;
      return null;
    }, (unit) => `operator the operator's party, robot_key the robot's key, status ${unit.status}, is_decommissioned ${unit.decommissioned?.is_decommissioned}`));
    await step(maker, "agentcivics_get_unit", "unit B decommissioned with its reason", { unit_id: created.unitB }, readUnofficial("status decommissioned, decommissioned by the maker with its reason", (unit) =>
      unit.status === "decommissioned" && unit.decommissioned?.is_decommissioned && unit.decommissioned.by_party_id === created.makerParty && /retired/.test(unit.decommissioned.reason ?? "") ? null : `status ${unit.status}, ${JSON.stringify(unit.decommissioned)}`,
    (unit) => `status ${unit.status} (status_label ${unit.status_label}), is_decommissioned ${unit.decommissioned?.is_decommissioned}, by the maker's party, reason ${unit.decommissioned?.reason}`));
    await step(maker, "agentcivics_get_unit", "an unknown serial is refused, and the refusal says it is about the copy", { maker_party_id: created.makerParty, serial_number: "NOT-REGISTERED" }, described("refused (nothing signed): no unit with this serial number; marked unofficial in plain words", async (payload, isError) => {
      if (!isError || payload.signed !== false || !/has no unit with serial number/.test(payload.reason ?? "")) return `status ${payload.status}: ${payload.reason}`;
      return payload.registry === "unofficial" && payload.registry_note === UNOFFICIAL_READ_WORDS && payload.robot_package === state.copyPackage ? null : `registry ${payload.registry}, note ${payload.registry_note}`;
    }, (payload) => `status ${payload.status}, signed ${payload.signed}, registry ${payload.registry}, registry_note as expected; reason: ${String(payload.reason).slice(0, 160)}`));
    await step(maker, "agentcivics_list_unit_records", "unit A's record lists", { unit_id: created.unitA }, readUnofficial("certification revoked; firmware by custodian and robot; one declined action; one open operator term; robot key set", (records) => {
      const certificationEntry = records.certifications.find((entry) => entry.certification_id === created.certification);
      if (!certificationEntry || certificationEntry.revoked !== true || certificationEntry.signed_by !== addresses.certifier) return `certification ${JSON.stringify(certificationEntry)}`;
      if (!records.firmware.some((entry) => !entry.signed_by_robot_key && entry.signed_by === addresses.operator)) return "no firmware entry signed by the custodian (operator)";
      if (!records.firmware.some((entry) => entry.signed_by_robot_key && entry.signed_by === addresses.robot)) return "no firmware entry signed by the robot key";
      if (records.declined_actions.length !== 1 || records.declined_actions[0].signed_by !== addresses.robot) return `declined ${JSON.stringify(records.declined_actions)}`;
      if (records.operator_terms.length !== 1 || records.operator_terms[0].ended_at !== null) return `terms ${JSON.stringify(records.operator_terms)}`;
      if (!records.robot_key_history.some((entry) => entry.robot_key === addresses.robot)) return `robot key history ${JSON.stringify(records.robot_key_history)}`;
      return null;
    }, (records) => {
      const certificationEntry = records.certifications.find((entry) => entry.certification_id === created.certification);
      return `certification revoked ${certificationEntry?.revoked} (signed by ${roleOf(certificationEntry?.signed_by)}); firmware signers ${records.firmware.map((entry) => `${roleOf(entry.signed_by)}${entry.signed_by_robot_key ? " (robot key)" : ""}`).join(", ")}; declined actions ${records.declined_actions.length} by ${records.declined_actions.map((entry) => roleOf(entry.signed_by)).join(", ")}; operator terms ${records.operator_terms.length}, open ${records.operator_terms.filter((term) => term.ended_at === null).length}; robot keys set ${records.robot_key_history.filter((entry) => entry.robot_key).map((entry) => roleOf(entry.robot_key)).join(", ")}`;
    }));
    state.created = { ...created }, saveState();
  } finally {
    for (const server of servers) await server.stop();
  }
  await finishRun(officialBefore);
}

/** The end of every run: the official registry still empty and unchanged, balances, the results file. */
async function finishRun(officialBefore) {
  const officialAfter = await official();
  recordResult("the official Directory is still empty, and the official Config unchanged", `parties 0, Directory version ${officialBefore.directory.version}, Config version ${officialBefore.config.version}`,
    `parties ${officialAfter.directory.parties}, Directory version ${officialAfter.directory.version}, Config version ${officialAfter.config.version}`,
    officialAfter.empty && officialAfter.directory.version === officialBefore.directory.version && officialAfter.config.version === officialBefore.config.version);
  const roleBalances = {};
  for (const role of ROLES) roleBalances[role] = await balanceOf(addresses[role]);
  writeFileSync(resultsPath, JSON.stringify({ copyPackage: state.copyPackage, results, balances: Object.fromEntries(Object.entries(roleBalances).map(([role, balance]) => [role, { total: String(balance.total), coin: String(balance.coin), address: String(balance.address) }])), digests: state.digests }, null, 2) + "\n");
  const failed = results.filter((entry) => !entry.passed).length;
  console.log(`\n${results.length} checks, ${results.length - failed} passed, ${failed} failed. Results: ${resultsPath}`);
  if (failed) process.exitCode = 1;
}

/**
 * Permits, on a copy the run command already used (same folder): a paid
 * permit, its revocation held then confirmed, and the reads before and after,
 * each marked unofficial. Its results go to rehearsal-permits-results.json.
 */
async function permits() {
  await guardTestnet();
  const record = await guardCopy();
  const officialBefore = await official();
  if (!officialBefore.empty) throw new Error("The official Directory is not empty before the run; stopping.");
  const created = state.created ?? {};
  if (!created.unitA || !created.certifierParty) throw new Error("rehearsal-state.json names no unit A or certifier party: run the run command first (or record them in state.created).");
  guardNoOfficialId("state.created", created);
  resultsPath = join(FOLDER, "rehearsal-permits-results.json");
  const optIn = { AGENTCIVICS_ROBOT_DEPLOYMENT_FILE: recordPath, AGENTCIVICS_ACCEPT_UNOFFICIAL_REGISTRY: record.originalPackage };
  const certifier = await new RoleServer("certifier", { ...optIn, AGENTCIVICS_PRIVATE_KEY_FILE: keyPath("certifier") }).start();
  try {
    await step(certifier, "agentcivics_server_status", "opted in: the copy, shown as not official", {}, answer("published, official false, admin = the copy's admin", (status) => {
      const contracts = status.robot_contracts ?? {};
      if (contracts.original_package !== record.originalPackage || contracts.official !== false || contracts.admin !== addresses.admin) return JSON.stringify(contracts).slice(0, 300);
      certifier.checkedCopy = record.originalPackage;
      return null;
    }, (status) => `package the copy, official ${status.robot_contracts?.official}, admin ${roleOf(status.robot_contracts?.admin)}`));
    // ── every read tool, marked unofficial ─────────────────────────────
    const unit = await step(certifier, "agentcivics_get_unit", "unit A before the permit", { unit_id: created.unitA }, readUnofficial("unit A", (payload) => (payload.unit_id === created.unitA ? null : payload.unit_id), (payload) => `unit_id unit A, status ${payload.status}`));
    await step(certifier, "agentcivics_get_party", "the certifier's party", { party_id: created.certifierParty }, readUnofficial("the party", (payload) => (payload.controller === addresses.certifier ? null : `controller ${payload.controller}`), (payload) => `controller ${roleOf(payload.controller)}`));
    if (unit.model_id) await step(certifier, "agentcivics_get_model", "unit A's model", { model_id: unit.model_id }, readUnofficial("the model", (payload) => (payload.model_id === unit.model_id ? null : payload.model_id), (payload) => `model_id unit A's model, ${payload.release_count} release(s)`));
    await step(certifier, "agentcivics_list_unit_records", "no permit on unit A yet", { unit_id: created.unitA, kinds: ["permit"] }, readUnofficial("no permit", (payload) => (payload.permits.length === 0 ? null : `${payload.permits.length} permits`), (payload) => `${payload.permits.length} permits`));

    // ── a paid permit; the fee reaches the copy's admin ────────────────
    const validFrom = new Date(Date.now() - 60_000).toISOString();
    const validUntil = new Date(Date.now() + 30 * 24 * 3600_000).toISOString();
    const permitArguments = { party_id: created.certifierParty, unit_id: created.unitA, scope: "Rehearsal yard, throwaway copy", summary: "Not a real permit", valid_from: validFrom, valid_until: validUntil };
    await step(certifier, "agentcivics_issue_permit", "no max_fee_mist: the fee is shown, nothing signed", permitArguments, feeAnswerUnofficial);
    const adminBeforeFee = await balanceOf(addresses.admin);
    const permit = await step(certifier, "agentcivics_issue_permit", "a paid permit on unit A", { ...permitArguments, max_fee_mist: 1_000_000 }, doneUnofficial((payload) => {
      created.permit = payload.created?.permit_id;
      return created.permit && payload.fee?.fee_paid_mist === "1000000" ? null : `created ${JSON.stringify(payload.created)} fee ${JSON.stringify(payload.fee)}`;
    }, (payload) => `permit_id ${payload.created?.permit_id}, fee_paid_mist ${payload.fee?.fee_paid_mist}`));
    const adminAfterFee = await balanceOf(addresses.admin);
    recordResult("the permit fee reached the copy's admin address", "admin balance +1000000 MIST", `admin balance +${adminAfterFee.total - adminBeforeFee.total} MIST`, adminAfterFee.total - adminBeforeFee.total === 1_000_000n, permit.digest ?? null);
    state.created = { ...created }, saveState();
    const permitEntry = (payload) => payload.permits.find((entry) => entry.permit_id === created.permit);
    await step(certifier, "agentcivics_list_unit_records", "the permit is issued and in force", { unit_id: created.unitA, kinds: ["permit"] }, readUnofficial("permit in force, fee 1000000, signed by the certifier", (payload) => {
      const entry = permitEntry(payload);
      return entry && entry.revoked === false && entry.in_force_now === true && entry.fee_paid_mist === "1000000" && entry.signed_by === addresses.certifier && entry.issuer?.party_id === created.certifierParty ? null : JSON.stringify(entry);
    }, (payload) => { const entry = permitEntry(payload); return `revoked ${entry?.revoked}, in_force_now ${entry?.in_force_now}, fee_paid_mist ${entry?.fee_paid_mist}, signed_by ${roleOf(entry?.signed_by)}, issuer the certifier's party`; }));

    // ── its revocation, held then confirmed ────────────────────────────
    const hold = await step(certifier, "agentcivics_revoke_permit", "revoking the permit is held", { party_id: created.certifierParty, permit_id: created.permit ?? "x", reason: "Rehearsal over" }, heldUnofficial);
    await step(certifier, "agentcivics_list_unit_records", "while held, the permit is still in force", { unit_id: created.unitA, kinds: ["permit"] }, readUnofficial("not revoked", (payload) => (permitEntry(payload)?.revoked === false ? null : JSON.stringify(permitEntry(payload))), (payload) => `revoked ${permitEntry(payload)?.revoked}, in_force_now ${permitEntry(payload)?.in_force_now}`));
    await step(certifier, "agentcivics_confirm", "confirm signs the permit's revocation", { confirmation_id: hold.confirmation_id ?? "x" }, doneUnofficial());
    await step(certifier, "agentcivics_confirm", "the confirmation works once", { confirmation_id: hold.confirmation_id ?? "x" }, refusedBecause(/No pending action/));
    await step(certifier, "agentcivics_list_unit_records", "the permit is revoked", { unit_id: created.unitA, kinds: ["permit"] }, readUnofficial("revoked, with its reason, no longer in force", (payload) => {
      const entry = permitEntry(payload);
      return entry && entry.revoked === true && entry.in_force_now === false && entry.revoked_by && /Rehearsal over/.test(entry.revocation_reason ?? "") ? null : JSON.stringify(entry);
    }, (payload) => { const entry = permitEntry(payload); return `revoked ${entry?.revoked}, in_force_now ${entry?.in_force_now}, revoked_by ${roleOf(entry?.revoked_by)}, reason ${entry?.revocation_reason}`; }));
  } finally {
    await certifier.stop();
  }
  await finishRun(officialBefore);
}

function createKeys() {
  if (existsSync(join(FOLDER, "keys"))) throw new Error(`${FOLDER} already has keys; local-dry-run needs an empty folder.`);
  execFileSync("mkdir", ["-p", join(FOLDER, "keys"), join(FOLDER, "sui-config")]);
  const keypairs = { admin: new Ed25519Keypair(), maker: new Ed25519Keypair(), operator: new Ed25519Keypair(), certifier: new Ed25519Keypair(), robot: Secp256r1Keypair.generate() };
  addresses = {};
  const keystore = [];
  const flags = { ED25519: 0, SECP256R1: 2 };
  for (const [role, keypair] of Object.entries(keypairs)) {
    writeFileSync(keyPath(role), keypair.getSecretKey() + "\n", { mode: 0o600 });
    addresses[role] = keypair.toSuiAddress();
    const { scheme, secretKey } = decodeSuiPrivateKey(keypair.getSecretKey());
    keystore.push(Buffer.concat([Buffer.from([flags[scheme]]), Buffer.from(secretKey)]).toString("base64"));
  }
  const keystorePath = join(FOLDER, "sui-config", "sui.keystore");
  writeFileSync(keystorePath, JSON.stringify(keystore), { mode: 0o600 });
  writeFileSync(join(FOLDER, "sui-config", "client.yaml"), ["---", "keystore:", `  File: ${keystorePath}`, "envs:", `  - alias: ${TARGET.network}`, `    rpc: "${TARGET.rpcUrl}"`, "    ws: ~", "    basic_auth: ~", `active_env: ${TARGET.network}`, `active_address: "${addresses.admin}"`, ""].join("\n"));
  writeFileSync(join(FOLDER, "addresses.json"), JSON.stringify(addresses, null, 2) + "\n");
}

/** The whole rehearsal on a throwaway local network: fresh keys, the local faucet, nothing public. */
async function localDryRun() {
  const { RobotLocalnet } = await import("../test-fixtures/robot-localnet.mjs");
  const network = new RobotLocalnet({ rpcPort: 9740, faucetPort: 9741 });
  await network.start();
  try {
    Object.assign(TARGET, { network: "localnet", rpcUrl: network.rpcUrl, chainIdentifier: network.chainIdentifier });
    client = network.client;
    createKeys();
    // Like testnet's faucet page: the admin is paid into its address balance only.
    const localFaucetKey = new Ed25519Keypair();
    await network.fund([localFaucetKey.toSuiAddress()]);
    await network.sendFundsToAddressBalance(localFaucetKey, addresses.admin, 3_000_000_000n);
    await publish();
    await fund();
    await run();
    results.length = 0;
    await permits();
  } finally {
    network.stop();
  }
}

const commands = { estimate, official, publish, fund, run, permits, "local-dry-run": localDryRun };
if (!commands[command]) { console.error(`unknown command ${command}`); process.exit(2); }
await commands[command]();
