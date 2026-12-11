#!/usr/bin/env node
/**
 * Role check for the robot package (move-robot/).
 *
 * Move unit tests hand any object to any sender, so they cannot show who can
 * really reach a call. This script can: it publishes the package on a
 * throwaway local network and runs every row of the "who may sign what"
 * table in the approved design (section 3) as real transactions, each signed
 * by the real key of that role.
 *
 *   - Starts its own local network (`sui start --force-regenesis`) on its own
 *     ports, with a throwaway config directory under the system temp dir. It
 *     never reads or writes ~/.sui and refuses to start if anything already
 *     answers on its ports. It stops the network at the end, also on failure.
 *   - Creates separate keys: three council members forming a 2-of-3 multisig,
 *     a maker (and the maker's replacement key), operator A, operator B (whose
 *     party is controlled by a 2-of-2 multisig), a certifier and its
 *     replacement key, an outsider, a successor council (2-of-3), and a
 *     secp256r1 robot key that is never funded: the operator pays its gas.
 *   - Publishes the package from the council multisig, so the council is the
 *     admin from the first transaction, and deposits the UpgradeCap into
 *     Config in the next one (a transaction cannot call a package it is
 *     publishing). Until then the registry refuses every write.
 *   - Runs every allowed action (must succeed) and every refused one (must
 *     abort with the expected code in the expected module, or be rejected
 *     before execution when a signature or an object is missing), including
 *     hand-overs in unusual orders, mismatched objects and the fee cap.
 *   - Upgrades the package twice through Config: 1 of 3 council signatures,
 *     a single council member and an outsider are refused, 2 of 3 succeed;
 *     after an admin hand-over the former council is refused and the
 *     successor upgrades. `migrate` locks the old version out; objects
 *     created before an upgrade keep working through the new version.
 *   - Prints a table of results and measured gas, and exits non-zero on any
 *     mismatch.
 *
 * Nothing here touches testnet, mainnet or devnet: the only RPC endpoint is
 * the local network this script starts, and it checks the chain identifier
 * is not a public one before sending anything.
 *
 * Usage
 *   node scripts/test-roles-localnet.mjs
 *   node scripts/test-roles-localnet.mjs --rpc-port 9510 --faucet-port 9511
 *   node scripts/test-roles-localnet.mjs --results out.json --markdown out.md
 *   node scripts/test-roles-localnet.mjs --keep-network   # leave it running to inspect
 *
 * Requirements: the `sui` CLI on PATH (same version CI installs), Node 20+,
 * and the repository's root dependencies (`npm ci` at the root).
 */
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Secp256r1Keypair } from '@mysten/sui/keypairs/secp256r1';
import { MultiSigPublicKey } from '@mysten/sui/multisig';
import { Transaction } from '@mysten/sui/transactions';
import { requestSuiFromFaucetV2 } from '@mysten/sui/faucet';
import { fromBase58, toHex } from '@mysten/sui/utils';
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { createConnection } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_DIRECTORY = join(REPOSITORY_ROOT, 'move-robot');

// ── options ──────────────────────────────────────────────────────────────
const commandLineArguments = process.argv.slice(2);
function optionValue(name, fallback) {
  const index = commandLineArguments.findIndex((argument) => argument === name || argument.startsWith(`${name}=`));
  if (index < 0) return fallback;
  const argument = commandLineArguments[index];
  return argument.includes('=') ? argument.split('=').slice(1).join('=') : commandLineArguments[index + 1];
}
const hasFlag = (name) => commandLineArguments.includes(name);

const RPC_PORT = Number(optionValue('--rpc-port', process.env.ROLE_CHECK_RPC_PORT ?? 9510));
const FAUCET_PORT = Number(optionValue('--faucet-port', process.env.ROLE_CHECK_FAUCET_PORT ?? 9511));
const RESULTS_PATH = optionValue('--results', null);
const MARKDOWN_PATH = optionValue('--markdown', null);
const KEEP_NETWORK = hasFlag('--keep-network');
const RPC_URL = `http://127.0.0.1:${RPC_PORT}`;
const FAUCET_URL = `http://127.0.0.1:${FAUCET_PORT}`;
const NETWORK_START_TIMEOUT_MS = 300_000;

// Short chain identifiers (first 4 bytes of the genesis checkpoint digest).
// Devnet's changes every week, but it is never reachable on 127.0.0.1.
const PUBLIC_CHAINS = { '35834a8a': 'mainnet', '4c78adac': 'testnet' };

const STATUS_ACTIVE = 0;
const STATUS_PAUSED = 1;

// ── local network ────────────────────────────────────────────────────────
let networkProcess = null;
let workDirectory = null;

function portAnswers(port) {
  return new Promise((resolvePort) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolvePort(true); });
    socket.once('error', () => resolvePort(false));
  });
}

const sleep = (milliseconds) => new Promise((resolveSleep) => setTimeout(resolveSleep, milliseconds));

async function startNetwork() {
  for (const port of [RPC_PORT, FAUCET_PORT]) {
    if (await portAnswers(port)) {
      throw new Error(`Something already answers on 127.0.0.1:${port}. This script only uses a network it starts itself; pick other ports with --rpc-port / --faucet-port.`);
    }
  }
  workDirectory = mkdtempSync(join(tmpdir(), 'agentcivics-role-check-'));
  const configDirectory = join(workDirectory, 'sui-config');
  mkdirSync(configDirectory);
  const logPath = join(workDirectory, 'network.log');
  const logFile = openSync(logPath, 'a');
  networkProcess = spawn(
    'sui',
    [
      'start',
      '--force-regenesis',
      `--with-faucet=127.0.0.1:${FAUCET_PORT}`,
      '--fullnode-rpc-port', String(RPC_PORT),
      // One epoch for the whole run, so no reconfiguration lands mid-test.
      '--epoch-duration-ms', '3600000',
    ],
    {
      // A throwaway config directory: `sui` never touches ~/.sui.
      env: { ...process.env, SUI_CONFIG_DIR: configDirectory, RUST_LOG: 'off' },
      stdio: ['ignore', logFile, logFile],
      detached: true,
    },
  );
  networkProcess.once('exit', (code) => {
    if (networkProcess) console.error(`local network exited early (code ${code}); log: ${logPath}`);
  });
  console.log(`Starting a local network on ${RPC_URL} (faucet ${FAUCET_URL}); config in ${configDirectory}`);
  const startedAt = Date.now();
  const probeClient = new SuiGrpcClient({ network: 'localnet', baseUrl: RPC_URL });
  while (Date.now() - startedAt < NETWORK_START_TIMEOUT_MS) {
    try {
      const { chainIdentifier } = await probeClient.core.getChainIdentifier();
      const faucetReady = await portAnswers(FAUCET_PORT);
      if (chainIdentifier && faucetReady) {
        console.log(`Local network ready after ${Math.round((Date.now() - startedAt) / 1000)} s`);
        return chainIdentifier;
      }
    } catch {
      // not up yet
    }
    if (networkProcess.exitCode !== null) throw new Error(`sui start exited with code ${networkProcess.exitCode}; see ${logPath}`);
    await sleep(1000);
  }
  throw new Error(`The local network did not answer within ${NETWORK_START_TIMEOUT_MS / 1000} s; see ${logPath}`);
}

function stopNetwork() {
  if (networkProcess && networkProcess.exitCode === null) {
    const runningProcess = networkProcess;
    networkProcess = null;
    try { process.kill(-runningProcess.pid, 'SIGTERM'); } catch { /* already gone */ }
  }
  if (workDirectory && !KEEP_NETWORK) {
    rmSync(workDirectory, { recursive: true, force: true });
    workDirectory = null;
  }
}

/**
 * `sui move build --dump-bytecode-as-base64` needs a client config. Give it a
 * throwaway one that knows only this local network and holds no key, so the
 * CLI never reads or writes ~/.sui and talks to no other network.
 * `--build-env testnet` only selects the framework revision pinned in
 * Move.lock (the system packages sit at 0x1/0x2 on every chain); the local
 * network's chain identifier changes on every run, so it cannot be named in
 * Move.toml.
 */
