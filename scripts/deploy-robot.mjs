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
 * the chain identifier, checked by the validators), so they cannot be
 * replayed on another network. Members sign only bytes whose end epoch is at
 * most the epoch after the current one, at the reference gas price, and that
 * pay gas with every coin the council holds (at most 200; `merge-coins`
 * brings a larger number down). Until they expire, signed bytes can be
 * executed by anyone who holds them and enough signatures, whether or not
 * the council still wants the step. Executing any later step of the council
 * spends every coin, and with them the coins every earlier envelope pays
 * with, so it makes every abandoned envelope stale at once.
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
 *          [--public-record <file outside the checkout>]
 *
 * Steps: publish, deposit, upgrade, migrate, propose-admin, cancel-admin,
 *        accept-admin, set-fee, merge-coins (takes no --deployment).
 * Step options: set-fee --kind certification|permit --mist <amount>;
 *               propose-admin --to-council <council.json of the next council>
 *                             --next-council-address <its full address, as its members read it out>;
 *               accept-admin --current-council <council.json of the council that is admin today>;
 *               deposit [--upgrade-cap <id>] (default: the cap the publish created).
 *
 * Common options: --rpc <url> (required for localnet, loopback only),
 *                 --package-dir <dir> (localnet only; default move-robot/),
 *                 --rehearse-public-gates yes (localnet only: apply the
 *                 public-network gates below, to rehearse them locally).
 *
 * Guards:
 *   - mainnet is refused outright, whatever --rpc answers;
 *   - --network has no default and is never read from the environment or
 *     from `sui client active-env`;
 *   - on testnet or devnet: the checkout must be clean, and for publish and
 *     upgrade GitHub must confirm that the commit is on main of
 *     agentcivics/agentcivics and that the role check passed on this exact
 *     commit in CI (a push or manual run of the robot workflow, not a
 *     pull-request run, which tests a merge commit instead of this one);
 *     this needs the GitHub CLI (gh), logged in, on every member's machine;
 *   - the council must be a multisig in which no single key reaches the
 *     threshold;
 *   - every step but publish, deposit, verify and migrate needs a passing
 *     verify of the current on-chain state, recorded in the deployment file
 *     and checked again live;
 *   - the loose upgrade key is only ever used by the deposit;
 *   - nothing is written inside the repository. verify --public-record
 *     writes the council's public record outside it; a member commits it as
 *     move-robot/deployments.<network>.json through a pull request.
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
import { compilerProblems, declaredVersion as declaredVersionOf, structuralProblems } from './check-robot-upgrade-rules.mjs';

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

/**
 * devnet is not pinned to a chain identifier: it is wiped regularly and
 * starts again with a new one, so no fixed value could be written here. A
 * deployment file records the chain it was made on, and every later command
 * refuses a node on another chain, so a reset devnet is caught there.
 */
const NETWORKS = {
  localnet: { isPublic: false, defaultRpc: null },
  devnet: { isPublic: true, defaultRpc: 'https://fullnode.devnet.sui.io:443' },
  testnet: { isPublic: true, defaultRpc: 'https://fullnode.testnet.sui.io:443', chainIdentifier: TESTNET_CHAIN_IDENTIFIER },
};

const STEPS = ['publish', 'deposit', 'upgrade', 'migrate', 'propose-admin', 'cancel-admin', 'accept-admin', 'set-fee', 'merge-coins'];
/** Steps that put code on chain: on a public network they need the role check on this commit. */
const STEPS_WITH_CODE = new Set(['publish', 'upgrade']);

