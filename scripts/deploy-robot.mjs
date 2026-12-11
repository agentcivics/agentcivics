#!/usr/bin/env node
/**
 * Publish, take control of, upgrade and hand over the robot package
 * (`move-robot/`) from a council: a Sui multisig whose members sign on
 * separate machines. No step ever needs two members' keys on one machine,
 * and this tool never reads, prints, logs or writes a private key: signing
 * is done by `sui keytool sign`, with the member's own key directory.
 *
 * The procedure for people is docs/runbooks/robot-package-council.md. In short:
 *
 *   1. One member PREPARES a step. The tool builds the transaction and writes
 *      its bytes, with what it claims to do, to an envelope file. It prints the
 *      transaction digest; the preparer announces that digest to the council.
 *   2. Each member INSPECTS and SIGNS on their own machine. The tool rebuilds
 *      the same transaction from that member's own files: their copy of the
 *      council, their own deployment record (read from the chain), their own
 *      build of the package from their checkout, and the arguments the member
 *      types themselves. Any byte of difference refuses. The member also
 *      types the announced digest; a different digest refuses. Only then does
 *      `sui keytool sign` sign, and the tool writes a signature file.
 *   3. Anyone EXECUTES: the tool checks every signature against the bytes and
 *      the council, refuses below the threshold, combines and submits.
 *
 * Signed bytes name the chain they are for (a `ValidDuring` expiration with
 * the chain identifier, checked by the validators) and expire after the next
 * epoch, so they cannot be replayed on another network or kept for later.
 *
 * Commands:
 *   council-address --threshold N --member <public key> ... [--weight W ...] --out <council.json>
 *   my-key --address <your address>
 *   prepare <step> --network <name> --council <council.json> [--deployment <file>] --out <envelope.json> [step options]
 *   inspect <envelope.json> --network <name> --council <council.json> [--deployment <file>] [step options]
 *   sign <envelope.json> --network <name> --council <council.json> [--deployment <file>] --address <your address>
 *        --approve <announced transaction digest> --out <signature.json> [step options]
 *   execute <envelope.json> --network <name> --council <council.json> [--deployment <file>] --signature <file> ...
 *   verify --network <name> --council <council.json> --deployment <file> [--from-publish <transaction digest>]
 *
 * Steps: publish, deposit, upgrade, migrate, propose-admin, cancel-admin,
 *        accept-admin, set-fee.
 * Step options: set-fee --kind certification|permit --mist <amount>;
 *               propose-admin --to-council <council.json of the next council>;
 *               deposit [--upgrade-cap <id>] (default: the cap the publish created).
 *
 * Common options: --rpc <url> (required for localnet, loopback only),
 *                 --package-dir <dir> (localnet only; default move-robot/).
 *
 * Guards:
 *   - mainnet is refused outright, whatever --rpc answers;
 *   - --network has no default and is never read from the environment or
 *     from `sui client active-env`;
 *   - on testnet or devnet: the checkout must be clean, and for publish and
 *     upgrade the role check must have passed on this exact commit in CI
 *     (a push or manual run of the robot workflow, not a pull-request run,
 *     which tests a merge commit instead of this one);
 *   - the council must be a multisig in which no single key reaches the
 *     threshold;
 *   - every step but publish, deposit, verify and migrate needs a passing
 *     verify of the current on-chain state, recorded in the deployment file
 *     and checked again live;
 *   - the loose upgrade key is only ever used by the deposit;
 *   - nothing is written inside the repository, except
 *     move-robot/deployments.<network>.json, and only on a public network
 *     after verify has passed.
 *
 * Exit codes: 0 done, 2 refused by the tool (nothing sent), 3 failed on chain,
 * 1 unexpected error.
 */

import { SuiGrpcClient } from '@mysten/sui/grpc';
import { MultiSigPublicKey } from '@mysten/sui/multisig';
import { Transaction, TransactionDataBuilder } from '@mysten/sui/transactions';
import { publicKeyFromSuiBytes, verifyTransactionSignature } from '@mysten/sui/verify';
import { bcs } from '@mysten/sui/bcs';
import { fromBase58, fromBase64, toBase64, toHex, normalizeSuiAddress } from '@mysten/sui/utils';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frozenFunctionProblems } from './check-robot-upgrade-rules.mjs';

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_PACKAGE_DIRECTORY = join(REPOSITORY_ROOT, 'move-robot');
const GITHUB_REPOSITORY = 'agentcivics/agentcivics';
const ROBOT_WORKFLOW_FILE = 'robot-contracts.yml';
const ROLE_CHECK_STEP_NAME = 'Role check on a throwaway local network';

const ENVELOPE_FORMAT = 'agentcivics-robot-envelope/1';
const SIGNATURE_FORMAT = 'agentcivics-robot-signature/1';
const COUNCIL_FORMAT = 'agentcivics-robot-council/1';
const DEPLOYMENT_FORMAT = 'agentcivics-robot-deployment/1';

/** Chain identifiers (base58 of the genesis checkpoint digest). */
const MAINNET_CHAIN_IDENTIFIER = '4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S';
const TESTNET_CHAIN_IDENTIFIER = '69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD';

const NETWORKS = {
  localnet: { isPublic: false, defaultRpc: null },
  devnet: { isPublic: true, defaultRpc: 'https://fullnode.devnet.sui.io:443' },
  testnet: { isPublic: true, defaultRpc: 'https://fullnode.testnet.sui.io:443', chainIdentifier: TESTNET_CHAIN_IDENTIFIER },
};

const STEPS = ['publish', 'deposit', 'upgrade', 'migrate', 'propose-admin', 'cancel-admin', 'accept-admin', 'set-fee'];
/** Steps that put code on chain: on a public network they need the role check on this commit. */
const STEPS_WITH_CODE = new Set(['publish', 'upgrade']);

const PUBLISH_GAS_BUDGET = 5_000_000_000n;
const ORDINARY_GAS_BUDGET = 200_000_000n;
/** The upgrade policy the package keeps: 0 = compatible (Sui's default). */
const UPGRADE_POLICY_COMPATIBLE = 0;
/** Signed bytes are valid in the epoch they were prepared in and the next one. */
const VALID_EPOCHS_AFTER_CURRENT = 1n;
/** No fee may exceed 1 SUI (config.move, MAX_FEE_MIST). */
const MAX_FEE_MIST = 1_000_000_000n;

// ── refusals and output ──────────────────────────────────────────────────

class Refusal extends Error {}
class ChainFailure extends Error {}

function refuse(reason) {
  throw new Refusal(reason);
}

const say = (line = '') => console.log(line);

// ── command line ─────────────────────────────────────────────────────────

const REPEATABLE_OPTIONS = new Set(['--member', '--weight', '--signature']);

function parseCommandLine(argumentList) {
  const positional = [];
  const options = new Map();
  for (let index = 0; index < argumentList.length; index += 1) {
    const argument = argumentList[index];
    if (!argument.startsWith('--')) {
      positional.push(argument);
      continue;
    }
    const [name, inlineValue] = argument.includes('=') ? [argument.slice(0, argument.indexOf('=')), argument.slice(argument.indexOf('=') + 1)] : [argument, undefined];
    const value = inlineValue ?? argumentList[index + 1];
    if (inlineValue === undefined) index += 1;
    if (value === undefined || (inlineValue === undefined && value.startsWith('--'))) refuse(`${name} needs a value`);
    if (REPEATABLE_OPTIONS.has(name)) options.set(name, [...(options.get(name) ?? []), value]);
    else if (options.has(name)) refuse(`${name} was given twice`);
    else options.set(name, value);
  }
  return { positional, options };
}

function requiredOption(options, name, purpose) {
  const value = options.get(name);
  if (value === undefined) refuse(`${name} is required: ${purpose}`);
  return value;
}

// ── files ────────────────────────────────────────────────────────────────

/** True when `path` is inside the repository checkout. */
function isInsideRepository(path) {
  const absolutePath = resolve(path);
  let existingAncestor = absolutePath;
  while (!existsSync(existingAncestor)) existingAncestor = dirname(existingAncestor);
  const realAncestor = realpathSync(existingAncestor);
  const realPath = join(realAncestor, relative(existingAncestor, absolutePath));
  const relativeToRepository = relative(realpathSync(REPOSITORY_ROOT), realPath);
  return relativeToRepository === '' || (!relativeToRepository.startsWith('..') && !isAbsolute(relativeToRepository));
}