function buildPackage(packageDirectory) {
  const buildConfigDirectory = join(workDirectory, 'build-config');
  mkdirSync(buildConfigDirectory, { recursive: true });
  const keystorePath = join(buildConfigDirectory, 'sui.keystore');
  writeFileSync(keystorePath, '[]');
  writeFileSync(join(buildConfigDirectory, 'client.yaml'), [
    '---',
    'keystore:',
    `  File: ${keystorePath}`,
    'envs:',
    '  - alias: localnet',
    `    rpc: "${RPC_URL}"`,
    '    ws: ~',
    '    basic_auth: ~',
    'active_env: localnet',
    'active_address: ~',
    '',
  ].join('\n'));
  const output = execFileSync('sui', ['move', 'build', '--build-env', 'testnet', '--dump-bytecode-as-base64', '--path', packageDirectory], {
    encoding: 'utf8',
    env: { ...process.env, SUI_CONFIG_DIR: buildConfigDirectory },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(output.slice(output.indexOf('{')));
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { stopNetwork(); process.exit(130); });
}

// ── keys ─────────────────────────────────────────────────────────────────
function singleKeySigner(label, keypair) {
  return {
    label,
    address: keypair.toSuiAddress(),
    sign: async (transactionBytes) => (await keypair.signTransaction(transactionBytes)).signature,
  };
}

/** A multisig address, signed by `signingMembers` (which may be fewer than the threshold). */
function multisigSigner(label, multisigPublicKey, signingMembers) {
  return {
    label,
    address: multisigPublicKey.toSuiAddress(),
    sign: async (transactionBytes) => {
      const partialSignatures = [];
      for (const member of signingMembers) partialSignatures.push((await member.signTransaction(transactionBytes)).signature);
      return multisigPublicKey.combinePartialSignatures(partialSignatures);
    },
  };
}

function multisigOf(members, threshold) {
  return MultiSigPublicKey.fromPublicKeys({
    threshold,
    publicKeys: members.map((member) => ({ publicKey: member.getPublicKey(), weight: 1 })),
  });
}

const councilMembers = [new Ed25519Keypair(), new Ed25519Keypair(), new Ed25519Keypair()];
const councilPublicKey = multisigOf(councilMembers, 2);
const successorMembers = [new Ed25519Keypair(), new Ed25519Keypair(), new Ed25519Keypair()];
const successorPublicKey = multisigOf(successorMembers, 2);
const operatorBMembers = [new Ed25519Keypair(), new Ed25519Keypair()];
const operatorBPublicKey = multisigOf(operatorBMembers, 2);
const robotKeypair = new Secp256r1Keypair();

const signers = {
  council: multisigSigner('council (2 of 3)', councilPublicKey, councilMembers.slice(0, 2)),
  councilOneOfThree: multisigSigner('council (1 of 3)', councilPublicKey, councilMembers.slice(0, 1)),
  councilMember: singleKeySigner('one council member alone', councilMembers[2]),
  successorCouncil: multisigSigner('successor council (2 of 3)', successorPublicKey, successorMembers.slice(1, 3)),
  maker: singleKeySigner('maker', new Ed25519Keypair()),
  makerNewKey: singleKeySigner('maker (new key)', new Ed25519Keypair()),
  operatorA: singleKeySigner('operator A', new Ed25519Keypair()),
  operatorB: multisigSigner('operator B (2 of 2)', operatorBPublicKey, operatorBMembers),
  operatorBOneMember: multisigSigner('operator B (1 of 2)', operatorBPublicKey, operatorBMembers.slice(0, 1)),
  certifier: singleKeySigner('certifier', new Ed25519Keypair()),
  certifierNewKey: singleKeySigner('certifier (new key)', new Ed25519Keypair()),
  outsider: singleKeySigner('outsider', new Ed25519Keypair()),
  robot: singleKeySigner("robot's own key (secp256r1)", robotKeypair),
};

// ── client and transactions ──────────────────────────────────────────────
const client = new SuiGrpcClient({ network: 'localnet', baseUrl: RPC_URL });
let referenceGasPrice = 1000n;

async function gasPaymentFor(ownerAddress) {
  const { objects: coins } = await client.core.listCoins({ owner: ownerAddress });
  if (coins.length === 0) throw new Error(`No gas coin for ${ownerAddress}`);
  const largestCoin = coins.reduce((largest, coin) => (BigInt(coin.balance) > BigInt(largest.balance) ? coin : largest));
  return [{ objectId: largestCoin.objectId, version: largestCoin.version, digest: largestCoin.digest }];
}

function gasCost(effects) {
  if (!effects?.gasUsed) return null;
  const { computationCost, storageCost, storageRebate } = effects.gasUsed;
  return Number(BigInt(computationCost) + BigInt(storageCost) - BigInt(storageRebate));
}

/**
 * Builds, signs and executes one transaction for real. The transaction is
 * built in two steps (kind first, then gas) so the SDK does not simulate it:
 * a refused call must reach the chain and abort there, signed by its key.
 *
 * Returns { outcome: 'ok' | 'abort:<module>::<code>' | 'rejected', ... }.
 */
async function execute({ signer, sponsor = null, build, gasBudget = 1_000_000_000, beforeExecute = null }) {
  const kindTransaction = new Transaction();
  build(kindTransaction);
  let kindBytes;
  try {
    kindBytes = await kindTransaction.build({ client, onlyTransactionKind: true });
  } catch (error) {
    // An object wrapped inside another (the UpgradeCap inside Config) is not
    // served by the node at all, so no transaction can name it. Any other
    // build error is a bug in this script and stays an error.
    if (/Object 0x[0-9a-f]+ not found/.test(error.message ?? '')) {
      return { outcome: 'rejected', detail: `cannot be built: ${error.message}` };
    }
    throw error;
  }
  const transaction = Transaction.fromKind(kindBytes);
  transaction.setSender(signer.address);
  transaction.setGasPrice(referenceGasPrice);
  transaction.setGasBudget(gasBudget);
  const gasOwner = sponsor ?? signer;
  if (sponsor) transaction.setGasOwner(sponsor.address);
  transaction.setGasPayment(await gasPaymentFor(gasOwner.address));
  const transactionBytes = await transaction.build({ client });
  const signatures = [await signer.sign(transactionBytes)];
  if (sponsor) signatures.push(await sponsor.sign(transactionBytes));
  // Lets a row change the chain after the transaction is built and signed,
  // for example a fee raised while a certification is in flight.
  if (beforeExecute) await beforeExecute();
  let response;
  try {
    response = await client.core.executeTransaction({
      transaction: transactionBytes,
      signatures,
      include: { effects: true, events: true, objectTypes: true },
    });
  } catch (error) {
    return { outcome: 'rejected', detail: decodeURIComponent(error.message ?? String(error)) };
  }
  const executed = response.Transaction ?? response.FailedTransaction;
  await client.core.waitForTransaction({ digest: executed.digest });
  const base = {
    digest: executed.digest,
    gas: gasCost(executed.effects),
    effects: executed.effects,
    events: executed.events ?? [],
    objectTypes: executed.objectTypes ?? {},
  };
  if (executed.status.success) return { ...base, outcome: 'ok', detail: executed.digest };
  const executionError = executed.status.error;
  if (executionError?.$kind === 'MoveAbort') {
    const location = executionError.MoveAbort.location ?? {};
    return {
      ...base,
      outcome: `abort:${location.module ?? '?'}::${executionError.MoveAbort.abortCode}`,
      detail: `${location.module ?? '?'}::${location.functionName ?? '?'} code ${executionError.MoveAbort.abortCode}`,
    };
  }
  return { ...base, outcome: `failed:${executionError?.$kind ?? 'unknown'}`, detail: executionError?.message ?? '' };
}

function createdObjectsOfType(result, typeSuffix) {
  const createdIds = new Set(
    (result.effects?.changedObjects ?? []).filter((change) => change.idOperation === 'Created').map((change) => change.objectId),
  );
  return Object.entries(result.objectTypes)
    .filter(([objectId, objectType]) => createdIds.has(objectId) && objectType.endsWith(typeSuffix))
    .map(([objectId]) => objectId);
}

function createdObjectOfType(result, typeSuffix) {
  const [objectId] = createdObjectsOfType(result, typeSuffix);
  if (!objectId) throw new Error(`No created object of type ${typeSuffix} in ${result.digest}`);
  return objectId;
}

async function readObject(objectId) {
  const { object } = await client.core.getObject({ objectId, include: { json: true } });
  return object;
}

// ── results ──────────────────────────────────────────────────────────────
const results = [];
const gasByCall = new Map();
const ROBOT_MODULES = new Set(['config', 'party', 'unit', 'unit_records', 'registration']);
/** Every event struct in move-robot/sources; each must be seen at least once. */
const EXPECTED_EVENTS = [
  'ActionDeclined', 'AdminHandoverAccepted', 'AdminHandoverCancelled', 'AdminHandoverProposed',
  'CertificationIssued', 'CertificationRevoked', 'ControllerHandoverAccepted', 'ControllerHandoverCancelled',
  'ControllerHandoverProposed', 'EntryAnswered', 'FeeChanged', 'FirmwareRecorded', 'FirmwareReleasePublished',
  'ModelRegistered', 'NominationCancelled', 'OperatorAccepted', 'OperatorNominated', 'OperatorReleased',
  'PartyCreated', 'PermitIssued', 'PermitRevoked', 'ProfileUpdated', 'RobotKeyChanged', 'StatusChanged',
  'UnitDecommissioned', 'UnitRegistered', 'VersionMigrated',
  'UpgradeCapDeposited', 'UpgradeAuthorized', 'UpgradeCommitted',
];
/** Event name → how many were seen; and events whose `signed_by` is not the signer. */
const eventsSeen = new Map();
const eventSignerMismatches = [];

function recordEvents(result, signer) {
  for (const emitted of result.events ?? []) {
    if (!ROBOT_MODULES.has(emitted.eventType.split('::')[1])) continue;
    const eventName = emitted.eventType.split('::').pop().split('<')[0];
    eventsSeen.set(eventName, (eventsSeen.get(eventName) ?? 0) + 1);
    const signedBy = emitted.json?.signed_by;
    if (typeof signedBy !== 'string' || signedBy.toLowerCase() !== signer.address.toLowerCase()) {
      eventSignerMismatches.push(`${eventName}: signed_by=${signedBy} signer=${signer.label}`);
    }
  }
}

/**
 * Abort code -> the modules that declare it, read from the sources, so a
 * row checks where an abort came from as well as its number.
 */
const ABORT_CODE_MODULES = new Map();
for (const sourceFile of readdirSync(join(PACKAGE_DIRECTORY, 'sources')).filter((fileName) => fileName.endsWith('.move'))) {
  const source = readFileSync(join(PACKAGE_DIRECTORY, 'sources', sourceFile), 'utf8');
  const moduleName = source.match(/^module \w+::(\w+);/m)[1];
  for (const [, code] of source.matchAll(/^const E\w+: u64 = (\d+);/gm)) {
    const declaringModules = ABORT_CODE_MODULES.get(Number(code)) ?? [];
    declaringModules.push(moduleName);
    ABORT_CODE_MODULES.set(Number(code), declaringModules);
  }
}

/**
 * 'ok', 'rejected', 'module::code', or a bare code that only one module
 * declares. A code declared in two modules (4 and 25) must name its module.
 */
function expectedOutcome(expect) {
  if (typeof expect === 'number') {
    const declaringModules = ABORT_CODE_MODULES.get(expect) ?? [];
    if (declaringModules.length !== 1) {
      throw new Error(`Abort code ${expect} is declared in [${declaringModules.join(', ')}]; write the expectation as 'module::${expect}'`);
    }
    return `abort:${declaringModules[0]}::${expect}`;
  }
  if (/^\w+::\d+$/.test(expect)) return `abort:${expect}`;
  return expect;
}

/**
 * Runs one row. `expect` is 'ok', an abort code (number or 'module::code'),
 * or 'rejected' (refused before execution, for example a missing multisig
 * signature or an object the signer does not own).
 */
async function check({ action, role, signer, sponsor = null, expect, build, gasBudget, measureAs, beforeExecute = null }) {
  const expected = expectedOutcome(expect);
  let result;
  try {
    result = await execute({ signer, sponsor, build, gasBudget, beforeExecute });
  } catch (error) {
    result = { outcome: 'error', detail: error.message };
  }
  const passed = result.outcome === expected;
  if (result.outcome === 'ok') recordEvents(result, signer);
  results.push({
    action,
    role,
    signer: signer.label,
    sponsor: sponsor?.label ?? null,
    expected,
    outcome: result.outcome,
    passed,
    detail: result.detail,
  });
  if (passed && result.outcome === 'ok' && measureAs && !gasByCall.has(measureAs)) gasByCall.set(measureAs, result.gas);
  const sponsorNote = sponsor ? `, gas paid by ${sponsor.label}` : '';
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${action} | ${role} [${signer.label}${sponsorNote}] expected=${expected} got=${result.outcome}${passed ? '' : `  ${result.detail ?? ''}`}`);
  return result;
}

/** A plain assertion on what a reader sees, recorded like a row. */
function expectFact(action, description, condition, detail = '') {
  results.push({ action, role: 'reader', signer: 'none (plain node read)', sponsor: null, expected: 'true', outcome: String(Boolean(condition)), passed: Boolean(condition), detail });
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${action} | ${description}${condition ? '' : `  ${detail}`}`);
}