const PUBLISH_GAS_BUDGET = 5_000_000_000n;
const ORDINARY_GAS_BUDGET = 200_000_000n;
/** Sui caps a gas payment at 256 coins; the tool stays below it. */
const MAX_GAS_COINS = 200;
/** How many further coins one merge-coins step folds into the gas coin (keeps the transaction well under its size limit). */
const MAX_MERGED_COINS = 1000;
/** How many coins one MergeCoins command takes. */
const MERGE_COMMAND_SIZE = 250;
/** The upgrade policy the package keeps: 0 = compatible (Sui's default). */
const UPGRADE_POLICY_COMPATIBLE = 0;
/** Signed bytes are valid in the epoch they were prepared in and the next one. */
const VALID_EPOCHS_AFTER_CURRENT = 1n;
/** No fee may exceed 1 SUI (config.move, MAX_FEE_MIST). */
const MAX_FEE_MIST = 1_000_000_000n;
/** Limits of a Sui multisig: weights are a u8, the threshold a u16, at most 10 keys. */
const MAX_MULTISIG_WEIGHT = 255;
const MAX_MULTISIG_THRESHOLD = 65535;
const MAX_MULTISIG_MEMBERS = 10;
/** A full Sui address as people type and read it out: 0x and 64 hex digits, never shortened. */
const FULL_ADDRESS_PATTERN = /^0x[0-9a-fA-F]{64}$/;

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
    refuse(`${path} is inside the repository. Envelopes, signatures, council and deployment files belong in the council's own folder, outside the checkout; this tool writes nothing inside the repository.`);
  }
  if (!overwrite && existsSync(path)) refuse(`${path} already exists; choose another name rather than overwrite it.`);
}