/** Refuses an output path before any work is done. */
function assertOutputPath(path, { overwrite = false } = {}) {
  if (isInsideRepository(path)) {
    refuse(`${path} is inside the repository. Envelopes, signatures, council and deployment files belong in the council's own folder, outside the checkout; the only file this tool writes in the repository is move-robot/deployments.<network>.json, after verify passes on a public network.`);
  }
  if (!overwrite && existsSync(path)) refuse(`${path} already exists; choose another name rather than overwrite it.`);
}

/** Every file the tool writes goes through here: never inside the repository. */
function writeOutsideRepository(path, content, { overwrite = false } = {}) {
  if (isInsideRepository(path)) {
    refuse(`${path} is inside the repository. Envelopes, signatures, council and deployment files belong in the council's own folder, outside the checkout; the only file this tool writes in the repository is move-robot/deployments.<network>.json, after verify passes on a public network.`);
  }
  if (!overwrite && existsSync(path)) refuse(`${path} already exists; choose another name rather than overwrite it.`);
  mkdirSync(dirname(resolve(path)), { recursive: true });
  writeFileSync(path, `${JSON.stringify(content, null, 2)}\n`);
}

function readJsonFile(path, expectedFormat, label) {
  if (!existsSync(path)) refuse(`${label} ${path} does not exist`);
  let content;
  try {
    content = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    refuse(`${label} ${path} is not valid JSON: ${error.message}`);
  }
  if (content.format !== expectedFormat) refuse(`${label} ${path} is not a ${expectedFormat} file (format: ${content.format})`);
  return content;
}

// ── council ──────────────────────────────────────────────────────────────

/**
 * A council is a Sui multisig. It must need at least two keys: the tool
 * refuses a single-key address, a threshold of 1, or any member whose weight
 * alone reaches the threshold.
 */
function councilFromMembers(memberPublicKeys, weights, threshold) {
  if (!Number.isInteger(threshold) || threshold < 2) refuse(`The council threshold must be at least 2, got ${threshold}. A single key cannot publish or control the robot package.`);
  if (memberPublicKeys.length < 2) refuse('A council needs at least two members.');
  if (new Set(memberPublicKeys).size !== memberPublicKeys.length) refuse('The same public key is listed twice.');
  const memberWeights = weights.length ? weights.map(Number) : memberPublicKeys.map(() => 1);
  if (memberWeights.length !== memberPublicKeys.length) refuse('Give one --weight per --member, or none (every weight is then 1).');
  memberWeights.forEach((weight, index) => {
    if (!Number.isInteger(weight) || weight < 1) refuse(`Weight ${weight} of member ${index + 1} is not a positive whole number.`);
    if (weight >= threshold) refuse(`Member ${index + 1} has weight ${weight}, which reaches the threshold ${threshold} alone: that is a single-key address in disguise.`);
  });
  if (memberWeights.reduce((sum, weight) => sum + weight, 0) < threshold) refuse('The members together cannot reach the threshold.');
  const members = memberPublicKeys.map((publicKeyBase64, index) => {
    let publicKey;
    try {
      publicKey = publicKeyFromSuiBytes(publicKeyBase64);
    } catch (error) {
      refuse(`Member ${index + 1}: ${publicKeyBase64} is not a Sui public key (flag byte + key, base64, as \`sui keytool list\` prints it): ${error.message}`);
    }
    return { publicKey: publicKeyBase64, weight: memberWeights[index], address: publicKey.toSuiAddress() };
  });
  const multisigPublicKey = multisigOf(members, threshold);
  return { format: COUNCIL_FORMAT, address: multisigPublicKey.toSuiAddress(), threshold, members };
}

function multisigOf(members, threshold) {
  return MultiSigPublicKey.fromPublicKeys({
    threshold,
    publicKeys: members.map((member) => ({ publicKey: publicKeyFromSuiBytes(member.publicKey), weight: member.weight })),
  });
}

/** Reads a council file and recomputes its address: a file whose address does not follow from its keys is refused. */
function loadCouncil(path) {
  const stored = readJsonFile(path, COUNCIL_FORMAT, 'Council file');
  const recomputed = councilFromMembers(stored.members.map((member) => member.publicKey), stored.members.map((member) => member.weight), stored.threshold);
  if (recomputed.address !== stored.address) refuse(`Council file ${path} says ${stored.address}, but its keys and threshold give ${recomputed.address}. Do not use this file.`);
  return recomputed;
}

function describeCouncil(council) {
  return `${council.address} (multisig, ${council.threshold} of ${council.members.reduce((sum, member) => sum + member.weight, 0)}: ${council.members.map((member) => `${member.address.slice(0, 10)}…×${member.weight}`).join(', ')})`;
}

// ── network ──────────────────────────────────────────────────────────────

/**
 * The network must be named on the command line. mainnet is refused before
 * anything else, and so is any node that answers with mainnet's chain.
 */
async function openNetwork(options, { needsRoleCheck = false } = {}) {
  const networkName = options.get('--network');
  if (networkName === undefined) refuse('--network is required. This tool never takes the network from `sui client active-env` or from the environment.');
  if (networkName === 'mainnet') refuse('mainnet is refused outright. The robot package is not ready for mainnet (see design section 14: outside audit, real council, restricted upgrade policy).');
  const network = NETWORKS[networkName];
  if (!network) refuse(`Unknown network "${networkName}". Use localnet, devnet or testnet.`);
  // The public-network gates run before any node is contacted.
  const gates = network.isPublic ? publicNetworkGates({ needsRoleCheck }) : null;
  const rpcUrl = options.get('--rpc') ?? network.defaultRpc;
  if (!rpcUrl) refuse(`--rpc is required for ${networkName} (for example http://127.0.0.1:9000).`);
  if (!network.isPublic) {
    const hostName = new URL(rpcUrl).hostname;
    if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(hostName)) refuse(`A localnet RPC must be on this machine (127.0.0.1); got ${hostName}.`);
  }
  const client = new SuiGrpcClient({ network: networkName, baseUrl: rpcUrl });
  const { chainIdentifier } = await client.core.getChainIdentifier();
  if (chainIdentifier === MAINNET_CHAIN_IDENTIFIER) refuse(`${rpcUrl} answers with mainnet's chain. Refused.`);
  if (network.chainIdentifier && chainIdentifier !== network.chainIdentifier) refuse(`${rpcUrl} answers with chain ${chainIdentifier}, which is not ${networkName}.`);
  if (!network.isPublic && chainIdentifier === TESTNET_CHAIN_IDENTIFIER) refuse(`${rpcUrl} answers with testnet's chain but --network says ${networkName}.`);
  if (networkName === 'devnet' && chainIdentifier === TESTNET_CHAIN_IDENTIFIER) refuse(`${rpcUrl} answers with testnet's chain but --network says devnet.`);
  return { name: networkName, isPublic: network.isPublic, rpcUrl, client, chainIdentifier, gates };
}

async function currentEpoch(client) {
  const { systemState } = await client.core.getCurrentSystemState();
  return BigInt(systemState.epoch);
}

// ── public-network gates ─────────────────────────────────────────────────

function git(argumentsList) {
  return execFileSync('git', argumentsList, { cwd: REPOSITORY_ROOT, encoding: 'utf8' }).trim();
}

/** On a public network: a clean checkout, and the package taken from it. */
function requireCleanCheckout() {
  const changes = git(['status', '--porcelain', '--', 'move-robot', 'scripts', 'package.json', 'package-lock.json']);
  if (changes) refuse(`The checkout has uncommitted changes, so no commit describes what would be published:\n${changes}`);
  return git(['rev-parse', 'HEAD']);
}

/**
 * Code goes on a public network only from a commit that is on main, so it
 * went through review. A manual CI run can be started on any branch, so the
 * role-check evidence alone would not show that.
 */
function requireCommitOnMain(commit) {
  try {
    execFileSync('git', ['fetch', '--quiet', 'origin', 'main'], { cwd: REPOSITORY_ROOT, stdio: 'ignore' });
  } catch {
    refuse('Could not fetch origin/main to check that this commit was merged. A publish or upgrade on a public network is refused without that check.');
  }
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', commit, 'origin/main'], { cwd: REPOSITORY_ROOT, stdio: 'ignore' });
  } catch {
    refuse(`Commit ${commit} is not on origin/main. Only reviewed, merged code is published or upgraded on a public network.`);
  }
}

/**
 * Design section 14: publish only what the role check passed on. The
 * evidence is a successful run of the robot workflow in GitHub Actions on
 * this exact commit, triggered by a push or by hand. A pull-request run is
 * not accepted: it tests the merge of the branch into main, not this commit.
 * The role-check step itself must have succeeded, not been skipped.
 */