// ── values ───────────────────────────────────────────────────────────────
const hashOf = (byte) => Array.from({ length: 32 }, () => byte);
const SHIPPED_FIRMWARE = hashOf(0x11);
const RELEASED_UPDATE = hashOf(0x22);
const UNRELEASED_BUILD = hashOf(0x33);
const ROBOT_REPORTED = hashOf(0x44);
const EVIDENCE_HASH = hashOf(0x55);
const base64ToHex = (value) => Buffer.from(value, 'base64').toString('hex');

// ── ~/.sui must stay untouched ───────────────────────────────────────────
const USER_SUI_CONFIG = join(homedir(), '.sui', 'sui_config');
function snapshotUserSuiConfig() {
  if (!existsSync(USER_SUI_CONFIG)) return 'absent';
  return readdirSync(USER_SUI_CONFIG).sort()
    .map((fileName) => `${fileName}:${statSync(join(USER_SUI_CONFIG, fileName)).mtimeMs}`).join('|');
}
const userSuiConfigBefore = snapshotUserSuiConfig();

// ── the run ──────────────────────────────────────────────────────────────
async function main() {
  const chainIdentifier = await startNetwork();
  const shortChainId = toHex(fromBase58(chainIdentifier).slice(0, 4));
  if (PUBLIC_CHAINS[shortChainId]) throw new Error(`Refusing to run: chain ${shortChainId} is ${PUBLIC_CHAINS[shortChainId]}`);
  referenceGasPrice = BigInt((await client.core.getReferenceGasPrice()).referenceGasPrice);

  // Fund every role except the robot, which never holds SUI.
  const fundedSigners = [signers.council, signers.councilMember, signers.successorCouncil, signers.maker, signers.makerNewKey, signers.operatorA,
    signers.operatorB, signers.certifier, signers.certifierNewKey, signers.outsider];
  for (const fundedSigner of fundedSigners) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await requestSuiFromFaucetV2({ host: FAUCET_URL, recipient: fundedSigner.address });
        break;
      } catch (error) {
        if (attempt >= 10) throw error;
        await sleep(2000);
      }
    }
  }
  for (const fundedSigner of fundedSigners) {
    while ((await client.core.listCoins({ owner: fundedSigner.address })).objects.length === 0) await sleep(500);
  }

  // ── publish from the council multisig ──
  const firstBuild = buildPackage(PACKAGE_DIRECTORY);
  const publishResult = await check({
    action: 'Publish the package',
    role: 'Council',
    signer: signers.council,
    expect: 'ok',
    gasBudget: 5_000_000_000,
    measureAs: 'publish the package (council multisig)',
    build: (transaction) => {
      const [upgradeCap] = transaction.publish({ modules: firstBuild.modules, dependencies: firstBuild.dependencies });
      transaction.transferObjects([upgradeCap], signers.council.address);
    },
  });
  if (publishResult.outcome !== 'ok') throw new Error(`Publish failed: ${publishResult.detail}`);
  const originalPackage = Object.entries(publishResult.objectTypes).find(([, objectType]) => objectType === 'package')[0];
  const configId = createdObjectOfType(publishResult, '::config::Config');
  const directoryId = createdObjectOfType(publishResult, '::party::Directory');
  const upgradeCapId = createdObjectOfType(publishResult, '::package::UpgradeCap');
  let currentPackage = originalPackage;

  // Shorthands for building calls against a given package version.
  const call = (transaction, packageId, moduleName, functionName, argumentsList) =>
    transaction.moveCall({ target: `${packageId}::${moduleName}::${functionName}`, arguments: argumentsList });
  const text = (transaction, value) => transaction.pure.string(value);
  const bytes = (transaction, value) => transaction.pure.vector('u8', value);
  const object = (transaction, objectId) => transaction.object(objectId);

  const configObject = await readObject(configId);
  const upgradeCapObject = await readObject(upgradeCapId);
  expectFact('Council controls from the first transaction', 'Config.admin is the council multisig', configObject.json.admin === signers.council.address, JSON.stringify(configObject.json));
  expectFact('The upgrade key follows the admin role', 'right after publishing, Config shows no upgrade cap deposited', configObject.json.upgrade_cap == null, JSON.stringify(configObject.json.upgrade_cap));
  expectFact('The upgrade key follows the admin role', 'until the deposit, the UpgradeCap is owned by the council multisig', upgradeCapObject.owner?.AddressOwner === signers.council.address, JSON.stringify(upgradeCapObject.owner));

  // ── the council deposits the upgrade cap into Config ──
  // A transaction cannot call a package it publishes, so the deposit is the
  // council's next transaction. Until then the registry refuses every write.
  await check({
    action: 'The upgrade key follows the admin role', role: 'Any other party, before the deposit: create a party', signer: signers.outsider, expect: 'config::47',
    build: (transaction) => call(transaction, currentPackage, 'party', 'create_party', [
      object(transaction, configId), object(transaction, directoryId), text(transaction, 'Too early'), text(transaction, ''),
    ]),
  });
  const depositUpgradeCap = (signer, expect, role) => check({
    action: 'The upgrade key follows the admin role', role, signer, expect, measureAs: 'deposit the upgrade cap (council multisig)',
    build: (transaction) => call(transaction, currentPackage, 'config', 'deposit_upgrade_cap', [object(transaction, configId), object(transaction, upgradeCapId)]),
  });
  await depositUpgradeCap(signers.councilOneOfThree, 'rejected', 'Council with 1 of 3 signatures: deposit');
  await depositUpgradeCap(signers.councilMember, 'rejected', 'One council member with its own key: deposit (does not own the cap)');
  await depositUpgradeCap(signers.outsider, 'rejected', 'Any other party: deposit (does not own the cap)');
  await depositUpgradeCap(signers.council, 'ok', 'Council (2 of 3): deposit');
  await depositUpgradeCap(signers.council, 'rejected', 'Council: deposit a second time (the cap is inside Config)');
  const configAfterDeposit = await readObject(configId);
  expectFact('The upgrade key follows the admin role', 'Config now holds the UpgradeCap', JSON.stringify(configAfterDeposit.json.upgrade_cap ?? null).includes(upgradeCapId), JSON.stringify(configAfterDeposit.json.upgrade_cap));

  // ── parties ──
  const parties = {};
  for (const [roleKey, partyName, role] of [
    ['maker', 'Acme Robotics', 'Maker (no operator yet)'],
    ['operatorA', 'Fleet Operator A', 'Current operator'],
    ['operatorB', 'Fleet Operator B (multisig)', 'Current operator'],
    ['certifier', 'Test Lab One', 'Certifier'],
    ['outsider', 'Outsider Inc', 'Any other party'],
  ]) {
    const result = await check({
      action: 'Create a party record',
      role,
      signer: signers[roleKey],
      expect: 'ok',
      measureAs: 'create a party',
      build: (transaction) => call(transaction, currentPackage, 'party', 'create_party', [
        object(transaction, configId), object(transaction, directoryId), text(transaction, partyName), text(transaction, 'example.org'),
      ]),
    });
    parties[roleKey] = createdObjectOfType(result, '::party::Party');
  }

  const updateProfile = (signer, partyId, expect, role) => check({
    action: 'Edit a party profile', role, signer, expect, measureAs: 'edit a party profile',
    build: (transaction) => call(transaction, currentPackage, 'party', 'update_profile', [
      object(transaction, configId), object(transaction, partyId), text(transaction, 'Acme Robotics GmbH'), text(transaction, 'acme.example'),
    ]),
  });
  await updateProfile(signers.maker, parties.maker, 'ok', 'Maker (no operator yet)');
  await updateProfile(signers.outsider, parties.maker, 10, "Any other party, with the maker's party");
  await updateProfile(signers.operatorB, parties.operatorB, 'ok', 'Party controlled by a 2-of-2 multisig, both sign');
  await updateProfile(signers.operatorBOneMember, parties.operatorB, 'rejected', 'Party controlled by a 2-of-2 multisig, one member signs');

  // ── models and firmware releases ──
  const registerModel = (signer, partyId, expect, role, sponsor = null) => check({
    action: 'Register a model', role, signer, sponsor, expect, measureAs: 'register a model',
    build: (transaction) => call(transaction, currentPackage, 'unit', 'register_model', [
      object(transaction, configId), object(transaction, partyId), text(transaction, 'Courier X1'), text(transaction, 'CX1'),
      text(transaction, 'https://acme.example/cx1.pdf'), bytes(transaction, hashOf(0x99)),
    ]),
  });
  const modelResult = await registerModel(signers.maker, parties.maker, 'ok', 'Maker (no operator yet)');
  const modelId = createdObjectOfType(modelResult, '::unit::Model');
  await registerModel(signers.operatorA, parties.maker, 10, "Current operator, with the maker's party");
  await registerModel(signers.council, parties.maker, 10, "Council, with the maker's party");
  await registerModel(signers.robot, parties.maker, 10, "Robot's own key, with the maker's party", signers.maker);

  const publishRelease = (signer, partyId, firmwareHash, expect, role) => check({
    action: 'Publish a firmware release for a model', role, signer, expect, measureAs: 'publish a firmware release',
    build: (transaction) => call(transaction, currentPackage, 'unit', 'publish_firmware_release', [
      object(transaction, configId), object(transaction, partyId), object(transaction, modelId),
      bytes(transaction, firmwareHash), text(transaction, '1.0.0'), text(transaction, 'https://acme.example/releases/1.0.0'),
    ]),
  });
  await publishRelease(signers.maker, parties.maker, SHIPPED_FIRMWARE, 'ok', 'Maker (no operator yet)');
  await publishRelease(signers.maker, parties.maker, RELEASED_UPDATE, 'ok', 'Maker (no operator yet), second release');
  await publishRelease(signers.outsider, parties.outsider, UNRELEASED_BUILD, 20, 'Any other party, own party');
  await publishRelease(signers.outsider, parties.maker, UNRELEASED_BUILD, 10, "Any other party, with the maker's party");
  await publishRelease(signers.operatorA, parties.operatorA, UNRELEASED_BUILD, 20, 'Current operator, own party');
  await publishRelease(signers.maker, parties.maker, SHIPPED_FIRMWARE, 39, 'Maker, same hash twice');

  // ── units ──
  const registerUnitOfModel = (signer, partyId, serialNumber, expect, role, sponsor = null) => check({
    action: 'Register a unit', role, signer, sponsor, expect, measureAs: 'register a unit of a model',
    build: (transaction) => call(transaction, currentPackage, 'registration', 'register_unit_of_model', [
      object(transaction, configId), object(transaction, partyId), object(transaction, modelId), text(transaction, serialNumber),
      bytes(transaction, SHIPPED_FIRMWARE), text(transaction, '1.0.0'), text(transaction, ''), bytes(transaction, []),
    ]),
  });
  const unitResult = await registerUnitOfModel(signers.maker, parties.maker, 'SN-0001', 'ok', 'Maker (no operator yet)');
  const unitId = createdObjectOfType(unitResult, '::unit::Unit');
  const recordsId = createdObjectOfType(unitResult, '::unit_records::UnitRecords');
  await registerUnitOfModel(signers.outsider, parties.outsider, 'FAKE-1', 20, "Any other party, own party under the maker's model");
  await registerUnitOfModel(signers.outsider, parties.maker, 'FAKE-2', 10, "Any other party, with the maker's party");
  await registerUnitOfModel(signers.operatorA, parties.maker, 'FAKE-3', 10, "Current operator, with the maker's party");
  await registerUnitOfModel(signers.council, parties.maker, 'FAKE-4', 10, "Council, with the maker's party");
  await registerUnitOfModel(signers.robot, parties.maker, 'FAKE-5', 10, "Robot's own key, with the maker's party", signers.maker);
  await registerUnitOfModel(signers.maker, parties.maker, 'SN-0001', 26, 'Maker, serial already taken');
  const plainUnitResult = await check({
    action: 'Register a unit', role: 'Maker, unit without a model', signer: signers.maker, expect: 'ok', measureAs: 'register a unit without a model',
    build: (transaction) => call(transaction, currentPackage, 'registration', 'register_unit', [
      object(transaction, configId), object(transaction, parties.maker), text(transaction, 'SN-0100'),
      bytes(transaction, SHIPPED_FIRMWARE), text(transaction, '1.0.0'), text(transaction, 'https://acme.example/sn-0100'), bytes(transaction, hashOf(0x77)),
    ]),
  });
  const plainUnitId = createdObjectOfType(plainUnitResult, '::unit::Unit');
  const plainRecordsId = createdObjectOfType(plainUnitResult, '::unit_records::UnitRecords');

  // ── mismatched objects: another maker's model ──
  // Any party can register models under its own name: only the party record is needed.
  const otherModelResult = await registerModel(signers.outsider, parties.outsider, 'ok', 'Any other party, own party (any party can be a maker)');
  const otherModelId = createdObjectOfType(otherModelResult, '::unit::Model');
  await check({
    action: 'Mismatched objects', role: "Maker, unit SN-0001 with another maker's model", signer: signers.maker, expect: 30,
    build: (transaction) => call(transaction, currentPackage, 'unit', 'record_firmware_of_model', [
      object(transaction, configId), object(transaction, parties.maker), object(transaction, unitId), object(transaction, otherModelId),
      bytes(transaction, RELEASED_UPDATE), text(transaction, '1.1.0'),
    ]),
  });
  await check({
    action: 'Mismatched objects', role: "Maker, registers a unit under another maker's model", signer: signers.maker, expect: 20,
    build: (transaction) => call(transaction, currentPackage, 'registration', 'register_unit_of_model', [
      object(transaction, configId), object(transaction, parties.maker), object(transaction, otherModelId), text(transaction, 'SN-0999'),
      bytes(transaction, SHIPPED_FIRMWARE), text(transaction, '1.0.0'), text(transaction, ''), bytes(transaction, []),
    ]),
  });

  // ── custody helpers ──
  const setRobotKey = (signer, partyId, expect, role, evidenceUri = '', evidenceHash = [], keyAddress = signers.robot.address) => check({
    action: 'Set / rotate / revoke the robot key', role, signer, expect, measureAs: 'set the robot key',
    build: (transaction) => call(transaction, currentPackage, 'unit', 'set_robot_key', [
      object(transaction, configId), object(transaction, partyId), object(transaction, unitId), transaction.pure.address(keyAddress),
      text(transaction, evidenceUri), bytes(transaction, evidenceHash),
    ]),
  });
  const revokeRobotKey = (signer, partyId, expect, role) => check({
    action: 'Set / rotate / revoke the robot key', role: `${role} (revoke)`, signer, expect, measureAs: 'revoke the robot key',
    build: (transaction) => call(transaction, currentPackage, 'unit', 'revoke_robot_key', [
      object(transaction, configId), object(transaction, partyId), object(transaction, unitId),
    ]),
  });
  const setStatus = (signer, partyId, status, expect, role, packageId = currentPackage, targetUnit = unitId) => check({
    action: 'Pause / resume', role, signer, expect, measureAs: 'pause or resume',
    build: (transaction) => call(transaction, packageId, 'unit', 'set_status', [
      object(transaction, configId), object(transaction, partyId), object(transaction, targetUnit), transaction.pure.u8(status),
    ]),
  });
  const recordFirmware = (signer, partyId, firmwareHash, expect, role) => check({
    action: 'Record a firmware entry', role, signer, expect, measureAs: 'record a firmware entry',
    build: (transaction) => call(transaction, currentPackage, 'unit', 'record_firmware_of_model', [
      object(transaction, configId), object(transaction, partyId), object(transaction, unitId), object(transaction, modelId),
      bytes(transaction, firmwareHash), text(transaction, '1.1.0'),
    ]),
  });
  const reportFirmware = (signer, sponsor, expect, role) => check({
    action: 'Report running firmware', role, signer, sponsor, expect, measureAs: "report firmware (robot's key, sponsored)",
    build: (transaction) => call(transaction, currentPackage, 'unit', 'report_firmware_of_model', [
      object(transaction, configId), object(transaction, unitId), object(transaction, modelId), bytes(transaction, ROBOT_REPORTED), text(transaction, '1.2.0'),
    ]),
  });
  const nominate = (signer, partyId, nomineePartyId, expect, role) => check({
    action: 'Name the next operator', role, signer, expect, measureAs: 'name the next operator',
    build: (transaction) => call(transaction, currentPackage, 'unit', 'nominate_operator', [
      object(transaction, configId), object(transaction, partyId), object(transaction, unitId), object(transaction, nomineePartyId),
    ]),
  });
  const cancelNomination = (signer, partyId, expect, role) => check({
    action: 'Cancel a nomination', role, signer, expect, measureAs: 'cancel a nomination',
    build: (transaction) => call(transaction, currentPackage, 'unit', 'cancel_nomination', [
      object(transaction, configId), object(transaction, partyId), object(transaction, unitId),
    ]),
  });
  const accept = (signer, partyId, expect, role) => check({
    action: 'Accept being operator', role, signer, expect, measureAs: 'accept being operator',
    build: (transaction) => call(transaction, currentPackage, 'unit', 'accept_operator', [
      object(transaction, configId), object(transaction, partyId), object(transaction, unitId),
    ]),
  });
  const stepDown = (signer, partyId, expect, role) => check({
    action: 'Step down as operator', role, signer, expect, measureAs: 'step down as operator',
    build: (transaction) => call(transaction, currentPackage, 'unit', 'release_operator', [
      object(transaction, configId), object(transaction, partyId), object(transaction, unitId),
    ]),
  });
  const decommission = (signer, partyId, expect, role) => check({
    action: 'Decommission (permanent)', role, signer, expect, measureAs: 'decommission',
    build: (transaction) => call(transaction, currentPackage, 'unit', 'decommission', [
      object(transaction, configId), object(transaction, partyId), object(transaction, unitId), text(transaction, 'Crash damage beyond repair'),
    ]),
  });
  const declineAction = (signer, sponsor, expect, role) => check({
    action: 'Record a declined action', role, signer, sponsor, expect, measureAs: "record a declined action (robot's key, sponsored)",
    build: (transaction) => call(transaction, currentPackage, 'unit', 'record_declined_action', [
      object(transaction, configId), object(transaction, unitId), text(transaction, 'enter-zone'), text(transaction, 'No-fly zone active'), bytes(transaction, hashOf(0x66)),
    ]),
  });
  // The highest fee the contract allows; rows that do not test the cap pass it.
  const ANY_FEE = 1_000_000_000;
  const certify = (signer, partyId, expect, role, feeMist = null, options = {}) => check({
    action: options.action ?? 'Issue a certification', role, signer, expect, measureAs: 'issue a certification (with fee)', beforeExecute: options.beforeExecute,
    build: (transaction) => {
      const payment = feeMist === null ? transaction.gas : transaction.splitCoins(transaction.gas, [feeMist])[0];
      call(transaction, currentPackage, 'unit_records', 'issue_certification', [
        object(transaction, configId), object(transaction, partyId), object(transaction, options.unit ?? unitId), object(transaction, options.records ?? recordsId),
        text(transaction, 'safety-test'), text(transaction, 'Passed drop test DT-7'), text(transaction, 'https://lab.example/reports/7'),
        bytes(transaction, EVIDENCE_HASH), transaction.pure.u64(0), transaction.pure.u64(options.maxFee ?? ANY_FEE), payment,
      ]);
      if (feeMist !== null) transaction.transferObjects([payment], signer.address);
    },
  });
  const revokeCertification = (signer, partyId, certificationId, expect, role, packageId = currentPackage) => check({
    action: 'Revoke a certification', role, signer, expect, measureAs: 'revoke a certification',
    build: (transaction) => call(transaction, packageId, 'unit_records', 'revoke_certification', [
      object(transaction, configId), object(transaction, partyId), object(transaction, certificationId), text(transaction, 'Superseded by report 8'),
    ]),
  });
  const issuePermit = (signer, partyId, validFrom, validUntil, expect, role, feeMist = null, maxFee = ANY_FEE) => check({
    action: 'Issue a permit', role, signer, expect, measureAs: 'issue a permit (with fee)',
    build: (transaction) => {
      const payment = feeMist === null ? transaction.gas : transaction.splitCoins(transaction.gas, [feeMist])[0];
      call(transaction, currentPackage, 'unit_records', 'issue_permit', [
        object(transaction, configId), object(transaction, partyId), object(transaction, unitId), object(transaction, recordsId),
        text(transaction, 'BVLOS flights, zone 4'), text(transaction, 'Operating permit 2026-17'), text(transaction, ''), bytes(transaction, []),
        transaction.pure.u64(validFrom), transaction.pure.u64(validUntil), transaction.pure.u64(maxFee), payment,
      ]);
      if (feeMist !== null) transaction.transferObjects([payment], signer.address);
    },
  });
  const revokePermit = (signer, partyId, permitId, expect, role, packageId = currentPackage) => check({
    action: 'Revoke a permit', role, signer, expect, measureAs: 'revoke a permit',
    build: (transaction) => call(transaction, packageId, 'unit_records', 'revoke_permit', [
      object(transaction, configId), object(transaction, partyId), object(transaction, permitId), text(transaction, ''),
    ]),
  });
  const answer = (signer, partyId, entryIndex, expect, role, sponsor = null) => check({
    action: 'Answer (dispute) a record', role, signer, sponsor, expect, measureAs: 'answer a record',
    build: (transaction) => call(transaction, currentPackage, 'unit_records', 'respond_to_entry', [
      object(transaction, configId), object(transaction, partyId), object(transaction, unitId), object(transaction, recordsId),
      transaction.pure.u64(entryIndex), text(transaction, 'Disputed: the test rig was miscalibrated'),
    ]),
  });

  // ── before any sale: the maker is the custodian ──
  await setRobotKey(signers.outsider, parties.outsider, 21, 'Any other party, own party');
  await setRobotKey(signers.council, parties.maker, 10, "Council, with the maker's party");
  await setRobotKey(signers.maker, parties.maker, 41, 'Maker, evidence link without its hash', 'https://vendor.example/attestation/1', []);
  await setRobotKey(signers.maker, parties.maker, 'ok', 'Maker (no operator yet), with key evidence', 'https://vendor.example/attestation/1', EVIDENCE_HASH);
  await setStatus(signers.maker, parties.maker, STATUS_PAUSED, 'ok', 'Maker (no operator yet)');
  await setStatus(signers.maker, parties.maker, STATUS_ACTIVE, 'ok', 'Maker (no operator yet), resume');
  await check({
    action: 'Pause / resume', role: "Robot's own key, with the maker's party", signer: signers.robot, sponsor: signers.maker, expect: 10,
    build: (transaction) => call(transaction, currentPackage, 'unit', 'set_status', [
      object(transaction, configId), object(transaction, parties.maker), object(transaction, unitId), transaction.pure.u8(STATUS_PAUSED),
    ]),
  });
  await recordFirmware(signers.maker, parties.maker, UNRELEASED_BUILD, 'ok', 'Maker (no operator yet)');
  await recordFirmware(signers.outsider, parties.outsider, UNRELEASED_BUILD, 21, 'Any other party, own party');
  await reportFirmware(signers.robot, signers.maker, 'ok', "Robot's own key, gas paid by the maker");
  await reportFirmware(signers.outsider, null, 24, 'Any other party');
  await reportFirmware(signers.maker, null, 24, 'Maker (no operator yet), as if it were the robot');
  await declineAction(signers.robot, signers.maker, 'ok', "Robot's own key, gas paid by the maker");
  await declineAction(signers.maker, null, 24, 'Maker (no operator yet)');
  await declineAction(signers.outsider, null, 24, 'Any other party');

  // ── certifications and permits by a third party ──
  const council = signers.council;
  await check({
    action: 'Set fees, hand over admin, lock out old versions', role: 'Council: set the permit fee', signer: council, expect: 'ok', measureAs: 'set a fee (council multisig)',
    build: (transaction) => call(transaction, currentPackage, 'config', 'set_permit_fee', [object(transaction, configId), transaction.pure.u64(2_000_000)]),
  });
  const firstCertification = await certify(signers.certifier, parties.certifier, 'ok', 'Certifier, on a unit it does not own', 1_000_000);
  const firstCertificationId = createdObjectOfType(firstCertification, '::unit_records::Certification');
  const feeCoins = createdObjectsOfType(firstCertification, '::coin::Coin<0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI>');
  const feeCoinOwners = await Promise.all(feeCoins.map(async (coinId) => (await readObject(coinId)).owner?.AddressOwner));
  expectFact('Fees go straight to the council', 'a fee coin of the certification is owned by the council multisig', feeCoinOwners.includes(signers.council.address), JSON.stringify(feeCoinOwners));
  await certify(signers.certifier, parties.certifier, 33, 'Certifier, paying less than the fee', 10);
  const setCertificationFeeTo = (feeMist, role) => check({
    action: 'The caller caps the fee', role, signer: council, expect: 'ok', measureAs: 'set a fee (council multisig)',
    build: (transaction) => call(transaction, currentPackage, 'config', 'set_certification_fee', [object(transaction, configId), transaction.pure.u64(feeMist)]),
  });
  await certify(signers.certifier, parties.certifier, 'ok', 'Certifier, its cap equal to the fee', 1_000_000, { action: 'The caller caps the fee', maxFee: 1_000_000 });
  await certify(signers.certifier, parties.certifier, 'ok', 'Certifier, the fee below its cap', 1_000_000, { action: 'The caller caps the fee', maxFee: 2_000_000 });
  await certify(signers.certifier, parties.certifier, 45, 'Certifier, the fee raised after it built and signed its call', 2_000_000, {
    action: 'The caller caps the fee',
    maxFee: 1_000_000,
    beforeExecute: () => setCertificationFeeTo(1_200_000, 'Council raises the certification fee while a certification is in flight'),
  });
  await setCertificationFeeTo(1_000_000, 'Council sets the certification fee back');
  await certify(signers.certifier, parties.certifier, 29, 'Certifier, unit SN-0001 with the record list of unit SN-0100', null, { action: 'Mismatched objects', records: plainRecordsId });
  await check({
    action: 'Issue a certification', role: "Robot's own key, with the certifier's party", signer: signers.robot, sponsor: signers.maker, expect: 10,
    build: (transaction) => {
      // The robot holds no coin: it offers an empty one, and is refused before any fee is due.
      const emptyPayment = transaction.moveCall({ target: '0x2::coin::zero', typeArguments: ['0x2::sui::SUI'] });
      call(transaction, currentPackage, 'unit_records', 'issue_certification', [
        object(transaction, configId), object(transaction, parties.certifier), object(transaction, unitId), object(transaction, recordsId),
        text(transaction, 'safety-test'), text(transaction, 'x'), text(transaction, ''), bytes(transaction, []), transaction.pure.u64(0), transaction.pure.u64(0), emptyPayment,
      ]);
      transaction.moveCall({ target: '0x2::coin::destroy_zero', typeArguments: ['0x2::sui::SUI'], arguments: [emptyPayment] });
    },
  });
  await revokeCertification(signers.maker, parties.maker, firstCertificationId, 31, 'Maker (no operator yet), own party');
  await revokeCertification(signers.maker, parties.certifier, firstCertificationId, 10, "Maker, with the certifier's party");
  await revokeCertification(signers.outsider, parties.outsider, firstCertificationId, 31, 'Any other party, own party');
  await revokeCertification(signers.certifier, parties.certifier, firstCertificationId, 'ok', 'Certifier (own certification)');
  await revokeCertification(signers.certifier, parties.certifier, firstCertificationId, 32, 'Certifier, a second time');
  const keptCertification = await certify(signers.certifier, parties.certifier, 'ok', 'Certifier, second certification');
  const keptCertificationId = createdObjectOfType(keptCertification, '::unit_records::Certification');

  const now = Date.now();
  const firstPermit = await issuePermit(signers.certifier, parties.certifier, now - 3_600_000, now + 86_400_000, 'ok', 'Certifier (authority)');
  const firstPermitId = createdObjectOfType(firstPermit, '::unit_records::Permit');
  await issuePermit(signers.certifier, parties.certifier, now - 3_600_000, now - 60_000, 40, 'Certifier, a window that already ended');
  await issuePermit(signers.certifier, parties.certifier, now, now + 86_400_000, 33, 'Certifier, paying the certification fee instead of the permit fee', 1_000_000);
  await issuePermit(signers.certifier, parties.certifier, now, now + 86_400_000, 45, 'Certifier, the permit fee above its cap', 2_000_000, 1_999_999);
  await issuePermit(signers.certifier, parties.certifier, now, now + 86_400_000, 'ok', 'Certifier, its cap equal to the permit fee', 2_000_000, 2_000_000);
  await revokePermit(signers.maker, parties.maker, firstPermitId, 31, 'Maker (no operator yet), own party');
  await revokePermit(signers.certifier, parties.certifier, firstPermitId, 'ok', 'Certifier (own permit)');
  await revokePermit(signers.certifier, parties.certifier, firstPermitId, 32, 'Certifier, a second time');
  const keptPermit = await issuePermit(signers.certifier, parties.certifier, now - 3_600_000, now + 86_400_000, 'ok', 'Certifier, second permit');
  const keptPermitId = createdObjectOfType(keptPermit, '::unit_records::Permit');

  // ── first sale: maker -> operator A ──
  await accept(signers.operatorA, parties.operatorA, 23, 'Current operator to be, with no nomination');
  await nominate(signers.outsider, parties.outsider, parties.outsider, 21, 'Any other party, names itself');
  await nominate(signers.maker, parties.maker, parties.maker, 42, 'Maker, names itself');
  await nominate(signers.maker, parties.maker, parties.operatorA, 'ok', 'Maker (no operator yet)');
  await cancelNomination(signers.outsider, parties.outsider, 21, 'Any other party');
  await cancelNomination(signers.operatorA, parties.operatorA, 21, 'Nominee');
  await cancelNomination(signers.maker, parties.maker, 'ok', 'Maker (no operator yet)');
  await accept(signers.operatorA, parties.operatorA, 23, 'Nominee, after the nomination was cancelled');
  await nominate(signers.maker, parties.maker, parties.operatorA, 'ok', 'Maker (no operator yet), again');
  await accept(signers.operatorB, parties.operatorB, 22, 'A party that was not named');
  await accept(signers.certifier, parties.certifier, 22, 'Certifier, not named');
  await accept(signers.outsider, parties.operatorA, 10, "Any other party, with the nominee's party");
  await setRobotKey(signers.maker, parties.maker, 'ok', "Maker sets the robot key to its own address before selling", '', [], signers.maker.address);
  const firstSale = await accept(signers.operatorA, parties.operatorA, 'ok', 'Named operator');
  expectFact('The robot key ends with each custody', 'accepting the unit revoked the robot key, cause 2 (new operator) in the key history', robotKeyRevocationCause(firstSale) === 2, JSON.stringify(firstSale.events?.map((emitted) => emitted.json)));
  await declineAction(signers.maker, null, 24, 'Maker, with the key it set to its own address, after the sale');
  await reportFirmware(signers.maker, null, 24, 'Maker, with the key it set to its own address, after the sale');

  // ── after the sale the maker has lost control ──
  await setStatus(signers.maker, parties.maker, STATUS_PAUSED, 21, 'Maker (after sale)');
  await setRobotKey(signers.maker, parties.maker, 21, 'Maker (after sale)');
  await revokeRobotKey(signers.maker, parties.maker, 21, 'Maker (after sale)');
  await recordFirmware(signers.maker, parties.maker, UNRELEASED_BUILD, 21, 'Maker (after sale)');
  await nominate(signers.maker, parties.maker, parties.outsider, 21, 'Maker (after sale)');
  await cancelNomination(signers.maker, parties.maker, 21, 'Maker (after sale)');
  await decommission(signers.maker, parties.maker, 21, 'Maker (after sale)');
  await stepDown(signers.maker, parties.maker, 34, 'Maker (after sale), trying to take the unit back');

  // ── the current operator runs the unit ──
  await setStatus(signers.operatorA, parties.operatorA, STATUS_PAUSED, 'ok', 'Current operator');
  await setStatus(signers.operatorA, parties.operatorA, STATUS_ACTIVE, 'ok', 'Current operator, resume');
  await setStatus(signers.certifier, parties.certifier, STATUS_PAUSED, 21, 'Certifier, own party');
  await recordFirmware(signers.operatorA, parties.operatorA, RELEASED_UPDATE, 'ok', 'Current operator');
  await recordFirmware(signers.certifier, parties.certifier, RELEASED_UPDATE, 21, 'Certifier, own party');
  await setRobotKey(signers.operatorA, parties.operatorA, 'ok', 'Current operator sets the robot key after accepting');
  await revokeRobotKey(signers.operatorA, parties.operatorA, 'ok', 'Current operator');
  await revokeRobotKey(signers.operatorA, parties.operatorA, 44, 'Current operator, no key left to revoke');
  await declineAction(signers.robot, signers.operatorA, 24, "Robot's key after it was revoked, gas paid by operator A");
  await setRobotKey(signers.operatorA, parties.operatorA, 'ok', 'Current operator (rotate)');
  await setRobotKey(signers.certifier, parties.certifier, 21, 'Certifier, own party');
  await reportFirmware(signers.robot, signers.operatorA, 'ok', "Robot's own key, gas paid by operator A");
  await reportFirmware(signers.operatorA, null, 24, 'Current operator, as if it were the robot');
  await declineAction(signers.robot, signers.operatorA, 'ok', "Robot's own key, gas paid by operator A");
  await declineAction(signers.operatorA, null, 24, 'Current operator');

  // ── answers and certifications after the sale ──
  await answer(signers.maker, parties.maker, 0, 'ok', 'Maker (after sale)');
  await answer(signers.operatorA, parties.operatorA, 0, 'ok', 'Current operator');
  await answer(signers.certifier, parties.certifier, 0, 37, 'Certifier');
  await answer(signers.outsider, parties.outsider, 0, 37, 'Any other party');
  await answer(signers.robot, parties.maker, 0, 10, "Robot's own key, with the maker's party", signers.operatorA);
  await answer(signers.maker, parties.maker, 999, 38, 'Maker, an entry that does not exist');
  await check({
    action: 'Mismatched objects', role: "Maker, unit SN-0100 with the record list of unit SN-0001", signer: signers.maker, expect: 29,
    build: (transaction) => call(transaction, currentPackage, 'unit_records', 'respond_to_entry', [
      object(transaction, configId), object(transaction, parties.maker), object(transaction, plainUnitId), object(transaction, recordsId),
      transaction.pure.u64(0), text(transaction, 'Wrong unit'),
    ]),
  });
  await certify(signers.maker, parties.maker, 'ok', 'Maker (after sale), for example a recall notice');
  await certify(signers.operatorA, parties.operatorA, 'ok', 'Current operator');
  await certify(signers.outsider, parties.outsider, 'ok', 'Any other party (with a party record, paying the fee)');

  // ── resale: A -> B (a multisig party), without the maker ──
  await nominate(signers.operatorA, parties.operatorA, parties.operatorB, 'ok', 'Current operator');
  await accept(signers.operatorBOneMember, parties.operatorB, 'rejected', 'Named operator, one of its two keys signs');
  const resale = await accept(signers.operatorB, parties.operatorB, 'ok', 'Named operator, a 2-of-2 multisig party');
  expectFact('The robot key ends with each custody', "operator B's acceptance revoked operator A's robot key, cause 2", robotKeyRevocationCause(resale) === 2, '');
  await declineAction(signers.robot, signers.operatorA, 24, "Robot's key set by operator A, after operator B accepted");
  await setStatus(signers.operatorA, parties.operatorA, STATUS_PAUSED, 21, 'Former operator');
  await setRobotKey(signers.operatorA, parties.operatorA, 21, 'Former operator');
  await recordFirmware(signers.operatorA, parties.operatorA, UNRELEASED_BUILD, 21, 'Former operator');
  await nominate(signers.operatorA, parties.operatorA, parties.outsider, 21, 'Former operator');
  await stepDown(signers.operatorA, parties.operatorA, 34, 'Former operator');
  await decommission(signers.operatorA, parties.operatorA, 21, 'Former operator');
  await answer(signers.operatorA, parties.operatorA, 0, 37, 'Former operator');
  await certify(signers.operatorA, parties.operatorA, 'ok', 'Former operator');
  await setStatus(signers.operatorB, parties.operatorB, STATUS_PAUSED, 'ok', 'Current operator (multisig)');

  // ── operator B steps down; custody returns to the maker; the maker sells to A again ──
  await setRobotKey(signers.operatorB, parties.operatorB, 'ok', 'Current operator (multisig) sets the robot key');
  await nominate(signers.operatorB, parties.operatorB, parties.operatorA, 'ok', 'Current operator (multisig) names operator A');
  const stepDownResult = await stepDown(signers.operatorB, parties.operatorB, 'ok', 'Current operator (multisig), with a nomination pending');
  expectFact('The robot key ends with each custody', 'stepping down revoked the robot key, cause 3 (step-down) in the key history', robotKeyRevocationCause(stepDownResult) === 3, '');
  await accept(signers.operatorA, parties.operatorA, 23, 'Operator A, named by B before B stepped down (the nomination ended with it)');
  await declineAction(signers.robot, signers.maker, 24, "Robot's key set by operator B, after B stepped down");
  await stepDown(signers.operatorB, parties.operatorB, 34, 'Operator that already stepped down');
  await setStatus(signers.maker, parties.maker, STATUS_ACTIVE, 'ok', 'Maker, after the operator stepped down');
  await nominate(signers.maker, parties.maker, parties.outsider, 'ok', 'Maker, after the operator stepped down, names a party');
  await nominate(signers.maker, parties.maker, parties.operatorA, 'ok', 'Maker replaces the nomination with operator A');
  await accept(signers.outsider, parties.outsider, 22, 'Party whose nomination was replaced');
  await accept(signers.operatorA, parties.operatorA, 'ok', 'Named operator');
  await accept(signers.operatorA, parties.operatorA, 23, 'Named operator accepts a second time');

  // ── party control moves to a new key; revocation follows the party ──
  const proposeController = (signer, partyId, proposedAddress, expect, role) => check({
    action: 'Hand over control of its own party', role, signer, expect, measureAs: 'propose a new party controller',
    build: (transaction) => call(transaction, currentPackage, 'party', 'propose_controller', [
      object(transaction, configId), object(transaction, partyId), transaction.pure.address(proposedAddress),
    ]),
  });
  const acceptController = (signer, partyId, expect, role) => check({
    action: 'Hand over control of its own party', role, signer, expect, measureAs: 'accept party control',
    build: (transaction) => call(transaction, currentPackage, 'party', 'accept_controller', [object(transaction, configId), object(transaction, partyId)]),
  });
  const cancelControllerHandover = (signer, partyId, expect, role) => check({
    action: 'Hand over control of its own party', role, signer, expect, measureAs: 'cancel a party hand-over',
    build: (transaction) => call(transaction, currentPackage, 'party', 'cancel_controller_handover', [object(transaction, configId), object(transaction, partyId)]),
  });
  const thirdCertification = await certify(signers.certifier, parties.certifier, 'ok', 'Certifier, third certification');
  const thirdCertificationId = createdObjectOfType(thirdCertification, '::unit_records::Certification');
  await proposeController(signers.outsider, parties.certifier, signers.outsider.address, 10, "Any other party, taking the certifier's party");
  await proposeController(signers.certifier, parties.certifier, signers.certifierNewKey.address, 'ok', 'Certifier proposes its new key');
  await acceptController(signers.outsider, parties.certifier, 11, "Any other party accepts the certifier's hand-over");
  await cancelControllerHandover(signers.outsider, parties.certifier, 10, 'Any other party cancels it');
  await cancelControllerHandover(signers.certifier, parties.certifier, 'ok', 'Certifier cancels it');
  await acceptController(signers.certifierNewKey, parties.certifier, 'party::4', 'New key, after the cancellation');
  await proposeController(signers.certifier, parties.certifier, signers.certifierNewKey.address, 'ok', 'Certifier proposes again');
  await acceptController(signers.certifierNewKey, parties.certifier, 'ok', 'New key accepts');
  await revokeCertification(signers.certifier, parties.certifier, thirdCertificationId, 10, "Certifier's old key");
  await revokeCertification(signers.certifierNewKey, parties.certifier, thirdCertificationId, 'ok', "Certifier's new key");

  await proposeController(signers.maker, parties.maker, signers.makerNewKey.address, 'ok', 'Maker (after sale) proposes its new key');
  await acceptController(signers.makerNewKey, parties.maker, 'ok', "Maker's new key accepts");
  await registerUnitOfModel(signers.maker, parties.maker, 'SN-0002', 10, "Maker's old key after the hand-over");
  const secondUnitResult = await registerUnitOfModel(signers.makerNewKey, parties.maker, 'SN-0002', 'ok', "Maker's new key");
  const secondUnitId = createdObjectOfType(secondUnitResult, '::unit::Unit');
  await answer(signers.maker, parties.maker, 0, 10, "Maker's old key after the hand-over");
  await answer(signers.makerNewKey, parties.maker, 0, 'ok', "Maker's new key");

  // ── council: fees and admin hand-over ──
  const setCertificationFee = (signer, feeMist, expect, role) => check({
    action: 'Set fees, hand over admin, lock out old versions', role, signer, expect, measureAs: 'set a fee (council multisig)',
    build: (transaction) => call(transaction, currentPackage, 'config', 'set_certification_fee', [object(transaction, configId), transaction.pure.u64(feeMist)]),
  });
  const proposeAdmin = (signer, proposedAddress, expect, role) => check({
    action: 'Set fees, hand over admin, lock out old versions', role, signer, expect, measureAs: 'propose a new admin',
    build: (transaction) => call(transaction, currentPackage, 'config', 'propose_admin', [object(transaction, configId), transaction.pure.address(proposedAddress)]),
  });
  const acceptAdmin = (signer, expect, role) => check({
    action: 'Set fees, hand over admin, lock out old versions', role, signer, expect, measureAs: 'accept the admin role',
    build: (transaction) => call(transaction, currentPackage, 'config', 'accept_admin', [object(transaction, configId)]),
  });
  const cancelAdminHandover = (signer, expect, role) => check({
    action: 'Set fees, hand over admin, lock out old versions', role, signer, expect,
    build: (transaction) => call(transaction, currentPackage, 'config', 'cancel_admin_handover', [object(transaction, configId)]),
  });
  await setCertificationFee(signers.maker, 0, 2, 'Maker: set the certification fee');
  await setCertificationFee(signers.councilMember, 0, 2, 'One council member with its own key: set the fee');
  await setCertificationFee(signers.councilOneOfThree, 0, 'rejected', 'Council with 1 of 3 signatures: set the fee');
  await setCertificationFee(signers.council, 1_000_000_001, 6, 'Council: a fee above 1 SUI');
  await setCertificationFee(signers.council, 1_500_000, 'ok', 'Council (2 of 3): set the certification fee');
  await proposeAdmin(signers.outsider, signers.outsider.address, 2, 'Any other party: propose itself as admin');
  await proposeAdmin(signers.council, signers.successorCouncil.address, 'ok', 'Council proposes a successor council');
  await acceptAdmin(signers.outsider, 3, 'Any other party accepts the admin role');
  await cancelAdminHandover(signers.council, 'ok', 'Council cancels the hand-over');
  await acceptAdmin(signers.successorCouncil, 'config::4', 'Successor, after the cancellation');
  await proposeAdmin(signers.council, signers.successorCouncil.address, 'ok', 'Council proposes the successor again');
  await acceptAdmin(signers.successorCouncil, 'ok', 'Successor council (2 of 3) accepts');
  await setCertificationFee(signers.council, 1_000_000, 2, 'Former council after the hand-over');
  const certificationAfterHandover = await certify(signers.certifierNewKey, parties.certifier, 'ok', 'Certifier, fee now goes to the successor');
  const handoverFeeCoins = createdObjectsOfType(certificationAfterHandover, '::coin::Coin<0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI>');
  const handoverFeeOwners = await Promise.all(handoverFeeCoins.map(async (coinId) => (await readObject(coinId)).owner?.AddressOwner));
  expectFact('Fees go straight to the council', 'after the hand-over the fee reaches the successor council', handoverFeeOwners.includes(signers.successorCouncil.address), JSON.stringify(handoverFeeOwners));
  await proposeAdmin(signers.successorCouncil, signers.council.address, 'ok', 'Successor council hands the role back');
  await acceptAdmin(signers.council, 'ok', 'Council accepts it back');

  // ── decommissioning ──
  await decommission(signers.outsider, parties.outsider, 21, 'Any other party, own party');
  await decommission(signers.operatorA, parties.operatorA, 'ok', 'Current operator');
  await declineAction(signers.robot, signers.operatorA, 'unit::25', "Robot's own key, after decommissioning");
  await setStatus(signers.operatorA, parties.operatorA, STATUS_ACTIVE, 'unit::25', 'Current operator, after decommissioning');
  await nominate(signers.operatorA, parties.operatorA, parties.operatorB, 'unit::25', 'Current operator, after decommissioning');
  await issuePermit(signers.certifierNewKey, parties.certifier, now, now + 86_400_000, 'unit_records::25', 'Certifier, permit for a decommissioned unit');
  await certify(signers.certifierNewKey, parties.certifier, 'ok', 'Certifier, certification of a decommissioned unit');
  await decommission(signers.operatorA, parties.operatorA, 'unit::25', 'Current operator, a second time');

  // ── what a reader sees, with a plain node and no account ──
  const unitObject = await readObject(unitId);
  const unitFields = unitObject.json;
  expectFact('Fixed fields never change', 'serial number still SN-0001', unitFields.serial_number === 'SN-0001', JSON.stringify(unitFields.serial_number));
  expectFact('Fixed fields never change', 'shipped firmware hash still the original', base64ToHex(unitFields.shipped_firmware_hash) === Buffer.from(SHIPPED_FIRMWARE).toString('hex'), String(unitFields.shipped_firmware_hash));
  expectFact('Fixed fields never change', "registered_by is still the maker's first key", unitFields.registered_by === signers.maker.address, unitFields.registered_by);
  expectFact('Fixed fields never change', 'maker is still the maker party', unitFields.maker === parties.maker, unitFields.maker);
  expectFact('Decommissioning', 'the unit is decommissioned and its robot key revoked', unitFields.decommissioned === true && unitFields.robot_key == null, JSON.stringify({ decommissioned: unitFields.decommissioned, robot_key: unitFields.robot_key }));
  const secondUnitObject = await readObject(secondUnitId);
  expectFact('Party control moves to a new key', "the unit registered after the hand-over names the maker's new key", secondUnitObject.json.registered_by === signers.makerNewKey.address, secondUnitObject.json.registered_by);

  const firmwareTableId = unitFields.firmware_history.id;
  const firmwareEntries = await listAllDynamicFields(firmwareTableId);
  expectFact('Listing without an indexer', `firmware history lists ${firmwareEntries.length} entries (shipped, maker, robot, operator, robot)`, firmwareEntries.length === 5, String(firmwareEntries.length));
  const recordsObject = await readObject(recordsId);
  const recordEntries = await listAllDynamicFields(recordsObject.json.entries.id);
  expectFact('Listing without an indexer', `the record list lists all ${recordEntries.length} entries with a plain node`, recordEntries.length === Number(recordsObject.json.entries.size) && recordEntries.length > 10, `${recordEntries.length} vs ${recordsObject.json.entries.size}`);
  const authors = await listAllDynamicFields(recordsObject.json.entries_by_author.id);
  // certifier, maker, operator A and the outsider wrote entries; operator B did not
  expectFact('Listing without an indexer', `entries are grouped by their ${authors.length} authors`, authors.length === 4, String(authors.length));
  const robotBalance = await client.core.getBalance({ owner: signers.robot.address });
  expectFact("The robot's own key needs no money", "the robot's key never held SUI", BigInt(robotBalance.balance.balance) === 0n, JSON.stringify(robotBalance.balance));

  // ── upgrade path ──
  /** Builds a copy of the package whose only change is `VERSION`. */
  const buildVersion = (versionNumber) => {
    const versionDirectory = join(workDirectory, `move-robot-v${versionNumber}`);
    cpSync(PACKAGE_DIRECTORY, versionDirectory, {
      recursive: true,
      filter: (sourcePath) => !sourcePath.startsWith(join(PACKAGE_DIRECTORY, 'build')) && !sourcePath.startsWith(join(PACKAGE_DIRECTORY, 'traces')),
    });
    const versionConfigPath = join(versionDirectory, 'sources', 'config.move');
    const configSource = readFileSync(versionConfigPath, 'utf8');
    if (!configSource.includes('const VERSION: u64 = 1;')) throw new Error('config.move no longer declares VERSION = 1; update the role check');
    writeFileSync(versionConfigPath, configSource.replace('const VERSION: u64 = 1;', `const VERSION: u64 = ${versionNumber};`));
    const versionBuild = buildPackage(versionDirectory);
    rmSync(versionDirectory, { recursive: true, force: true });
    return versionBuild;
  };
  const versionTwoBuild = buildVersion(2);
  // The upgrade goes through Config: only its current admin gets a ticket.
  const upgrade = (signer, expect, role, { build, fromPackage, throughPackage }) => check({
    action: 'Upgrade the package', role, signer, expect, gasBudget: 5_000_000_000, measureAs: 'upgrade the package (council multisig)',
    build: (transaction) => {
      const ticket = call(transaction, throughPackage, 'config', 'authorize_upgrade', [
        object(transaction, configId), transaction.pure.u8(0), bytes(transaction, build.digest),
      ]);
      const receipt = transaction.upgrade({ modules: build.modules, dependencies: build.dependencies, package: fromPackage, ticket });
      call(transaction, throughPackage, 'config', 'commit_upgrade', [object(transaction, configId), receipt]);
    },
  });
  const toVersionTwo = { build: versionTwoBuild, fromPackage: originalPackage, throughPackage: originalPackage };
  await upgrade(signers.councilOneOfThree, 'rejected', 'Council with 1 of 3 signatures', toVersionTwo);
  await upgrade(signers.councilMember, 2, 'One council member with its own key', toVersionTwo);
  await upgrade(signers.outsider, 2, 'Any other party', toVersionTwo);
  await check({
    action: 'Upgrade the package', role: 'Any other party, calling the framework directly on the cap inside Config', signer: signers.outsider, expect: 'rejected',
    build: (transaction) => transaction.moveCall({
      target: '0x2::package::authorize_upgrade',
      arguments: [object(transaction, upgradeCapId), transaction.pure.u8(0), bytes(transaction, versionTwoBuild.digest)],
    }),
  });
  const upgradeResult = await upgrade(signers.council, 'ok', 'Council (2 of 3)', toVersionTwo);
  if (upgradeResult.outcome !== 'ok') throw new Error(`Upgrade failed: ${upgradeResult.detail}`);
  const versionTwoPackage = Object.entries(upgradeResult.objectTypes).find(([, objectType]) => objectType === 'package')[0];

  const createPartyThrough = (packageId, label, expect, role) => check({
    action: 'Old versions after an upgrade', role, signer: signers.outsider, expect,
    build: (transaction) => call(transaction, packageId, 'party', 'create_party', [
      object(transaction, configId), object(transaction, directoryId), text(transaction, label), text(transaction, ''),
    ]),
  });
  const migrate = (signer, expect, role, packageId = versionTwoPackage) => check({
    action: 'Set fees, hand over admin, lock out old versions', role, signer, expect, measureAs: 'migrate (council multisig)',
    build: (transaction) => call(transaction, packageId, 'config', 'migrate', [object(transaction, configId)]),
  });
  await createPartyThrough(versionTwoPackage, 'Through v2 before migrate', 1, 'New version before migrate');
  await createPartyThrough(originalPackage, 'Through v1 before migrate', 'ok', 'Old version before migrate (no outage)');
  await migrate(signers.maker, 2, 'Maker: migrate');
  await migrate(signers.councilOneOfThree, 'rejected', 'Council with 1 of 3 signatures: migrate');
  await migrate(signers.council, 'ok', 'Council (2 of 3): migrate');
  await migrate(signers.council, 5, 'Council: migrate a second time');
  await createPartyThrough(originalPackage, 'Through v1 after migrate', 1, 'Old version after migrate');
  await setStatus(signers.makerNewKey, parties.maker, STATUS_PAUSED, 1, 'Old version after migrate, set status', originalPackage, plainUnitId);
  await createPartyThrough(versionTwoPackage, 'Through v2 after migrate', 'ok', 'New version after migrate');
  currentPackage = versionTwoPackage;
  await setStatus(signers.makerNewKey, parties.maker, STATUS_PAUSED, 'ok', 'Unit created under v1, used through v2', versionTwoPackage, plainUnitId);
  await revokePermit(signers.certifierNewKey, parties.certifier, keptPermitId, 'ok', 'Permit issued under v1, revoked through v2', versionTwoPackage);
  await revokeCertification(signers.certifierNewKey, parties.certifier, keptCertificationId, 'ok', 'Certification issued under v1, revoked through v2', versionTwoPackage);
  const configAfterUpgrade = await readObject(configId);
  expectFact('Old versions after an upgrade', 'Config.version is 2 after migrate', Number(configAfterUpgrade.json.version) === 2, String(configAfterUpgrade.json.version));

  // ── the upgrade right moves with the admin role ──
  await proposeAdmin(signers.council, signers.successorCouncil.address, 'ok', 'Council proposes the successor council (before an upgrade)');
  const versionThreeBuild = buildVersion(3);
  const toVersionThree = { build: versionThreeBuild, fromPackage: versionTwoPackage, throughPackage: versionTwoPackage };
  await upgrade(signers.successorCouncil, 2, 'Successor council, proposed but not yet accepted', toVersionThree);
  await acceptAdmin(signers.successorCouncil, 'ok', 'Successor council (2 of 3) accepts');
  await upgrade(signers.council, 2, 'Former council, after the admin hand-over', toVersionThree);
  const versionThreeResult = await upgrade(signers.successorCouncil, 'ok', 'Successor council (2 of 3), after the admin hand-over', toVersionThree);
  if (versionThreeResult.outcome !== 'ok') throw new Error(`Upgrade to v3 failed: ${versionThreeResult.detail}`);
  const versionThreePackage = Object.entries(versionThreeResult.objectTypes).find(([, objectType]) => objectType === 'package')[0];
  await migrate(signers.council, 2, 'Former council: migrate to v3', versionThreePackage);
  await migrate(signers.successorCouncil, 'ok', 'Successor council (2 of 3): migrate to v3', versionThreePackage);
  const configAfterSecondUpgrade = await readObject(configId);
  expectFact('The upgrade key follows the admin role', 'Config.version is 3 and the cap inside Config names the v3 package',
    Number(configAfterSecondUpgrade.json.version) === 3 && JSON.stringify(configAfterSecondUpgrade.json.upgrade_cap).includes(versionThreePackage),
    JSON.stringify({ version: configAfterSecondUpgrade.json.version, upgrade_cap: configAfterSecondUpgrade.json.upgrade_cap }));
  expectFact('Isolation', '~/.sui/sui_config was not touched by this run', snapshotUserSuiConfig() === userSuiConfigBefore, USER_SUI_CONFIG);
  const missingEvents = EXPECTED_EVENTS.filter((eventName) => !eventsSeen.has(eventName));
  const unknownEvents = [...eventsSeen.keys()].filter((eventName) => !EXPECTED_EVENTS.includes(eventName));
  expectFact('An event for every state change', `all ${EXPECTED_EVENTS.length} event types were emitted on chain`, missingEvents.length === 0 && unknownEvents.length === 0, `missing: ${missingEvents.join(', ')}; unknown: ${unknownEvents.join(', ')}`);
  const totalEvents = [...eventsSeen.values()].reduce((sum, count) => sum + count, 0);
  expectFact('An event for every state change', `each of the ${totalEvents} events names the address that signed`, eventSignerMismatches.length === 0, eventSignerMismatches.slice(0, 5).join('; '));
}