/** Every file the tool writes goes through here: never inside the repository. */
function writeOutsideRepository(path, content, { overwrite = false } = {}) {
  if (isInsideRepository(path)) {
    refuse(`${path} is inside the repository. Envelopes, signatures, council and deployment files belong in the council's own folder, outside the checkout; this tool writes nothing inside the repository.`);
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
  if (threshold > MAX_MULTISIG_THRESHOLD) refuse(`A Sui multisig threshold is at most ${MAX_MULTISIG_THRESHOLD}; got ${threshold}.`);
  if (!Array.isArray(memberPublicKeys) || memberPublicKeys.length < 2) refuse('A council needs at least two members.');
  if (memberPublicKeys.length > MAX_MULTISIG_MEMBERS) refuse(`A Sui multisig has at most ${MAX_MULTISIG_MEMBERS} members; got ${memberPublicKeys.length}.`);
  if (new Set(memberPublicKeys).size !== memberPublicKeys.length) refuse('The same public key is listed twice.');
  const memberWeights = weights.length ? weights.map(Number) : memberPublicKeys.map(() => 1);
  if (memberWeights.length !== memberPublicKeys.length) refuse('Give one --weight per --member, or none (every weight is then 1).');
  memberWeights.forEach((weight, index) => {
    if (!Number.isInteger(weight) || weight < 1) refuse(`Weight ${weight} of member ${index + 1} is not a positive whole number.`);
    if (weight > MAX_MULTISIG_WEIGHT) refuse(`Weight ${weight} of member ${index + 1} is above ${MAX_MULTISIG_WEIGHT}, the most a Sui multisig allows.`);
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
  if (new Set(members.map((member) => member.address)).size !== members.length) refuse('The same key is listed twice (in two spellings).');
  let multisigPublicKey;
  try {
    multisigPublicKey = multisigOf(members, threshold);
  } catch (error) {
    refuse(`These keys and weights do not make a Sui multisig: ${error.message}`);
  }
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

/** The council in full: its address, threshold and every member's full address. Never shortened: a prefix can be ground. */
function describeCouncil(council) {
  const totalWeight = council.members.reduce((sum, member) => sum + member.weight, 0);
  return [`${council.address} (multisig, ${council.threshold} of ${totalWeight}), members:`,
    ...council.members.map((member) => `    ${member.address} (weight ${member.weight})`)].join('\n');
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
  if (!Object.hasOwn(NETWORKS, networkName)) refuse(`Unknown network "${networkName}". Use localnet, devnet or testnet.`);
  const network = NETWORKS[networkName];
  // A local rehearsal can ask for the public-network gates, to test them
  // without a public network. The flag only adds checks.
  const rehearsesPublicGates = options.has('--rehearse-public-gates');
  if (rehearsesPublicGates && network.isPublic) refuse('--rehearse-public-gates is for localnet; on a public network the gates always apply.');
  if (rehearsesPublicGates && options.get('--rehearse-public-gates') !== 'yes') refuse('--rehearse-public-gates takes the value yes.');
  const appliesPublicGates = network.isPublic || rehearsesPublicGates;
  // The public-network gates run before any node is contacted.
  const gates = appliesPublicGates ? publicNetworkGates({ needsRoleCheck }) : null;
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
  return { name: networkName, isPublic: network.isPublic, appliesPublicGates, rpcUrl, client, chainIdentifier, gates };
}

async function currentEpoch(client) {
  const { systemState } = await client.core.getCurrentSystemState();
  return BigInt(systemState.epoch);
}

// ── public-network gates ─────────────────────────────────────────────────

function git(argumentsList) {
  return execFileSync('git', argumentsList, { cwd: REPOSITORY_ROOT, encoding: 'utf8' }).trim();
}

/**
 * On a public network: a clean checkout, and the package taken from it.
 * move-robot/deployments.<network>.json is left out: it is the council's
 * public record, it does not take part in the build, and a member may hold
 * a new one, not yet committed, while the council keeps working.
 */
function requireCleanCheckout() {
  const changes = git(['status', '--porcelain', '--', 'move-robot', 'scripts', 'package.json', 'package-lock.json', ':(exclude)move-robot/deployments.*.json']);
  if (changes) refuse(`The checkout has uncommitted changes, so no commit describes what would be published:\n${changes}`);
  return git(['rev-parse', 'HEAD']);
}

/**
 * Asks GitHub through its command-line tool (gh), with the member's own
 * login. Every failure is a plain refusal that says what to do; none is
 * worked around.
 */
function askGitHub(apiPath, purpose) {
  try {
    return JSON.parse(execFileSync('gh', ['api', apiPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  } catch (error) {
    if (error.code === 'ENOENT') refuse(`The GitHub command-line tool (gh) is not installed, so the tool cannot ask GitHub ${purpose}. Install gh and log in (gh auth login), then try again. A publish or an upgrade on a public network is refused without that check.`);
    const firstLine = (error.stderr || error.message || '').toString().trim().split('\n')[0];
    if (/Not Found|HTTP 404/.test(firstLine)) return null;
    if (/Bad credentials|HTTP 401|auth login|not logged/i.test(firstLine)) refuse(`GitHub refused the login of the GitHub command-line tool (${firstLine}). Log in again with gh auth login, then try again.`);
    refuse(`Could not ask GitHub ${purpose} (${firstLine}). If GitHub is unavailable, wait and try again later; a publish or an upgrade on a public network is refused without that check.`);
  }
}

/**
 * Code goes on a public network only from a commit that is on main of
 * agentcivics/agentcivics, so it went through review. GitHub is asked
 * directly: a local remote could be pointed anywhere. The comparison of
 * main with the commit says "identical" or "behind" exactly when the commit
 * is reachable from main.
 */
function requireCommitOnMain(commit) {
  const comparison = askGitHub(`repos/${GITHUB_REPOSITORY}/compare/main...${commit}`, `whether commit ${commit} is on main of ${GITHUB_REPOSITORY}`);
  if (!comparison) refuse(`GitHub does not know commit ${commit} in ${GITHUB_REPOSITORY}. Only reviewed code merged into main is published or upgraded on a public network.`);
  if (!['identical', 'behind'].includes(comparison.status)) {
    refuse(`Commit ${commit} is not on main of ${GITHUB_REPOSITORY} (GitHub compares it with main as "${comparison.status}"). Only reviewed code merged into main is published or upgraded on a public network.`);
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
  const runs = askGitHub(`repos/${GITHUB_REPOSITORY}/actions/workflows/${ROBOT_WORKFLOW_FILE}/runs?head_sha=${commit}&status=success&per_page=50`, `whether the role check passed on ${commit}`);
  for (const run of runs?.workflow_runs ?? []) {
    if (run.head_sha !== commit || !['push', 'workflow_dispatch'].includes(run.event)) continue;
    const jobs = askGitHub(`repos/${GITHUB_REPOSITORY}/actions/runs/${run.id}/jobs`, `for the jobs of run ${run.id}`);
    const roleCheckPassed = (jobs?.jobs ?? []).some((job) => job.conclusion === 'success'
      && (job.steps ?? []).some((step) => step.name === ROLE_CHECK_STEP_NAME && step.conclusion === 'success'));
    if (roleCheckPassed) return run.html_url;
  }
  refuse(`No successful role check on commit ${commit}: the robot workflow has no push or manual run on this commit whose "${ROLE_CHECK_STEP_NAME}" step succeeded. While this commit is the tip of main, run: gh workflow run ${ROBOT_WORKFLOW_FILE} --ref main; check that the run is on ${commit}, wait for it to pass, and try again.`);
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
  if (network.appliesPublicGates) refuse('--package-dir is for local rehearsals only. On a public network the package is always move-robot/ at the checked-out commit.');
  return resolve(requested);
}

/**
 * VERSION as config.move declares it, read with comments and test-only code
 * left out; refused unless there is exactly one declaration.
 */
function declaredVersion(packageDirectory) {
  try {
    return declaredVersionOf(packageDirectory);
  } catch (error) {
    refuse(`${packageDirectory}/sources/config.move: ${error.message}`);
  }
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
    case 'merge-coins':
      // The gas payment already holds the council's 200 largest coins; the
      // next ones (in the same order) are folded into the gas coin.
      for (let start = 0; start < stepArguments.mergedCoins.length; start += MERGE_COMMAND_SIZE) {
        transaction.mergeCoins(transaction.gas, stepArguments.mergedCoins.slice(start, start + MERGE_COMMAND_SIZE).map((coin) => transaction.objectRef(coin)));
      }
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
    // A council file only proves that its address follows from its keys, not
    // that the keys are the next council's. The address is typed by this
    // member from what the next council's own members read out over the
    // second channel, as --approve is, and must match the file exactly.
    const typedAddress = requiredOption(options, '--next-council-address', "the next council's full address, typed by you from what at least two of its members read out to you over the second channel");
    if (!FULL_ADDRESS_PATTERN.test(typedAddress)) refuse(`--next-council-address must be the full address, 0x and 64 hex digits, as the next council's members read it out; got "${typedAddress}".`);
    if (normalizeSuiAddress(typedAddress) !== nextCouncil.address) {
      refuse(`The next council's file gives the address ${nextCouncil.address}, but you typed ${normalizeSuiAddress(typedAddress)}, the address the next council's members read out. This is not their council file. Do not sign.`);
    }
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
      lines.push(`Calls ${deployment.latestPackage}::config::propose_admin: proposes as the next admin the council ${describeCouncil(stepArguments.nextCouncil)}`,
        'Nothing moves until the next council accepts with its own signatures. The admin role carries the upgrade key with it.',
        'A proposal replaces any proposal still pending when it executes.');
      break;
    case 'cancel-admin':
      lines.push(`Calls ${deployment.latestPackage}::config::cancel_admin_handover: withdraws whichever proposal is pending when it executes (the bytes name no address).`);
      break;
    case 'accept-admin':
      lines.push(`Calls ${deployment.latestPackage}::config::accept_admin: this council becomes the admin of Config ${deployment.configId}, and with it the holder of the upgrade key.`);
      break;
    case 'set-fee':
      lines.push(`Calls ${deployment.latestPackage}::config::set_${stepArguments.feeKind}_fee: sets the ${stepArguments.feeKind} fee to ${stepArguments.feeMist} MIST (${Number(stepArguments.feeMist) / 1e9} SUI).`);
      break;
    case 'merge-coins':
      lines.push(`Merges ${MAX_GAS_COINS + stepArguments.mergedCoins.length} of the council's ${stepArguments.coinCount} coins into one, so later steps can pay with every coin. Calls no package; moves nothing out of the council.`);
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

  if (step === 'merge-coins') {
    if (options.has('--deployment')) refuse('merge-coins takes no --deployment: it touches only the council\'s coins.');
    const coins = await councilCoins(network, council);
    if (coins.length <= MAX_GAS_COINS) refuse(`The council holds ${coins.length} coin${coins.length === 1 ? '' : 's'}, no more than ${MAX_GAS_COINS}: every step already pays with all of them, so there is nothing to merge.`);
    context.stepArguments = { coinCount: coins.length, mergedCoins: coins.slice(MAX_GAS_COINS, MAX_GAS_COINS + MAX_MERGED_COINS).map(({ objectId, version, digest }) => ({ objectId, version, digest })) };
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
    const ruleProblems = [...structuralProblems(packageDirectory), ...compilerProblems(packageDirectory)];
    if (ruleProblems.length) refuse(`The new version breaks the upgrade rules (scripts/check-robot-upgrade-rules.mjs): ${ruleProblems.join('; ')}`);
    return context;
  }
  if (step === 'propose-admin' && context.stepArguments.nextCouncilAddress === council.address) refuse('The proposed council is the current one.');
  if (step === 'propose-admin' && config.pendingAdmin) say(`A proposal for ${config.pendingAdmin} is pending today; this one replaces it when it executes.`);
  if (step === 'cancel-admin' && !config.pendingAdmin) refuse('There is no pending admin proposal to cancel.');
  if (step === 'cancel-admin') say(`The proposal pending today is for ${config.pendingAdmin}.`);
  if (step === 'accept-admin') {
    if (config.pendingAdmin !== council.address) refuse(`The pending admin on chain is ${config.pendingAdmin ?? 'nobody'}, not this council ${council.address}.`);
  }
  if (forPrepare && step === 'set-fee') {
    const currentFee = context.stepArguments.feeKind === 'certification' ? config.certificationFee : config.permitFee;
    say(`The ${context.stepArguments.feeKind} fee is ${currentFee} MIST today.`);
  }
  return context;
}

const gasBudgetFor = (step) => (step === 'publish' || step === 'upgrade' ? PUBLISH_GAS_BUDGET : ORDINARY_GAS_BUDGET);

/** Every SUI coin the council holds, largest first (ties by object ID): the same list for every member who reads the same chain. */
async function councilCoins(network, council) {
  const coins = [];
  let cursor = null;
  do {
    const page = await network.client.core.listCoins({ owner: council.address, cursor });
    coins.push(...page.objects);
    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor);
  return coins
    .map((coin) => ({ objectId: normalizeSuiAddress(coin.objectId), version: String(coin.version), digest: coin.digest, balance: BigInt(coin.balance) }))
    .sort((left, right) => (left.balance === right.balance ? (left.objectId < right.objectId ? -1 : 1) : (left.balance > right.balance ? -1 : 1)));
}

/**
 * The coins a step pays gas with: every coin the council holds, so that
 * executing the step spends (or merges away) every coin an earlier,
 * abandoned envelope pays with, and makes that envelope stale. Bytes
 * prepared earlier pay with coins that still exist when later bytes are
 * prepared, and later bytes pay with all of them; so any step the council
 * executes voids every envelope prepared before it. merge-coins pays with
 * the 200 largest and merges the next ones.
 *
 * Only a step being prepared (forPrepare) gets the address-balance advice:
 * when sign, inspect or execute rebuild an earlier envelope, a shortfall
 * usually means a step ran since, and the bytes are stale; nothing is missing.
 */
async function councilGasPayment(network, council, step, { forPrepare = false } = {}) {
  const budget = gasBudgetFor(step);
  const coins = await councilCoins(network, council);
  const sui = (mist) => `${Number(mist) / 1e9} SUI`;
  if (coins.length === 0) {
    const advice = forPrepare ? await addressBalanceAdvice(network, council, budget) : '';
    refuse(advice
      ? `The council address ${council.address} holds no SUI coin to pay for gas. ${advice}`
      : `The council address ${council.address} holds no SUI to pay for gas. Send it at least ${sui(budget)}.`);
  }
  if (step !== 'merge-coins' && coins.length > MAX_GAS_COINS) {
    refuse(`The council holds ${coins.length} coins. Every step pays gas with all of them (that is what makes abandoned envelopes stale), and a payment holds at most ${MAX_GAS_COINS}. Merge them first: prepare, sign and execute the step merge-coins, repeating it until the council holds at most ${MAX_GAS_COINS} coins, then prepare this step again.`);
  }
  const payment = coins.slice(0, MAX_GAS_COINS);
  const total = payment.reduce((sum, coin) => sum + coin.balance, 0n);
  if (total < budget) {
    const advice = forPrepare ? await addressBalanceAdvice(network, council, budget - total) : '';
    refuse(`The council's coins together hold ${sui(total)}, less than this step's gas budget of ${sui(budget)}. ${advice || `Send the council at least ${sui(budget - total)} more.`}`);
  }
  return payment.map(({ objectId, version, digest }) => ({ objectId, version, digest }));
}

/**
 * The faucet and `sui client send-funds` pay into an address balance, not
 * into coin objects, and this tool pays gas only with coin objects. When a
 * gas refusal would otherwise leave the council puzzled (the explorer shows
 * SUI at its address), these words say where that SUI is and how to turn it
 * into a coin. Returns '' when the council has no address balance, or when
 * the balance cannot be read, so the plain refusal stands. Reads only.
 */
async function addressBalanceAdvice(network, council, missingMist) {
  let addressBalanceMist = 0n;
  try {
    const { balance } = await network.client.core.getBalance({ owner: council.address });
    addressBalanceMist = BigInt(balance.addressBalance ?? 0);
  } catch {
    return '';
  }
  if (addressBalanceMist === 0n) return '';
  const sui = (mist) => `${Number(mist) / 1e9} SUI`;
  return `The council does hold ${sui(addressBalanceMist)} in its address balance, which is where the faucet and \`sui client send-funds\` pay. This tool cannot spend an address balance: every step pays gas with every coin the council holds, which is what makes earlier envelopes stale, and an address balance is not a coin. Have a member send the council a coin of at least ${sui(missingMist)} from their own wallet, on this network, with the command below (replace YOUR_MEMBER_ADDRESS with that member's address), then prepare this step again:\n`
    + `  sui client ptb --sender @YOUR_MEMBER_ADDRESS --split-coins gas "[${missingMist}]" --assign council_coin --transfer-objects "[council_coin]" @${council.address} --gas-budget 50000000`;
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
  transaction.setGasBudget(gasBudgetFor(step));
  transaction.setGasPayment(await councilGasPayment(network, council, step, { forPrepare: true }));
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
  const expectedBudget = gasBudgetFor(step);
  if (BigInt(transactionData.gasData.budget) !== expectedBudget) problems.push(`the gas budget is ${transactionData.gasData.budget}, not the ${expectedBudget} this step uses`);
  const referenceGasPrice = BigInt((await network.client.core.getReferenceGasPrice()).referenceGasPrice);
  if (BigInt(transactionData.gasData.price) !== referenceGasPrice) problems.push(`the gas price is ${transactionData.gasData.price}, not the network's reference price ${referenceGasPrice} (if the epoch changed since the bytes were prepared, prepare again)`);
  // The bytes must expire soon: they are valid on chain for anyone holding
  // enough signatures, whether or not the council still wants the step.
  const expiration = transactionData.expiration;
  if (expiration?.$kind !== 'ValidDuring') {
    problems.push('the bytes do not name the chain they are for and an end epoch (no ValidDuring expiration), so they could be replayed elsewhere or kept for later');
  } else {
    const validDuring = expiration.ValidDuring;
    if (validDuring.chain !== network.chainIdentifier) problems.push(`the bytes are for chain ${validDuring.chain}, but your node is on chain ${network.chainIdentifier} (${network.name})`);
    const epoch = await currentEpoch(network.client);
    if (validDuring.maxEpoch === null || validDuring.maxEpoch === undefined) problems.push('the bytes have no end epoch, so they would stay valid for good');
    else if (BigInt(validDuring.maxEpoch) < epoch) problems.push(`the bytes expired after epoch ${validDuring.maxEpoch}; it is epoch ${epoch} (stale bytes: prepare again)`);
    else if (BigInt(validDuring.maxEpoch) > epoch + VALID_EPOCHS_AFTER_CURRENT) problems.push(`the bytes stay valid until epoch ${validDuring.maxEpoch}; it is epoch ${epoch}, and this tool signs nothing valid past epoch ${epoch + VALID_EPOCHS_AFTER_CURRENT}`);
    if (validDuring.minEpoch === null || validDuring.minEpoch === undefined) problems.push('the bytes have no start epoch');
    else if (BigInt(validDuring.minEpoch) > epoch) problems.push(`the bytes are only valid from epoch ${validDuring.minEpoch}; it is epoch ${epoch}`);
    if (validDuring.minTimestamp != null || validDuring.maxTimestamp != null) problems.push('the bytes carry a time window, which this tool never sets');
  }
  // Gas comes from every coin the council holds now, in the tool's order.
  const payment = (transactionData.gasData.payment ?? []).map((coin) => ({ objectId: normalizeSuiAddress(coin.objectId), version: String(coin.version), digest: coin.digest }));
  let expectedPayment = null;
  // A gas shortfall is listed after the other problems, so a stale-bytes reason comes first.
  let gasShortfall = null;
  try {
    expectedPayment = await councilGasPayment(network, council, step);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    gasShortfall = error.message;
  }
  const coinKey = (coin) => `${coin.objectId}@${coin.version}#${coin.digest}`;
  if (expectedPayment && payment.map(coinKey).join() !== expectedPayment.map(coinKey).join()) {
    const inBytes = new Set(payment.map(coinKey));
    const onChain = new Set(expectedPayment.map(coinKey));
    const arrived = expectedPayment.filter((coin) => !inBytes.has(coinKey(coin))).map((coin) => coin.objectId);
    const gone = payment.filter((coin) => !onChain.has(coinKey(coin))).map((coin) => coin.objectId);
    const details = [
      arrived.length ? `the council holds ${arrived.length} coin${arrived.length === 1 ? '' : 's'} the bytes do not pay with (${arrived.join(', ')}): a coin arrived after the bytes were prepared, or the preparer left it out` : '',
      gone.length ? `the bytes pay with ${gone.length} coin${gone.length === 1 ? '' : 's'} the council no longer holds at that version (${gone.join(', ')}): a step was executed since` : '',
      !arrived.length && !gone.length ? 'the bytes list the coins in another order than the tool does' : '',
    ].filter(Boolean);
    problems.push(`the bytes do not pay gas with every coin the council holds now, in the tool's order: ${details.join('; ')} (stale bytes: prepare again)`);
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
  if (gasShortfall) problems.push(gasShortfall);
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
  if (step === 'merge-coins') {
    say('The council\'s coins are merged. Prepare the step you wanted again (or merge-coins again, if the council still holds more than 200 coins).');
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
  if (options.has('--public-record')) assertOutputPath(options.get('--public-record'), { overwrite: true });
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
  if (options.has('--public-record')) {
    const recordPath = options.get('--public-record');
    const publicRecord = {
      network: network.name,
      chainIdentifier: network.chainIdentifier,
      originalPackage: deployment.originalPackage,
      latestPackage: deployment.latestPackage,
      configId: deployment.configId,
      directoryId: deployment.directoryId,
      upgradeCapId: deployment.upgradeCapId,
      publishTransaction: deployment.publishTransaction,
      // Only the latest version: a member who joined late cannot list the
      // earlier ones, and every member's record of the same state must be
      // identical. The check of the upgrade rules needs only this one.
      latestVersion: { package: deployment.latestPackage, version: packageBuild.version },
      admin: council.address,
      verifiedCommit: deployment.verified.commit,
    };
    writeOutsideRepository(recordPath, publicRecord, { overwrite: true });
    say(`Wrote the public record ${recordPath}. It goes in the repository as move-robot/deployments.${network.name}.json, through a pull request (see the procedure).`);
  } else if (network.appliesPublicGates) {
    say(`After a publish or an upgrade, add --public-record <file outside the checkout> to write the record that goes in move-robot/deployments.${network.name}.json.`);
  }
}

// ── main ─────────────────────────────────────────────────────────────────

// Other tools import the council helpers below; the command line runs only
// when this file is started directly (node scripts/deploy-robot.mjs …).
export { Refusal, councilFromMembers, multisigOf, loadCouncil, describeCouncil };

const startedDirectly = process.argv[1] !== undefined && existsSync(process.argv[1])
  && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));

if (startedDirectly) {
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
}