function requireRoleCheckEvidence(commit) {
  let runs;
  try {
    runs = JSON.parse(execFileSync('gh', ['api', `repos/${GITHUB_REPOSITORY}/actions/workflows/${ROBOT_WORKFLOW_FILE}/runs?head_sha=${commit}&status=success&per_page=50`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  } catch (error) {
    refuse(`Could not ask GitHub whether the role check passed on ${commit} (${(error.stderr || error.message || '').toString().trim().split('\n')[0]}). Without that evidence a public network is refused. Install and log in to the GitHub CLI (gh), or run the robot workflow on this commit by hand first.`);
  }
  for (const run of runs.workflow_runs ?? []) {
    if (run.head_sha !== commit || !['push', 'workflow_dispatch'].includes(run.event)) continue;
    const jobs = JSON.parse(execFileSync('gh', ['api', `repos/${GITHUB_REPOSITORY}/actions/runs/${run.id}/jobs`], { encoding: 'utf8' }));
    const roleCheckPassed = (jobs.jobs ?? []).some((job) => job.conclusion === 'success'
      && (job.steps ?? []).some((step) => step.name === ROLE_CHECK_STEP_NAME && step.conclusion === 'success'));
    if (roleCheckPassed) return run.html_url;
  }
  refuse(`No successful role check on commit ${commit}: the robot workflow has no push or manual run on this commit whose "${ROLE_CHECK_STEP_NAME}" step succeeded. Run it with: gh workflow run ${ROBOT_WORKFLOW_FILE} --ref <branch at this commit>, wait for it to pass, and try again.`);
}

/** The commit and role-check evidence a public-network step stands on. */
function publicNetworkGates({ needsRoleCheck }) {
  const commit = requireCleanCheckout();
  if (needsRoleCheck) requireCommitOnMain(commit);
  const roleCheckRun = needsRoleCheck ? requireRoleCheckEvidence(commit) : null;
  return { commit, roleCheckRun };
}

// ── building the package ─────────────────────────────────────────────────

function packageDirectoryFor(network, options) {
  const requested = options.get('--package-dir');
  if (!requested) return DEFAULT_PACKAGE_DIRECTORY;
  if (network.isPublic) refuse('--package-dir is for local rehearsals only. On a public network the package is always move-robot/ at the checked-out commit.');
  return resolve(requested);
}

/** VERSION as declared in sources/config.move. */
function declaredVersion(packageDirectory) {
  const configSource = readFileSync(join(packageDirectory, 'sources', 'config.move'), 'utf8');
  const match = configSource.match(/^const VERSION: u64 = (\d+);/m);
  if (!match) refuse(`${packageDirectory}/sources/config.move declares no VERSION constant`);
  return Number(match[1]);
}

/**
 * Builds a copy of the package in a temporary directory, so nothing is
 * written into the checkout, with a throwaway client configuration that
 * holds no key. Returns the modules, dependencies and digest that publish
 * and upgrade use.
 */
function buildPackage(packageDirectory, rpcUrl) {
  const scratchDirectory = mkdtempSync(join(tmpdir(), 'agentcivics-robot-build-'));
  try {
    const copiedPackage = join(scratchDirectory, 'package');
    cpSync(packageDirectory, copiedPackage, {
      recursive: true,
      filter: (sourcePath) => !['build', 'traces', '.coverage_map.mvcov', '.trace'].some((ignored) => sourcePath === join(packageDirectory, ignored)),
    });
    const configDirectory = join(scratchDirectory, 'sui-config');
    mkdirSync(configDirectory);
    writeFileSync(join(configDirectory, 'sui.keystore'), '[]');
    writeFileSync(join(configDirectory, 'client.yaml'), [
      '---', 'keystore:', `  File: ${join(configDirectory, 'sui.keystore')}`, 'envs:', '  - alias: build',
      `    rpc: "${rpcUrl}"`, '    ws: ~', '    basic_auth: ~', 'active_env: build', 'active_address: ~', '',
    ].join('\n'));
    let output;
    try {
      output = execFileSync('sui', ['move', 'build', '--build-env', 'testnet', '--dump-bytecode-as-base64', '--path', copiedPackage], {
        encoding: 'utf8',
        env: { ...process.env, SUI_CONFIG_DIR: configDirectory },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      refuse(`The package in ${packageDirectory} does not build: ${(error.stderr || error.message).toString().trim().split('\n').slice(-5).join(' ')}`);
    }
    const built = JSON.parse(output.slice(output.indexOf('{')));
    return {
      modules: built.modules,
      dependencies: built.dependencies.map((dependency) => normalizeSuiAddress(dependency)),
      digest: Uint8Array.from(built.digest),
      digestHex: toHex(Uint8Array.from(built.digest)),
      version: declaredVersion(packageDirectory),
    };
  } finally {
    rmSync(scratchDirectory, { recursive: true, force: true });
  }
}

function suiVersion() {
  try {
    return execFileSync('sui', ['--version'], { encoding: 'utf8' }).trim();
  } catch {
    refuse('The `sui` command is not installed or not on PATH.');
  }
}

// ── chain reads ──────────────────────────────────────────────────────────

async function readObject(client, objectId, include = { json: true }) {
  try {
    const { object } = await client.core.getObject({ objectId, include });
    return object;
  } catch {
    return null;
  }
}

async function readTransaction(client, digest) {
  const response = await client.core.getTransaction({ digest, include: { effects: true, objectTypes: true, bcs: true } });
  return response.Transaction ?? response.FailedTransaction;
}

/** The modules and dependencies a publish or upgrade transaction put on chain. */
function codeOfTransaction(executedTransaction) {
  const transactionData = Transaction.from(executedTransaction.bcs).getData();
  const command = transactionData.commands.find((candidate) => candidate.$kind === 'Publish' || candidate.$kind === 'Upgrade');
  if (!command) return null;
  const body = command.Publish ?? command.Upgrade;
  return { modules: body.modules, dependencies: body.dependencies.map((dependency) => normalizeSuiAddress(dependency)) };
}

const isUpgradeCapType = (objectType) => /^0x0*2::package::UpgradeCap$/.test(objectType ?? '');

function sameCode(left, right) {
  return left.modules.length === right.modules.length
    && [...left.modules].sort().every((module, index) => module === [...right.modules].sort()[index])
    && [...left.dependencies].sort().join() === [...right.dependencies].sort().join();
}

function createdObjects(executedTransaction) {
  const createdIds = new Set((executedTransaction.effects?.changedObjects ?? []).filter((change) => change.idOperation === 'Created').map((change) => change.objectId));
  return Object.entries(executedTransaction.objectTypes ?? {}).filter(([objectId]) => createdIds.has(objectId));
}

/** The fields of Config, as the node renders them. */
function configFields(configObject) {
  const fields = configObject.json;
  const upgradeCap = fields.upgrade_cap ?? null;
  return {
    version: Number(fields.version),
    admin: normalizeSuiAddress(fields.admin),
    pendingAdmin: fields.pending_admin ? normalizeSuiAddress(fields.pending_admin) : null,
    certificationFee: BigInt(fields.certification_fee),
    permitFee: BigInt(fields.permit_fee),
    upgradeCap: upgradeCap && {
      id: normalizeSuiAddress(typeof upgradeCap.id === 'string' ? upgradeCap.id : upgradeCap.id.id),
      package: normalizeSuiAddress(upgradeCap.package),
      version: Number(upgradeCap.version),
      policy: Number(upgradeCap.policy),
    },
  };
}

// ── deployment record ────────────────────────────────────────────────────

/**
 * The deployment file is each member's own record of what was published,
 * built from the chain (from the publish transaction's digest), never copied
 * from another member. `verified` names the exact on-chain state the last
 * passing verify saw; any later change of package, admin or version clears it.
 */
function loadDeployment(path, network) {
  const deployment = readJsonFile(path, DEPLOYMENT_FORMAT, 'Deployment file');
  if (deployment.network !== network.name) refuse(`Deployment file ${path} is for ${deployment.network}, not ${network.name}.`);
  if (deployment.chainIdentifier !== network.chainIdentifier) {
    refuse(`Deployment file ${path} is for chain ${deployment.chainIdentifier}, but ${network.rpcUrl} answers with chain ${network.chainIdentifier}. This record belongs to another network, or the network was reset.`);
  }
  return deployment;
}

/** What a verify must have seen for later steps to trust it. */
const stateKey = (config) => `${config.upgradeCap?.package ?? 'no upgrade key'}|${config.admin}|${config.version}`;

/** Reads the publish transaction and builds a fresh deployment record from it. */
async function deploymentFromPublish(network, publishDigest) {
  let publishTransaction;
  try {
    publishTransaction = await readTransaction(network.client, publishDigest);
  } catch (error) {
    refuse(`Transaction ${publishDigest} is not on ${network.name} (${error.message}).`);
  }
  if (!publishTransaction.status.success) refuse(`Transaction ${publishDigest} failed on chain; it published nothing.`);
  const created = createdObjects(publishTransaction);
  const [originalPackage] = created.find(([, objectType]) => objectType === 'package') ?? [];
  if (!originalPackage) refuse(`Transaction ${publishDigest} published no package.`);
  const findCreated = (typeSuffix) => {
    const matches = created.filter(([, objectType]) => objectType.endsWith(typeSuffix));
    if (matches.length !== 1) refuse(`Transaction ${publishDigest} did not create exactly one ${typeSuffix}; it is not a publish of the robot package.`);
    return normalizeSuiAddress(matches[0][0]);
  };
  const configId = findCreated('::config::Config');
  const configObject = await readObject(network.client, configId);
  if (configObject?.type !== `${normalizeSuiAddress(originalPackage)}::config::Config`) refuse(`The Config created by ${publishDigest} is not of the published package's type.`);
  return {
    format: DEPLOYMENT_FORMAT,
    network: network.name,
    chainIdentifier: network.chainIdentifier,
    publishTransaction: publishDigest,
    originalPackage: normalizeSuiAddress(originalPackage),
    configId,
    directoryId: findCreated('::party::Directory'),
    upgradeCapId: findCreated('::package::UpgradeCap'),
    latestPackage: normalizeSuiAddress(originalPackage),
    verified: null,
  };
}

/**
 * Reads the chain and checks, in order, everything the council relies on.
 * Each check is { name, passed, detail }. `packageBuild` is this member's own
 * build of the checked-out commit.
 */
async function deploymentChecks(network, deployment, council, packageBuild) {
  const checks = [];
  const check = (name, passed, detail) => {
    checks.push({ name, passed: Boolean(passed), detail });
    return Boolean(passed);
  };
  const configObject = await readObject(network.client, deployment.configId);
  if (!check('Config exists and belongs to this package', configObject?.type === `${deployment.originalPackage}::config::Config`, `${deployment.configId}: ${configObject?.type ?? 'not found'}`)) return { checks };
  const config = configFields(configObject);
  check("Config's admin is this council", config.admin === council.address, `admin ${config.admin}; council ${council.address}`);
  const capHeld = check('Config holds an upgrade key', config.upgradeCap !== null,
    config.upgradeCap ? `upgrade key ${config.upgradeCap.id}` : 'no upgrade key deposited yet: the registry refuses every write until the deposit');
  if (capHeld) {
    check("The upgrade key in Config is this package's own, created by its publish", config.upgradeCap.id === deployment.upgradeCapId,
      `held ${config.upgradeCap.id}; the publish created ${deployment.upgradeCapId}`);
    check('The upgrade key names the latest package this record knows', config.upgradeCap.package === deployment.latestPackage,
      `key names ${config.upgradeCap.package}; record says ${deployment.latestPackage}`);
    check('The upgrade policy is still "compatible"', config.upgradeCap.policy === UPGRADE_POLICY_COMPATIBLE, `policy ${config.upgradeCap.policy}`);
  }
  const latestPackageObject = await readObject(network.client, deployment.latestPackage, { previousTransaction: true });
  if (check('The latest package exists on chain', latestPackageObject?.type === 'package', `${deployment.latestPackage}: ${latestPackageObject?.type ?? 'not found'}`)) {
    const creatingTransaction = await readTransaction(network.client, latestPackageObject.previousTransaction);
    const onChainCode = codeOfTransaction(creatingTransaction);
    check('The latest package is the one built from this checkout', onChainCode && sameCode(onChainCode, packageBuild),
      `${onChainCode ? `${onChainCode.modules.length} modules on chain` : 'no code found'}; this checkout builds digest ${packageBuild.digestHex} (VERSION ${packageBuild.version})`);
  }
  check("Config's version is this checkout's VERSION (migrate has run)", config.version === packageBuild.version,
    config.version < packageBuild.version ? `Config is at version ${config.version}, the package at ${packageBuild.version}: run migrate` : `Config ${config.version}, VERSION ${packageBuild.version}`);
  return { checks, config };
}

function printChecks(checks) {
  for (const { name, passed, detail } of checks) say(`  ${passed ? 'pass' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

/**
 * Migrate is allowed in exactly one state: right after an upgrade, when
 * everything verify checks passes except that Config is still at the older
 * version. The code check runs against this member's build of the new commit.
 */
async function requireMigratePending(network, deployment, council, packageBuild) {
  const { checks, config } = await deploymentChecks(network, deployment, council, packageBuild);
  const failed = checks.filter((check) => !check.passed);
  const onlyMigratePending = failed.length === 1 && failed[0].name.startsWith("Config's version") && config && config.version < packageBuild.version;
  if (!onlyMigratePending) {
    printChecks(checks);
    refuse(failed.length === 0
      ? "Nothing to migrate: Config is already at this checkout's VERSION."
      : `Migrate is only for the state right after an upgrade, and something else does not check out: ${failed.map((check) => `${check.name} (${check.detail})`).join('; ')}.`);
  }
  return config;
}

/**
 * Every other step after the deposit stands on a verify that passed on the
 * exact current state, recorded in this member's deployment file. The chain
 * is read again now: the admin, the upgrade key and the package it names
 * must be unchanged since that verify (packages are immutable, so an
 * unchanged package ID means unchanged code). Says why when it refuses.
 */
async function requireVerified(network, deployment, council) {
  if (!deployment.verified) {
    refuse('Verify has not passed for this deployment file. Run `verify` yourself first, on your own machine, and read its result; every step except publish, deposit and migrate is refused until it passes.');
  }
  const configObject = await readObject(network.client, deployment.configId);
  if (configObject?.type !== `${deployment.originalPackage}::config::Config`) refuse(`Config ${deployment.configId} is not on this network.`);
  const config = configFields(configObject);
  const problems = [];
  if (config.admin !== council.address) problems.push(`Config's admin is ${config.admin}, not the council ${council.address}`);
  if (!config.upgradeCap) problems.push('Config holds no upgrade key');
  else {
    if (config.upgradeCap.id !== deployment.upgradeCapId) problems.push(`Config holds upgrade key ${config.upgradeCap.id}, not ${deployment.upgradeCapId}`);
    if (config.upgradeCap.package !== deployment.latestPackage) problems.push(`the upgrade key names ${config.upgradeCap.package}, not ${deployment.latestPackage}`);
  }
  if (stateKey(config) !== deployment.verified.stateKey) problems.push(`the chain changed since your last verify (now ${stateKey(config)}; verified ${deployment.verified.stateKey})`);
  if (problems.length) refuse(`Verify does not hold on the current state, so this step is refused: ${problems.join('; ')}. Run verify again.`);
  return config;
}

// ── transactions for each step ───────────────────────────────────────────

/**
 * The transaction for one step, built from the caller's own data. The
 * preparer and every signer run this same function, each with their own
 * files, build and typed arguments; the bytes must then be identical.
 */
function buildStepTransaction(step, { council, deployment, packageBuild, stepArguments }) {
  const transaction = new Transaction();
  const configCall = (packageId, functionName, extraArguments = []) => transaction.moveCall({
    target: `${packageId}::config::${functionName}`,
    arguments: [transaction.object(deployment.configId), ...extraArguments],
  });
  switch (step) {
    case 'publish': {
      const [upgradeCap] = transaction.publish({ modules: packageBuild.modules, dependencies: packageBuild.dependencies });
      // The loose upgrade key goes to the council itself, and to nobody else.
      transaction.transferObjects([upgradeCap], council.address);
      break;
    }
    case 'deposit':
      transaction.moveCall({
        target: `${deployment.originalPackage}::config::deposit_upgrade_cap`,
        arguments: [transaction.object(deployment.configId), transaction.object(stepArguments.upgradeCapId)],
      });
      break;
    case 'upgrade': {
      const ticket = configCall(deployment.latestPackage, 'authorize_upgrade', [
        transaction.pure.u8(UPGRADE_POLICY_COMPATIBLE), transaction.pure.vector('u8', Array.from(packageBuild.digest)),
      ]);
      const receipt = transaction.upgrade({ modules: packageBuild.modules, dependencies: packageBuild.dependencies, package: deployment.latestPackage, ticket });
      configCall(deployment.latestPackage, 'commit_upgrade', [receipt]);
      break;
    }
    case 'migrate':
      configCall(deployment.latestPackage, 'migrate');
      break;
    case 'propose-admin':
      configCall(deployment.latestPackage, 'propose_admin', [transaction.pure.address(stepArguments.nextCouncilAddress)]);
      break;
    case 'cancel-admin':
      configCall(deployment.latestPackage, 'cancel_admin_handover');
      break;
    case 'accept-admin':
      configCall(deployment.latestPackage, 'accept_admin');
      break;
    case 'set-fee':
      configCall(deployment.latestPackage, stepArguments.feeKind === 'certification' ? 'set_certification_fee' : 'set_permit_fee', [transaction.pure.u64(stepArguments.feeMist)]);
      break;
    default:
      refuse(`Unknown step ${step}`);
  }
  return transaction;
}

/** The step's arguments, as this caller typed them. */
function stepArgumentsFrom(step, options, deployment) {
  if (step === 'set-fee') {
    const feeKind = requiredOption(options, '--kind', 'which fee: certification or permit');
    if (!['certification', 'permit'].includes(feeKind)) refuse('--kind must be certification or permit');
    const feeText = requiredOption(options, '--mist', 'the new fee in MIST (1 SUI = 1,000,000,000 MIST)');
    if (!/^\d+$/.test(feeText)) refuse('--mist must be a whole number of MIST');
    const feeMist = BigInt(feeText);
    if (feeMist > MAX_FEE_MIST) refuse(`The contract refuses fees above ${MAX_FEE_MIST} MIST (1 SUI).`);
    return { feeKind, feeMist: feeMist.toString() };
  }
  if (step === 'propose-admin') {
    const nextCouncil = loadCouncil(requiredOption(options, '--to-council', 'the council file of the next council (a multisig; a single address is refused)'));
    return { nextCouncilAddress: nextCouncil.address, nextCouncil };
  }
  if (step === 'deposit') {
    return { upgradeCapId: normalizeSuiAddress(options.get('--upgrade-cap') ?? deployment.upgradeCapId) };
  }
  return {};
}

/** Plain words for what a step does, for the person about to sign it. */
function plainWordsFor(step, { network, council, deployment, packageBuild, stepArguments }) {
  const lines = [`Network: ${network.name} (chain ${network.chainIdentifier})`, `Signed by: the council ${describeCouncil(council)}`];
  switch (step) {
    case 'publish':
      lines.push('Publishes the robot package (move-robot) as a NEW package.',
        `Package digest: ${packageBuild.digestHex} (VERSION ${packageBuild.version}, ${packageBuild.modules.length} modules). Build the same commit and compare.`,
        "Sends the package's upgrade key to the council's own address, and nowhere else.",
        'The registry stays closed until the deposit, which must be the council\'s very next transaction.');
      break;
    case 'deposit':
      lines.push(`Calls ${deployment.originalPackage}::config::deposit_upgrade_cap`,
        `Puts the upgrade key ${stepArguments.upgradeCapId} into Config ${deployment.configId}. After this, only the council's admin role can use it.`);
      break;
    case 'upgrade':
      lines.push(`Upgrades package ${deployment.latestPackage} through Config ${deployment.configId}: authorize_upgrade, upgrade, commit_upgrade.`,
        `New package digest: ${packageBuild.digestHex} (VERSION ${packageBuild.version}, ${packageBuild.modules.length} modules). Build the same commit and compare.`,
        'Policy: compatible. After it, the council must run migrate to lock out older versions.');
      break;
    case 'migrate':
      lines.push(`Calls ${deployment.latestPackage}::config::migrate on Config ${deployment.configId}: moves Config to VERSION ${packageBuild.version}; every older package version is locked out.`);
      break;
    case 'propose-admin':
      lines.push(`Calls ${deployment.latestPackage}::config::propose_admin: proposes ${describeCouncil(stepArguments.nextCouncil)} as the next admin.`,
        'Nothing moves until the next council accepts with its own signatures. The admin role carries the upgrade key with it.');
      break;
    case 'cancel-admin':
      lines.push(`Calls ${deployment.latestPackage}::config::cancel_admin_handover: withdraws the pending admin proposal.`);
      break;
    case 'accept-admin':
      lines.push(`Calls ${deployment.latestPackage}::config::accept_admin: this council becomes the admin of Config ${deployment.configId}, and with it the holder of the upgrade key.`);
      break;
    case 'set-fee':
      lines.push(`Calls ${deployment.latestPackage}::config::set_${stepArguments.feeKind}_fee: sets the ${stepArguments.feeKind} fee to ${stepArguments.feeMist} MIST (${Number(stepArguments.feeMist) / 1e9} SUI).`);
      break;
    default:
      break;
  }
  return lines;
}

// ── preparing, rebuilding and comparing ──────────────────────────────────

/** Everything a step needs, from this caller's own files and the chain. Refuses what the state does not allow. */
async function stepContext(step, network, options, { forPrepare = false } = {}) {
  if (!STEPS.includes(step)) refuse(`Unknown step "${step}". Steps: ${STEPS.join(', ')}.`);
  const council = loadCouncil(requiredOption(options, '--council', 'your own copy of the council file, whose address you confirmed'));
  const { gates } = network;
  const packageDirectory = packageDirectoryFor(network, options);
  const context = { network, council, gates, packageBuild: null, deployment: null, stepArguments: {} };

  if (step === 'publish') {
    if (options.has('--deployment') && existsSync(options.get('--deployment'))) {
      refuse(`${options.get('--deployment')} already records a deployment. A publish starts a new one: name a new deployment file, so two runs are never mixed up.`);
    }
    context.packageBuild = buildPackage(packageDirectory, network.rpcUrl);
    return context;
  }

  const deploymentPath = requiredOption(options, '--deployment', 'your own deployment file (written by `verify --from-publish <digest>`)');
  context.deployment = loadDeployment(deploymentPath, network);
  context.deploymentPath = deploymentPath;
  const { deployment } = context;
  context.stepArguments = stepArgumentsFrom(step, options, deployment);

  if (step === 'deposit') {
    const configObject = await readObject(network.client, deployment.configId);
    if (!configObject) refuse(`Config ${deployment.configId} is not on this network.`);
    const config = configFields(configObject);
    if (config.upgradeCap) refuse(`Config already holds upgrade key ${config.upgradeCap.id}; the deposit happens once.`);
    if (config.admin !== council.address) refuse(`Config's admin is ${config.admin}, not this council ${council.address}.`);
    const capObject = await readObject(network.client, context.stepArguments.upgradeCapId);
    if (!capObject) refuse(`Upgrade key ${context.stepArguments.upgradeCapId} is not on this network.`);
    if (!isUpgradeCapType(capObject.type)) refuse(`${context.stepArguments.upgradeCapId} is a ${capObject.type}, not an upgrade key.`);
    const capPackage = normalizeSuiAddress(capObject.json.package);
    if (capPackage !== deployment.originalPackage) {
      refuse(`Upgrade key ${context.stepArguments.upgradeCapId} belongs to package ${capPackage}, not to ${deployment.originalPackage}, the package this deployment published. Depositing another package's key would close this registry for good. Refused.`);
    }
    if (context.stepArguments.upgradeCapId !== deployment.upgradeCapId) refuse(`Upgrade key ${context.stepArguments.upgradeCapId} is not the one the publish created (${deployment.upgradeCapId}).`);
    if (Number(capObject.json.version) !== 1) refuse(`Upgrade key ${context.stepArguments.upgradeCapId} has already been used for an upgrade; the contract would refuse it.`);
    if (capObject.owner?.AddressOwner && normalizeSuiAddress(capObject.owner.AddressOwner) !== council.address) refuse(`Upgrade key ${context.stepArguments.upgradeCapId} is owned by ${capObject.owner.AddressOwner}, not by the council.`);
    context.packageBuild = buildPackage(packageDirectory, network.rpcUrl);
    return context;
  }

  // Every remaining step stands on a verify. accept-admin is signed by the
  // next council, but verified against the council that is admin today.
  const verifyingCouncil = step === 'accept-admin' ? loadCouncil(requiredOption(options, '--current-council', 'the council file of the council that is admin today')) : council;
  context.verifyingCouncil = verifyingCouncil;

  if (step === 'migrate') {
    context.packageBuild = buildPackage(packageDirectory, network.rpcUrl);
    await requireMigratePending(network, deployment, verifyingCouncil, context.packageBuild);
    return context;
  }

  const config = await requireVerified(network, deployment, verifyingCouncil);
  if (step === 'upgrade') {
    context.packageBuild = buildPackage(packageDirectory, network.rpcUrl);
    const lastPublishedVersion = Math.max(config.version, deployment.verified.version, ...(deployment.publishedVersions ?? []).map((entry) => entry.version));
    if (context.packageBuild.version <= lastPublishedVersion) {
      refuse(`This checkout's VERSION is ${context.packageBuild.version}, but version ${lastPublishedVersion} is already published. Raise VERSION in move-robot/sources/config.move above ${lastPublishedVersion}; otherwise migrate could never lock out the version this upgrade replaces.`);
    }
    if (context.packageBuild.digestHex === deployment.verified.packageDigest) refuse('The new build is identical to the published package; there is nothing to upgrade.');
    const frozenProblems = frozenFunctionProblems(packageDirectory);
    if (frozenProblems.length) refuse(`The new version changes a function that stays callable in every published version: ${frozenProblems.join('; ')}`);
    return context;
  }
  if (step === 'propose-admin' && context.stepArguments.nextCouncilAddress === council.address) refuse('The proposed council is the current one.');
  if (step === 'cancel-admin' && !config.pendingAdmin) refuse('There is no pending admin proposal to cancel.');
  if (step === 'accept-admin') {
    if (config.pendingAdmin !== council.address) refuse(`The pending admin on chain is ${config.pendingAdmin ?? 'nobody'}, not this council ${council.address}.`);
  }
  if (forPrepare && step === 'set-fee') {
    const currentFee = context.stepArguments.feeKind === 'certification' ? config.certificationFee : config.permitFee;
    say(`The ${context.stepArguments.feeKind} fee is ${currentFee} MIST today.`);
  }
  return context;
}

/** Builds the full transaction: kind, sender, gas, and the chain-bound expiration. */
async function buildFullTransaction(step, context) {
  const { network, council } = context;
  const kindTransaction = buildStepTransaction(step, context);
  const kindBytes = await kindTransaction.build({ client: network.client, onlyTransactionKind: true });
  const transaction = Transaction.fromKind(kindBytes);
  transaction.setSender(council.address);
  transaction.setGasOwner(council.address);
  transaction.setGasPrice(BigInt((await network.client.core.getReferenceGasPrice()).referenceGasPrice));
  transaction.setGasBudget(step === 'publish' || step === 'upgrade' ? PUBLISH_GAS_BUDGET : ORDINARY_GAS_BUDGET);
  const { objects: coins } = await network.client.core.listCoins({ owner: council.address });
  if (coins.length === 0) refuse(`The council address ${council.address} holds no SUI to pay for gas.`);
  const largestCoin = coins.reduce((largest, coin) => (BigInt(coin.balance) > BigInt(largest.balance) ? coin : largest));
  transaction.setGasPayment([{ objectId: largestCoin.objectId, version: largestCoin.version, digest: largestCoin.digest }]);
  const epoch = await currentEpoch(network.client);
  transaction.setExpiration({
    ValidDuring: {
      minEpoch: epoch.toString(),
      maxEpoch: (epoch + VALID_EPOCHS_AFTER_CURRENT).toString(),
      minTimestamp: null,
      maxTimestamp: null,
      chain: network.chainIdentifier,
      nonce: Math.floor(Math.random() * 2 ** 32),
    },
  });
  return transaction.build({ client: network.client });
}

/** The programmable part of a transaction (inputs and commands), as bytes. */
function kindBytesOf(transactionBytes) {
  const transactionData = bcs.TransactionData.parse(transactionBytes);
  return bcs.TransactionKind.serialize(transactionData.V1.kind).toBytes();
}

/**
 * Rebuilds the step from this member's own data and compares with the
 * envelope's bytes. Returns the list of problems; empty means the bytes do
 * exactly what this member asked for.
 */
async function compareWithOwnRebuild(envelope, transactionBytes, step, context) {
  const problems = [];
  const { network, council } = context;
  const transactionData = bcs.TransactionData.parse(transactionBytes).V1;
  if (normalizeSuiAddress(transactionData.sender) !== council.address) problems.push(`the sender is ${transactionData.sender}, not your council ${council.address}`);
  if (normalizeSuiAddress(transactionData.gasData.owner) !== council.address) problems.push(`gas is paid by ${transactionData.gasData.owner}, not by the council`);
  const maximumBudget = step === 'publish' || step === 'upgrade' ? PUBLISH_GAS_BUDGET : ORDINARY_GAS_BUDGET;
  if (BigInt(transactionData.gasData.budget) > maximumBudget) problems.push(`the gas budget ${transactionData.gasData.budget} is above ${maximumBudget}`);
  const expiration = transactionData.expiration;
  if (expiration?.$kind !== 'ValidDuring') {
    problems.push('the bytes do not name the chain they are for (no ValidDuring expiration), so they could be replayed elsewhere');
  } else {
    const validDuring = expiration.ValidDuring;
    if (validDuring.chain !== network.chainIdentifier) problems.push(`the bytes are for chain ${validDuring.chain}, but your node is on chain ${network.chainIdentifier} (${network.name})`);
    const epoch = await currentEpoch(network.client);
    if (validDuring.maxEpoch !== null && BigInt(validDuring.maxEpoch) < epoch) problems.push(`the bytes expired after epoch ${validDuring.maxEpoch}; it is epoch ${epoch}`);
    if (validDuring.minEpoch !== null && BigInt(validDuring.minEpoch) > epoch) problems.push(`the bytes are only valid from epoch ${validDuring.minEpoch}; it is epoch ${epoch}`);
  }
  // Owned inputs and gas must exist on this network at exactly these versions.
  const ownedReferences = [...(transactionData.gasData.payment ?? [])];
  for (const input of transactionData.kind.ProgrammableTransaction?.inputs ?? []) {
    if (input.Object?.ImmOrOwnedObject) ownedReferences.push(input.Object.ImmOrOwnedObject);
  }
  for (const reference of ownedReferences) {
    const onChain = await readObject(network.client, reference.objectId, {});
    if (!onChain) problems.push(`object ${reference.objectId} in the bytes does not exist on this network`);
    else if (String(onChain.version) !== String(reference.version) || onChain.digest !== reference.digest) problems.push(`object ${reference.objectId} has changed since the bytes were prepared (stale bytes: prepare again)`);
    else if (isUpgradeCapType(onChain.type) && step !== 'deposit') problems.push(`the bytes use the loose upgrade key ${reference.objectId}; only the deposit may`);
  }
  // Rebuild the step from this member's own data and compare.
  const ownTransaction = buildStepTransaction(step, context);
  const ownKindBytes = await ownTransaction.build({ client: network.client, onlyTransactionKind: true });
  if (toBase64(ownKindBytes) !== toBase64(kindBytesOf(transactionBytes))) {
    problems.push('the commands in the bytes are not what your own data gives: a different package, object, function, argument or code than the one you checked');
  }
  if (envelope.step !== step) problems.push(`the envelope says step ${envelope.step}`);
  return problems;
}

// ── commands ─────────────────────────────────────────────────────────────

async function commandCouncilAddress(options) {
  const council = councilFromMembers(options.get('--member') ?? [], options.get('--weight') ?? [], Number(requiredOption(options, '--threshold', 'how many signatures the council needs')));
  say(`Council address: ${council.address}`);
  say(`Threshold ${council.threshold}; members:`);
  for (const member of council.members) say(`  ${member.address}  weight ${member.weight}  key ${member.publicKey}`);
  say('Every member runs this command with the same keys, in the same order, and reads out the address. Use the council only if all of them got the same address.');
  if (options.has('--out')) {
    writeOutsideRepository(options.get('--out'), council);
    say(`Wrote ${options.get('--out')}`);
  }
}

async function commandMyKey(options) {
  const address = normalizeSuiAddress(requiredOption(options, '--address', 'your own address'));
  const keys = JSON.parse(execFileSync('sui', ['keytool', 'list', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  const key = keys.find((candidate) => normalizeSuiAddress(candidate.suiAddress) === address);
  if (!key) refuse(`${address} is not in the keystore of SUI_CONFIG_DIR=${process.env.SUI_CONFIG_DIR ?? '~/.sui/sui_config'}.`);
  say(`Public key of ${address} (send this, and only this, to the council): ${key.publicBase64Key}`);
}

async function commandPrepare(positional, options) {
  const step = positional[1];
  if (!STEPS.includes(step)) refuse(`Unknown step "${step}". Steps: ${STEPS.join(', ')}.`);
  assertOutputPath(requiredOption(options, '--out', 'where to write the envelope'));
  if (step === 'publish' && options.has('--deployment')) refuse('prepare publish takes no --deployment; the deployment file is written when the publish is executed.');
  const network = await openNetwork(options, { needsRoleCheck: STEPS_WITH_CODE.has(step) });
  const context = await stepContext(step, network, options, { forPrepare: true });
  const transactionBytes = await buildFullTransaction(step, context);
  const transactionDigest = TransactionDataBuilder.getDigestFromBytes(transactionBytes);
  const plainWords = plainWordsFor(step, context);
  const envelope = {
    format: ENVELOPE_FORMAT,
    step,
    network: network.name,
    chainIdentifier: network.chainIdentifier,
    council: context.council.address,
    deploymentConfig: context.deployment?.configId ?? null,
    claims: {
      plainWords,
      stepArguments: Object.fromEntries(Object.entries(context.stepArguments).filter(([name]) => name !== 'nextCouncil')),
      packageDigest: context.packageBuild?.digestHex ?? null,
      commit: context.gates?.commit ?? null,
      roleCheckRun: context.gates?.roleCheckRun ?? null,
      suiVersion: suiVersion(),
    },
    transactionDigest,
    transactionBytes: toBase64(transactionBytes),
    preparedAt: new Date().toISOString(),
  };
  const outputPath = requiredOption(options, '--out', 'where to write the envelope');
  writeOutsideRepository(outputPath, envelope);
  say(plainWords.join('\n'));
  say('');
  say(`Wrote ${outputPath}`);
  say(`Transaction digest to announce to the council: ${transactionDigest}`);
}

function loadEnvelope(envelope, network) {
  const transactionBytes = fromBase64(envelope.transactionBytes);
  const transactionDigest = TransactionDataBuilder.getDigestFromBytes(transactionBytes);
  if (transactionDigest !== envelope.transactionDigest) {
    say(`The envelope claims digest ${envelope.transactionDigest}, but its bytes have digest ${transactionDigest}: the bytes were changed after it was prepared.`);
  }
  if (envelope.network !== network.name) refuse(`The envelope is for ${envelope.network}; you named ${network.name}.`);
  if (envelope.chainIdentifier !== network.chainIdentifier) refuse(`The envelope is for chain ${envelope.chainIdentifier}; your node (${network.rpcUrl}) is on chain ${network.chainIdentifier}. These bytes are for another network.`);
  return { envelope, transactionBytes, transactionDigest };
}

/** Shared by inspect and sign: everything a member checks before signing. */
async function checkEnvelope(positional, options) {
  const envelopePath = positional[1];
  if (!envelopePath) refuse('Name the envelope file.');
  const envelopeFile = readJsonFile(envelopePath, ENVELOPE_FORMAT, 'Envelope');
  if (!STEPS.includes(envelopeFile.step)) refuse(`The envelope names an unknown step "${envelopeFile.step}".`);
  const network = await openNetwork(options, { needsRoleCheck: STEPS_WITH_CODE.has(envelopeFile.step) });
  const { envelope, transactionBytes, transactionDigest } = loadEnvelope(envelopeFile, network);
  // The envelope's own description is a claim; it is shown first so the
  // member knows what was announced, then checked against the bytes.
  say(`The envelope claims (not yet checked): step ${envelope.step}`);
  for (const line of envelope.claims?.plainWords ?? []) say(`  | ${line}`);
  // The step's arguments come from this member (--kind/--mist, --to-council),
  // never from the envelope.
  const context = await stepContext(envelope.step, network, options);
  const problems = await compareWithOwnRebuild(envelope, transactionBytes, envelope.step, context);
  if (envelope.deploymentConfig && context.deployment && envelope.deploymentConfig !== context.deployment.configId) {
    problems.push(`this envelope is for the deployment with Config ${envelope.deploymentConfig}; your deployment file is for Config ${context.deployment.configId} (two runs mixed up)`);
  }
  if (envelope.transactionDigest !== transactionDigest) problems.push('the envelope\'s claimed digest is not the digest of its bytes');
  say(`Envelope ${envelopePath}: step ${envelope.step}, prepared ${envelope.preparedAt}${envelope.claims.commit ? ` from commit ${envelope.claims.commit}` : ''}`);
  say('What the bytes do, from your own rebuild:');
  for (const line of plainWordsFor(envelope.step, context)) say(`  ${line}`);
  if (envelope.claims.roleCheckRun) say(`  Role check evidence: ${envelope.claims.roleCheckRun}`);
  say(`Transaction digest of these bytes: ${transactionDigest}`);
  return { network, envelope, transactionBytes, transactionDigest, context, problems };
}

async function commandInspect(positional, options) {
  const { problems } = await checkEnvelope(positional, options);
  if (problems.length) {
    say('Do NOT sign. The bytes differ from what your own data gives:');
    for (const problem of problems) say(`  - ${problem}`);
    process.exitCode = 2;
    return;
  }
  say('The bytes match your own rebuild. Compare the digest above with the one announced to the council before you sign.');
}

async function commandSign(positional, options) {
  const signerAddress = normalizeSuiAddress(requiredOption(options, '--address', 'your own member address'));
  const approvedDigest = requiredOption(options, '--approve', 'the transaction digest announced to the council, typed by you');
  const outputPath = requiredOption(options, '--out', 'where to write your signature');
  assertOutputPath(outputPath);
  const { network, envelope, transactionBytes, transactionDigest, context, problems } = await checkEnvelope(positional, options);
  if (problems.length) refuse(`The bytes differ from what your own data gives: ${problems.join('; ')}.`);
  if (approvedDigest !== transactionDigest) refuse(`You approved ${approvedDigest}, but these bytes have digest ${transactionDigest}. These are not the bytes that were announced.`);
  const member = context.council.members.find((candidate) => candidate.address === signerAddress);
  if (!member) refuse(`${signerAddress} is not a member of the council ${context.council.address}.`);
  // The key never passes through this tool: `sui keytool` signs with the
  // member's own keystore (SUI_CONFIG_DIR) and returns only the signature.
  let signature;
  try {
    const output = execFileSync('sui', ['keytool', 'sign', '--address', signerAddress, '--data', toBase64(transactionBytes), '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    signature = JSON.parse(output).suiSignature;
  } catch (error) {
    refuse(`sui keytool could not sign with ${signerAddress}: ${(error.stderr || error.message).toString().trim().split('\n')[0]}`);
  }
  await verifyTransactionSignature(transactionBytes, signature, { address: signerAddress });
  writeOutsideRepository(outputPath, {
    format: SIGNATURE_FORMAT,
    network: network.name,
    chainIdentifier: network.chainIdentifier,
    step: envelope.step,
    transactionDigest,
    signer: signerAddress,
    publicKey: member.publicKey,
    signature,
  });
  say(`Signed. Wrote ${outputPath}; send that file (it holds no key) to whoever executes.`);
}

async function commandExecute(positional, options) {
  const { network, envelope, transactionBytes, transactionDigest, context, problems } = await checkEnvelope(positional, options);
  if (problems.length) refuse(`The bytes differ from what your own data gives: ${problems.join('; ')}.`);
  const { council } = context;
  if (envelope.step === 'publish') assertOutputPath(requiredOption(options, '--deployment', 'where to write the new deployment file'));
  const signaturePaths = options.get('--signature') ?? [];
  const signerWeights = new Map();
  const partialSignatures = [];
  for (const signaturePath of signaturePaths) {
    const signatureFile = readJsonFile(signaturePath, SIGNATURE_FORMAT, 'Signature file');
    const member = council.members.find((candidate) => candidate.address === normalizeSuiAddress(signatureFile.signer));
    if (!member) refuse(`${signaturePath} is signed by ${signatureFile.signer}, who is not a member of the council.`);
    if (signerWeights.has(member.address)) refuse(`${signaturePath}: ${member.address} has already signed; one signature per member.`);
    try {
      await verifyTransactionSignature(transactionBytes, signatureFile.signature, { address: member.address });
    } catch {
      refuse(`${signaturePath} is not a signature of these bytes by ${member.address}: it was made over other bytes (its file says digest ${signatureFile.transactionDigest}; these bytes are ${transactionDigest}).`);
    }
    signerWeights.set(member.address, member.weight);
    partialSignatures.push({ memberIndex: council.members.indexOf(member), signature: signatureFile.signature });
  }
  // The chain checks a multisig's signatures in the order of the council's
  // keys; the SDK keeps the order it is given. Signatures arrive in any order.
  partialSignatures.sort((left, right) => left.memberIndex - right.memberIndex);
  const totalWeight = [...signerWeights.values()].reduce((sum, weight) => sum + weight, 0);
  if (totalWeight < council.threshold) {
    refuse(`${signerWeights.size} valid signature${signerWeights.size === 1 ? '' : 's'} with weight ${totalWeight}; the council needs ${council.threshold}. Nothing was sent.`);
  }
  const combinedSignature = multisigOf(council.members, council.threshold).combinePartialSignatures(partialSignatures.map((partial) => partial.signature));
  let response;
  try {
    response = await network.client.core.executeTransaction({ transaction: transactionBytes, signatures: [combinedSignature], include: { effects: true, objectTypes: true, events: true } });
  } catch (error) {
    throw new ChainFailure(`The network refused the transaction: ${decodeURIComponent(error.message ?? String(error)).slice(0, 400)}`);
  }
  const executed = response.Transaction ?? response.FailedTransaction;
  await network.client.core.waitForTransaction({ digest: executed.digest });
  if (!executed.status.success) {
    const executionError = executed.status.error;
    const abort = executionError?.MoveAbort;
    throw new ChainFailure(`Executed but failed on chain (${executed.digest}): ${abort ? `abort ${abort.location?.module}::${abort.abortCode}` : JSON.stringify(executionError)}`);
  }
  say(`Executed ${envelope.step}: ${executed.digest}`);
  await recordExecutedStep(envelope.step, executed, context, options);
}

/** Updates the executor's deployment file after a step. Other members run verify for theirs. */
async function recordExecutedStep(step, executed, context, options) {
  const { network } = context;
  if (step === 'publish') {
    const deploymentPath = requiredOption(options, '--deployment', 'where to write the new deployment file');
    const deployment = await deploymentFromPublish(network, executed.digest);
    deployment.publishedVersions = [{ package: deployment.originalPackage, version: context.packageBuild.version, transaction: executed.digest }];
    writeOutsideRepository(deploymentPath, deployment);
    say(`Package ${deployment.originalPackage}; Config ${deployment.configId}; upgrade key ${deployment.upgradeCapId} (owned by the council until the deposit).`);
    say(`Wrote ${deploymentPath}. Announce the publish digest ${executed.digest}; every member runs \`verify --from-publish ${executed.digest}\` to build their own record.`);
    say('NEXT: the deposit must be the council\'s very next transaction. The registry refuses every write until then.');
    return;
  }
  const { deployment, deploymentPath } = context;
  if (step === 'upgrade') {
    const [newPackage] = createdObjects(executed).find(([, objectType]) => objectType === 'package') ?? [];
    deployment.latestPackage = normalizeSuiAddress(newPackage);
    deployment.publishedVersions = [...(deployment.publishedVersions ?? []), { package: deployment.latestPackage, version: context.packageBuild.version, transaction: executed.digest }];
    say(`New package ${deployment.latestPackage}. NEXT: migrate, then verify.`);
  }
  if (step === 'accept-admin') say('This council is now the admin. Each of its members runs verify with this council file.');
  if (['deposit', 'upgrade', 'migrate', 'accept-admin'].includes(step)) {
    deployment.verified = null;
    say('Run verify before any further step.');
  }
  writeOutsideRepository(deploymentPath, deployment, { overwrite: true });
}

async function commandVerify(options) {
  const network = await openNetwork(options);
  const council = loadCouncil(requiredOption(options, '--council', 'your own copy of the council file'));
  const { gates } = network;
  const deploymentPath = requiredOption(options, '--deployment', 'your deployment file (created here with --from-publish)');
  let deployment;
  if (options.has('--from-publish')) {
    if (existsSync(deploymentPath)) refuse(`${deploymentPath} already exists. --from-publish starts a new record; name a new file.`);
    deployment = await deploymentFromPublish(network, options.get('--from-publish'));
  } else {
    deployment = loadDeployment(deploymentPath, network);
  }
  // Follow the upgrade key to the latest package, so a member who joins late
  // builds the same record as one who saw every step.
  const configObject = await readObject(network.client, deployment.configId);
  const configNow = configObject && configFields(configObject);
  if (configNow?.upgradeCap && configNow.upgradeCap.id === deployment.upgradeCapId && configNow.upgradeCap.package !== deployment.latestPackage) {
    say(`The upgrade key now names ${configNow.upgradeCap.package}; following it from ${deployment.latestPackage}.`);
    deployment.latestPackage = configNow.upgradeCap.package;
  }
  const packageBuild = buildPackage(packageDirectoryFor(network, options), network.rpcUrl);
  say(`Verifying the robot package on ${network.name} (chain ${network.chainIdentifier}) against this checkout (digest ${packageBuild.digestHex}, VERSION ${packageBuild.version}):`);
  const { checks, config } = await deploymentChecks(network, deployment, council, packageBuild);
  printChecks(checks);
  if (config) say(`  info  pending admin: ${config.pendingAdmin ?? 'none'}; certification fee ${config.certificationFee} MIST; permit fee ${config.permitFee} MIST`);
  const failed = checks.filter((check) => !check.passed);
  if (failed.length) {
    deployment.verified = null;
    writeOutsideRepository(deploymentPath, deployment, { overwrite: true });
    refuse(`Verify did not pass (${failed.length} of ${checks.length} checks failed). Every step except ${failed.some((check) => check.name.startsWith("Config's version")) && failed.length === 1 ? 'migrate' : 'publish and deposit'} is refused until it does.`);
  }
  const knownVersions = deployment.publishedVersions ?? [];
  if (!knownVersions.some((entry) => entry.package === deployment.latestPackage)) {
    deployment.publishedVersions = [...knownVersions, { package: deployment.latestPackage, version: packageBuild.version }];
  }
  deployment.verified = { at: new Date().toISOString(), stateKey: stateKey(config), packageDigest: packageBuild.digestHex, version: packageBuild.version, commit: gates?.commit ?? null };
  writeOutsideRepository(deploymentPath, deployment, { overwrite: true });
  say(`Verify passed. Recorded in ${deploymentPath}.`);
  if (network.isPublic) {
    const recordPath = join(DEFAULT_PACKAGE_DIRECTORY, `deployments.${network.name}.json`);
    const publicRecord = {
      network: network.name,
      chainIdentifier: network.chainIdentifier,
      originalPackage: deployment.originalPackage,
      latestPackage: deployment.latestPackage,
      configId: deployment.configId,
      directoryId: deployment.directoryId,
      upgradeCapId: deployment.upgradeCapId,
      publishTransaction: deployment.publishTransaction,
      publishedVersions: deployment.publishedVersions,
      admin: council.address,
      verifiedAt: deployment.verified.at,
      verifiedCommit: deployment.verified.commit,
    };
    writeFileSync(recordPath, `${JSON.stringify(publicRecord, null, 2)}\n`);
    say(`Wrote ${relative(REPOSITORY_ROOT, recordPath)} (commit it in the publish pull request).`);
  }
}

// ── main ─────────────────────────────────────────────────────────────────

const { positional, options } = (() => {
  try {
    return parseCommandLine(process.argv.slice(2));
  } catch (error) {
    console.error(`REFUSED: ${error.message}`);
    process.exit(2);
  }
})();

const COMMANDS = {
  'council-address': () => commandCouncilAddress(options),
  'my-key': () => commandMyKey(options),
  prepare: () => commandPrepare(positional, options),
  inspect: () => commandInspect(positional, options),
  sign: () => commandSign(positional, options),
  execute: () => commandExecute(positional, options),
  verify: () => commandVerify(options),
};

const commandName = positional[0];
if (!COMMANDS[commandName]) {
  console.error(`Usage: node scripts/deploy-robot.mjs <${Object.keys(COMMANDS).join('|')}> … (see the header of this file, and docs/runbooks/robot-package-council.md)`);
  process.exit(2);
}
try {
  await COMMANDS[commandName]();
} catch (error) {
  if (error instanceof Refusal) {
    console.error(`REFUSED: ${error.message}`);
    process.exit(2);
  }
  if (error instanceof ChainFailure) {
    console.error(`FAILED: ${error.message}`);
    process.exit(3);
  }
  console.error(`ERROR: ${error.stack ?? error.message}`);
  process.exit(1);
}