/** The cause of the robot-key revocation a transaction recorded, or null. */
function robotKeyRevocationCause(result) {
  const keyEvent = (result.events ?? []).find((emitted) => emitted.eventType.endsWith('::unit::RobotKeyChanged'));
  if (!keyEvent || keyEvent.json?.robot_key != null) return null;
  return Number(keyEvent.json.cause);
}

async function listAllDynamicFields(parentId) {
  const fields = [];
  let cursor = null;
  do {
    const page = await client.core.listDynamicFields({ parentId, cursor, limit: 50 });
    fields.push(...page.dynamicFields);
    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor);
  return fields;
}

// ── report ───────────────────────────────────────────────────────────────
function markdownReport() {
  const lines = [];
  lines.push('| # | Action (design section 3) | Role | Signed by | Expected | Got | |', '|---|---|---|---|---|---|---|');
  results.forEach((result, index) => {
    const signedBy = result.sponsor ? `${result.signer}, gas: ${result.sponsor}` : result.signer;
    lines.push(`| ${index + 1} | ${result.action} | ${result.role} | ${signedBy} | ${result.expected} | ${result.outcome} | ${result.passed ? 'pass' : '**FAIL**'} |`);
  });
  lines.push('', '| Call | Gas (MIST: computation + storage - rebate) |', '|---|---|');
  for (const [callName, gas] of gasByCall) lines.push(`| ${callName} | ${gas?.toLocaleString('en-US') ?? 'n/a'} |`);
  return lines.join('\n');
}

let exitCode = 1;
try {
  await main();
  const failed = results.filter((result) => !result.passed);
  console.log('\nMeasured gas (MIST, computation + storage - rebate):');
  for (const [callName, gas] of gasByCall) console.log(`  ${callName.padEnd(52)} ${gas?.toLocaleString('en-US') ?? 'n/a'}`);
  console.log(`\n${results.length - failed.length} of ${results.length} checks behaved as expected`);
  if (failed.length) {
    console.log('Mismatches:');
    for (const result of failed) console.log(`  - ${result.action} | ${result.role}: expected ${result.expected}, got ${result.outcome} ${result.detail ?? ''}`);
  }
  exitCode = failed.length ? 1 : 0;
} catch (error) {
  console.error(`Role check stopped: ${error.stack ?? error.message}`);
  exitCode = 1;
} finally {
  if (RESULTS_PATH) writeFileSync(RESULTS_PATH, JSON.stringify({ results, gas: Object.fromEntries(gasByCall) }, null, 2));
  if (MARKDOWN_PATH) writeFileSync(MARKDOWN_PATH, markdownReport());
  if (KEEP_NETWORK) console.log(`--keep-network: the local network is still running on ${RPC_URL} (work directory ${workDirectory})`);
  else stopNetwork();
}
process.exit(exitCode);
