#!/usr/bin/env node
/**
 * End-to-end test of the council tooling (scripts/deploy-robot.mjs) on
 * throwaway local networks. Nothing here talks to testnet, mainnet or devnet.
 *
 *   - Starts two isolated local networks (`sui start --force-regenesis`) on
 *     their own ports, each with a throwaway config directory. Network B
 *     exists only to show that bytes and signatures made for network A are
 *     refused there.
 *   - Creates six members, three per council, each with their own key
 *     directory (SUI_CONFIG_DIR). Keys are made by `sui client new-address`
 *     inside that directory; this script never sees, prints or stores a
 *     private key, and drops the recovery phrase the command prints.
 *   - Every step goes through the tool's own commands, run as a separate
 *     process per member: one prepares, the others inspect and sign with
 *     their own keys and their own records, anyone executes.
 *   - It shows publish, deposit and verify; two successive upgrades, each
 *     followed by migrate; an admin hand-over (propose, cancel, propose
 *     again, accept) to a second council that then upgrades; and the
 *     refusals: one signature of three, a signature over different bytes,
 *     bytes for a different network, another package's upgrade key, every
 *     step attempted before verify passes, an upgrade without a raised
 *     VERSION, and the guards (mainnet, no network named, a public network
 *     without role-check evidence, a single-key council, a file inside the
 *     repository).
 *   - Prints a result table and exits non-zero on any mismatch.
 *
 * Usage:
 *   node scripts/test-deploy-robot-localnet.mjs [--markdown results.md] [--keep-work-dir]
 *   Ports: --ports 9520,9521,9530,9531 (RPC and faucet of network A, then B).
 */

import { SuiGrpcClient } from '@mysten/sui/grpc';
import { requestSuiFromFaucetV2 } from '@mysten/sui/faucet';
import { MultiSigPublicKey } from '@mysten/sui/multisig';
import { publicKeyFromSuiBytes } from '@mysten/sui/verify';
import { fromBase64 } from '@mysten/sui/utils';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_DIRECTORY = join(REPOSITORY_ROOT, 'move-robot');
const TOOL = join(REPOSITORY_ROOT, 'scripts', 'deploy-robot.mjs');
const RULES_CHECK = join(REPOSITORY_ROOT, 'scripts', 'check-robot-upgrade-rules.mjs');

const commandLineArguments = process.argv.slice(2);
function optionValue(name, fallback) {
  const index = commandLineArguments.indexOf(name);
  return index < 0 ? fallback : commandLineArguments[index + 1];
}
const [RPC_PORT_A, FAUCET_PORT_A, RPC_PORT_B, FAUCET_PORT_B] = optionValue('--ports', '9520,9521,9530,9531').split(',').map(Number);
const MARKDOWN_PATH = optionValue('--markdown', null);
const KEEP_WORK_DIRECTORY = commandLineArguments.includes('--keep-work-dir');
const NETWORK_START_TIMEOUT_MS = 300_000;
const sleep = (milliseconds) => new Promise((resolveSleep) => setTimeout(resolveSleep, milliseconds));

const workDirectory = mkdtempSync(join(tmpdir(), 'agentcivics-council-test-'));
const at = (...parts) => join(workDirectory, ...parts);

// ── local networks ───────────────────────────────────────────────────────
const runningNetworks = [];

function portAnswers(port) {
  return new Promise((resolvePort) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolvePort(true); });
    socket.once('error', () => resolvePort(false));
  });
}

async function startNetwork(label, rpcPort, faucetPort) {
  for (const port of [rpcPort, faucetPort]) {
    if (await portAnswers(port)) throw new Error(`Something already answers on 127.0.0.1:${port}; pick other ports with --ports.`);
  }
  const configDirectory = at(`network-${label}`);
  mkdirSync(configDirectory);
  const logPath = at(`network-${label}.log`);
  const logFile = openSync(logPath, 'a');
  const networkProcess = spawn('sui', ['start', '--force-regenesis', `--with-faucet=127.0.0.1:${faucetPort}`, '--fullnode-rpc-port', String(rpcPort), '--epoch-duration-ms', '3600000'], {
    env: { ...process.env, SUI_CONFIG_DIR: configDirectory, RUST_LOG: 'off' },
    stdio: ['ignore', logFile, logFile],
    detached: true,
  });
  runningNetworks.push(networkProcess);
  const rpcUrl = `http://127.0.0.1:${rpcPort}`;
  const client = new SuiGrpcClient({ network: 'localnet', baseUrl: rpcUrl });
  const startedAt = Date.now();
  while (Date.now() - startedAt < NETWORK_START_TIMEOUT_MS) {
    try {
      const { chainIdentifier } = await client.core.getChainIdentifier();
      if (chainIdentifier && await portAnswers(faucetPort)) {
        console.log(`Network ${label} ready on ${rpcUrl} (chain ${chainIdentifier}) after ${Math.round((Date.now() - startedAt) / 1000)} s`);
        return { label, rpcUrl, faucetUrl: `http://127.0.0.1:${faucetPort}`, client, chainIdentifier };
      }
    } catch {
      // not up yet
    }
    if (networkProcess.exitCode !== null) throw new Error(`sui start exited with code ${networkProcess.exitCode}; see ${logPath}`);
    await sleep(1000);
  }
  throw new Error(`Network ${label} did not answer within ${NETWORK_START_TIMEOUT_MS / 1000} s; see ${logPath}`);
}

function stopNetworks() {
  for (const networkProcess of runningNetworks.splice(0)) {
    if (networkProcess.exitCode === null) {
      try { process.kill(-networkProcess.pid, 'SIGTERM'); } catch { /* already gone */ }
    }
  }
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopNetworks(); process.exit(130); });

async function fund(network, address) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await requestSuiFromFaucetV2({ host: network.faucetUrl, recipient: address });
      break;
    } catch (error) {
      if (attempt >= 15) throw error;
      await sleep(2000);
    }
  }
  while ((await network.client.core.listCoins({ owner: address })).objects.length === 0) await sleep(500);
}

// ── members: each with their own key directory ───────────────────────────

/** A throwaway Sui client configuration holding only this member's key. */
function newMemberDirectory(name, rpcUrl) {
  const configDirectory = at('members', name);
  mkdirSync(configDirectory, { recursive: true });
  writeFileSync(join(configDirectory, 'sui.keystore'), '[]');
  writeFileSync(join(configDirectory, 'client.yaml'), [
    '---', 'keystore:', `  File: ${join(configDirectory, 'sui.keystore')}`, 'envs:', '  - alias: localnet',
    `    rpc: "${rpcUrl}"`, '    ws: ~', '    basic_auth: ~', 'active_env: localnet', 'active_address: ~', '',
  ].join('\n'));
  const output = execFileSync('sui', ['client', 'new-address', 'ed25519', name, '--json'], {
    encoding: 'utf8', env: { ...process.env, SUI_CONFIG_DIR: configDirectory }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  // The output also carries the recovery phrase; only the address is kept.
  const { address } = JSON.parse(output);
  return { name, address, configDirectory, files: (fileName) => join(configDirectory, '..', `${name}-files`, fileName) };
}

/** A directory for runs that sign nothing: no key at all. */
const keylessConfigDirectory = at('keyless');

// ── running the tool ─────────────────────────────────────────────────────
const results = [];

function runTool(member, toolArguments, extraEnvironment = {}) {
  const completed = spawnSync('node', [TOOL, ...toolArguments], {
    cwd: REPOSITORY_ROOT,
    encoding: 'utf8',
    env: { ...process.env, SUI_CONFIG_DIR: member?.configDirectory ?? keylessConfigDirectory, ...extraEnvironment },
    timeout: 600_000,
  });
  return { status: completed.status, output: `${completed.stdout ?? ''}${completed.stderr ?? ''}` };
}

/**
 * One row: runs the tool as `member` and compares the exit code (0 done,
 * 2 refused, 3 failed on chain) and, if given, a phrase the output must hold.
 */
function expectTool(section, description, member, toolArguments, { exit = 0, says = null, extraEnvironment = {} } = {}) {
  const { status, output } = runTool(member, toolArguments, extraEnvironment);
  const phrases = says === null ? [] : [].concat(says);
  const missingPhrase = phrases.find((phrase) => !output.includes(phrase));
  const passed = status === exit && !missingPhrase;
  const outcome = status === 0 ? 'done' : status === 2 ? 'refused' : status === 3 ? 'failed on chain' : `exit ${status}`;
  const expected = exit === 0 ? 'done' : exit === 2 ? 'refused' : exit === 3 ? 'failed on chain' : `exit ${exit}`;
  const lastLine = output.trim().split('\n').filter((line) => /REFUSED|FAILED|ERROR/.test(line)).pop() ?? output.trim().split('\n').pop() ?? '';
  results.push({ section, description, runBy: member?.name ?? 'nobody (no key)', expected, outcome, passed, detail: passed ? lastLine : `${missingPhrase ? `missing "${missingPhrase}"; ` : ''}${output.trim().slice(-1500)}` });
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${section} | ${description} [${member?.name ?? 'no key'}] expected=${expected} got=${outcome}${passed ? '' : `\n${output.trim().slice(-1500)}`}`);
  return { status, output, passed };
}

function expectFact(section, description, condition, detail = '') {
  results.push({ section, description, runBy: 'reader', expected: 'true', outcome: String(Boolean(condition)), passed: Boolean(condition), detail });
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${section} | ${description}${condition ? '' : `  ${detail}`}`);
}

/**
 * Reads Config from the test's own long-lived client. The node may close an
 * idle connection between two reads, so a failed fetch is retried.
 */
async function readConfig(network, configId) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return (await network.client.core.getObject({ objectId: configId, include: { json: true } })).object.json;
    } catch (error) {
      if (attempt >= 5) throw error;
      await sleep(1000);
    }
  }
}

const digestFrom = (output, label) => output.match(new RegExp(`${label}: ([1-9A-HJ-NP-Za-km-z]{43,44})`))?.[1];

// ── package versions ─────────────────────────────────────────────────────

/** A copy of move-robot with VERSION set, and optionally a new function so the code differs. */
function packageVersion(directoryName, versionNumber, marker = '', { changeAssertAdmin = false, changeCommitUpgrade = false } = {}) {
  const versionDirectory = at('packages', directoryName);
  cpSync(PACKAGE_DIRECTORY, versionDirectory, { recursive: true, filter: (sourcePath) => !sourcePath.startsWith(join(PACKAGE_DIRECTORY, 'build')) });
  const configPath = join(versionDirectory, 'sources', 'config.move');
  const source = readFileSync(configPath, 'utf8');
  if (!source.includes('const VERSION: u64 = 1;')) throw new Error('config.move no longer declares VERSION = 1; update this test');
  let changed = source.replace('const VERSION: u64 = 1;', `const VERSION: u64 = ${versionNumber};`);
  // A changed body (not only a comment) so the build differs even at the same VERSION.
  if (marker) changed = changed.replace('public fun max_text_bytes(): u64 { MAX_TEXT_BYTES }', `public fun max_text_bytes(): u64 { MAX_TEXT_BYTES }\n\npublic fun build_marker(): vector<u8> { b"${marker}" }`);
  if (changeAssertAdmin) changed = changed.replace('assert!(ctx.sender() == config.admin, ENotAdmin);', 'assert!(ctx.sender() == config.admin || ctx.sender() == @0xBAD, ENotAdmin);');
  if (changeCommitUpgrade) changed = changed.replace('upgrade_cap.commit_upgrade(receipt);', 'upgrade_cap.commit_upgrade(receipt);\n    let _unused = 0;');
  if (changed === source.replace('const VERSION: u64 = 1;', `const VERSION: u64 = ${versionNumber};`) && (changeAssertAdmin || changeCommitUpgrade)) throw new Error('the frozen-function mutation did not apply');
  writeFileSync(configPath, changed);
  return versionDirectory;
}

// ── isolation checks ─────────────────────────────────────────────────────
const USER_SUI_CONFIG = join(homedir(), '.sui', 'sui_config');
function snapshotUserSuiConfig() {
  if (!existsSync(USER_SUI_CONFIG)) return 'absent';
  return readdirSync(USER_SUI_CONFIG).sort().map((fileName) => `${fileName}:${statSync(join(USER_SUI_CONFIG, fileName)).mtimeMs}`).join('|');
}
const userSuiConfigBefore = snapshotUserSuiConfig();
const repositoryStatusBefore = execFileSync('git', ['status', '--porcelain', '--ignored', '--', 'move-robot'], { cwd: REPOSITORY_ROOT, encoding: 'utf8' });

// ── the run ──────────────────────────────────────────────────────────────
function expectRulesCheck(description, packageDirectory, { exit, says }) {
  const completed = spawnSync('node', [RULES_CHECK, '--package-dir', packageDirectory], { cwd: REPOSITORY_ROOT, encoding: 'utf8' });
  const output = `${completed.stdout}${completed.stderr}`;
  const passed = completed.status === exit && output.includes(says);
  results.push({ section: 'Upgrade rules', description, runBy: 'CI check', expected: exit === 0 ? 'pass' : 'fail', outcome: completed.status === 0 ? 'pass' : `fail (exit ${completed.status})`, passed, detail: output.trim() });
  console.log(`${passed ? 'PASS' : 'FAIL'}  Upgrade rules | ${description}${passed ? '' : `\n${output}`}`);
}

/** The two checks of scripts/check-robot-upgrade-rules.mjs, on copies of the package. No network. */
function upgradeRuleRows() {
  expectRulesCheck('the package as merged: both checks pass, nothing published yet', PACKAGE_DIRECTORY, { exit: 0, says: 'Nothing is published yet' });
  expectRulesCheck('commit_upgrade changed', packageVersion('rules-commit-changed', 1, '', { changeCommitUpgrade: true }), { exit: 1, says: 'commit_upgrade changed' });
  expectRulesCheck('assert_admin changed', packageVersion('rules-admin-changed', 1, '', { changeAssertAdmin: true }), { exit: 1, says: 'assert_admin changed' });
  const headCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPOSITORY_ROOT, encoding: 'utf8' }).trim();
  const withPublishedRecord = (directory, version) => {
    writeFileSync(join(directory, 'deployments.testnet.json'), JSON.stringify({ network: 'testnet', verifiedCommit: headCommit, publishedVersions: [{ version }] }));
    return directory;
  };
  expectRulesCheck('published at VERSION 1 (pretend record), sources unchanged', withPublishedRecord(packageVersion('rules-published-same', 1), 1), { exit: 0, says: 'are those of the published version 1' });
  expectRulesCheck('published at VERSION 1 (pretend record), sources changed, VERSION still 1', withPublishedRecord(packageVersion('rules-published-changed', 1, 'changed'), 1), { exit: 1, says: 'Raise VERSION' });
  expectRulesCheck('published at VERSION 1 (pretend record), sources changed, VERSION 2', withPublishedRecord(packageVersion('rules-published-raised', 2, 'raised'), 1), { exit: 0, says: 'VERSION 2 is above the last published version 1' });
}

async function main() {
  mkdirSync(keylessConfigDirectory, { recursive: true });
  upgradeRuleRows();
  const networkA = await startNetwork('A', RPC_PORT_A, FAUCET_PORT_A);
  const networkB = await startNetwork('B', RPC_PORT_B, FAUCET_PORT_B);
  const onA = ['--network', 'localnet', '--rpc', networkA.rpcUrl];
  const onB = ['--network', 'localnet', '--rpc', networkB.rpcUrl];

  const councilMembers = ['member-1', 'member-2', 'member-3'].map((name) => newMemberDirectory(name, networkA.rpcUrl));
  const successorMembers = ['successor-1', 'successor-2', 'successor-3'].map((name) => newMemberDirectory(name, networkA.rpcUrl));
  const [memberOne, memberTwo, memberThree] = councilMembers;
  const [successorOne, successorTwo, successorThree] = successorMembers;
  for (const member of [...councilMembers, ...successorMembers]) mkdirSync(member.files(''), { recursive: true });

  // ── forming the councils ──
  const publicKeys = new Map();
  for (const member of [...councilMembers, ...successorMembers]) {
    const { output } = expectTool('Council', `${member.name} reads their own public key (my-key)`, member, ['my-key', '--address', member.address], { says: 'Public key of' });
    publicKeys.set(member.name, output.match(/: ([A-Za-z0-9+/=]{40,})\s*$/m)[1]);
    expectFact('Council', `${member.name}: my-key printed no private key`, !/suiprivkey|privateKey/i.test(output), output);
  }
  const formCouncil = (members, label) => {
    const addresses = members.map((member) => {
      const { output } = expectTool('Council', `${member.name} forms the ${label} address on their own machine`, member,
        ['council-address', '--threshold', '2', ...members.flatMap((other) => ['--member', publicKeys.get(other.name)]), '--out', member.files(`${label}.json`)],
        { says: 'Council address:' });
      return output.match(/Council address: (0x[0-9a-f]{64})/)[1];
    });
    expectFact('Council', `all three members of the ${label} got the same address`, new Set(addresses).size === 1, addresses.join(' '));
    return addresses[0];
  };
  const councilAddress = formCouncil(councilMembers, 'council');
  const successorAddress = formCouncil(successorMembers, 'successor-council');
  const expectedCouncil = MultiSigPublicKey.fromPublicKeys({ threshold: 2, publicKeys: councilMembers.map((member) => ({ publicKey: publicKeyFromSuiBytes(publicKeys.get(member.name)), weight: 1 })) }).toSuiAddress();
  expectFact('Council', 'the council address is the 2-of-3 multisig of the three keys', councilAddress === expectedCouncil, `${councilAddress} vs ${expectedCouncil}`);
  const councilFile = (member) => member.files('council.json');
  const successorFile = (member) => member.files('successor-council.json');
  // The current council receives the successor's council file, and checks
  // that its keys give the address the successor announced.
  for (const member of councilMembers) {
    writeFileSync(successorFile(member), readFileSync(successorFile(successorOne)));
    const { output } = runTool(member, ['council-address', '--threshold', '2', ...successorMembers.flatMap((other) => ['--member', publicKeys.get(other.name)])]);
    expectFact('Council', `${member.name} recomputes the successor council's address from its keys`, output.includes(successorAddress), output.slice(0, 200));
  }

  // ── guards that refuse before any node is contacted ──
  const guardEnvelope = at('guard-envelope.json');
  expectTool('Guards', 'mainnet is refused outright', memberOne, ['prepare', 'publish', '--network', 'mainnet', '--council', councilFile(memberOne), '--out', guardEnvelope], { exit: 2, says: 'mainnet is refused outright' });
  expectTool('Guards', 'no --network named', memberOne, ['prepare', 'publish', '--council', councilFile(memberOne), '--out', guardEnvelope], { exit: 2, says: '--network is required' });
  // GH_TOKEN is set to an invalid value so the lookup of role-check evidence
  // cannot succeed; the refusal comes before any testnet node is contacted.
  expectTool('Guards', 'testnet named, but no role check passed on this commit in CI', memberOne,
    ['prepare', 'publish', '--network', 'testnet', '--council', councilFile(memberOne), '--out', guardEnvelope],
    { exit: 2, says: 'REFUSED', extraEnvironment: { GH_TOKEN: 'invalid-token-for-the-test' } });
  expectTool('Guards', 'a localnet RPC that is not on this machine', memberOne, ['prepare', 'publish', '--network', 'localnet', '--rpc', 'https://fullnode.testnet.sui.io:443', '--council', councilFile(memberOne), '--out', guardEnvelope], { exit: 2, says: 'must be on this machine' });
  expectTool('Guards', 'a single-key "council" (threshold 1)', memberOne, ['council-address', '--threshold', '1', '--member', publicKeys.get('member-1'), '--member', publicKeys.get('member-2')], { exit: 2, says: 'threshold must be at least 2' });
  expectTool('Guards', 'a council where one key reaches the threshold alone', memberOne, ['council-address', '--threshold', '2', '--member', publicKeys.get('member-1'), '--weight', '2', '--member', publicKeys.get('member-2'), '--weight', '1'], { exit: 2, says: 'single-key address in disguise' });
  const forgedCouncilPath = at('forged-council.json');
  const forgedCouncil = JSON.parse(readFileSync(councilFile(memberOne), 'utf8'));
  forgedCouncil.address = memberOne.address;
  writeFileSync(forgedCouncilPath, JSON.stringify(forgedCouncil));
  expectTool('Guards', 'a council file whose address is a single member\'s', memberOne, ['prepare', 'publish', ...onA, '--council', forgedCouncilPath, '--out', guardEnvelope], { exit: 2, says: 'Do not use this file' });
  expectTool('Guards', 'an output file inside the repository, on localnet', memberOne, ['prepare', 'publish', ...onA, '--council', councilFile(memberOne), '--out', join(REPOSITORY_ROOT, 'move-robot', 'envelope.json')], { exit: 2, says: 'inside the repository' });

  await fund(networkA, councilAddress);
  await fund(networkA, councilAddress);
  await fund(networkA, successorAddress);
  await fund(networkB, councilAddress);

  // ── publish ──
  const signAll = (envelope, members, extraArguments, { network = onA, label = '', exit = 0, says = 'Signed.', digest } = {}) => members.map((member) => {
    const signaturePath = member.files(`${label}-signature-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
    expectTool(label, `${member.name} inspects and signs on their own machine`, member,
      ['sign', envelope, ...network, ...extraArguments(member), '--address', member.address, '--approve', digest, '--out', signaturePath], { exit, says });
    return signaturePath;
  });
  const prepare = (section, description, member, step, stepArguments, { exit = 0, says = null } = {}) => {
    const envelopePath = member.files(`${step}-${results.length}.json`);
    const { output, passed } = expectTool(section, description, member, ['prepare', step, ...onA, ...stepArguments, '--out', envelopePath], { exit, says });
    return { envelopePath, digest: digestFrom(output, 'Transaction digest to announce to the council'), passed };
  };
  const councilArguments = (member) => ['--council', councilFile(member)];
  const deploymentA = (member) => member.files('deployment-A.json');
  const deploymentB = (member) => member.files('deployment-B.json');

  const publishA = prepare('Publish', 'member-1 prepares the publish', memberOne, 'publish', councilArguments(memberOne), { says: 'Package digest' });
  expectTool('Publish', 'member-2 inspects the publish bytes: same package digest from their own build', memberTwo, ['inspect', publishA.envelopePath, ...onA, ...councilArguments(memberTwo)], { says: ['The bytes match your own rebuild', publishA.digest] });
  const [publishSignatureOne, publishSignatureTwo] = signAll(publishA.envelopePath, [memberOne, memberTwo], councilArguments, { label: 'Publish', digest: publishA.digest });
  expectTool('Refusals', 'execute with one signature of three', memberOne, ['execute', publishA.envelopePath, ...onA, ...councilArguments(memberOne), '--deployment', deploymentA(memberOne), '--signature', publishSignatureOne], { exit: 2, says: 'the council needs 2' });
  expectTool('Refusals', 'execute with the same member\'s signature twice', memberOne, ['execute', publishA.envelopePath, ...onA, ...councilArguments(memberOne), '--deployment', deploymentA(memberOne), '--signature', publishSignatureOne, '--signature', publishSignatureOne], { exit: 2, says: 'has already signed' });
  const publishRun = expectTool('Publish', 'execute with two signatures of three', memberThree, ['execute', publishA.envelopePath, ...onA, ...councilArguments(memberThree), '--deployment', deploymentA(memberThree), '--signature', publishSignatureOne, '--signature', publishSignatureTwo], { says: 'Executed publish' });
  const publishDigest = digestFrom(publishRun.output, 'Executed publish');
  const deploymentRecord = JSON.parse(readFileSync(deploymentA(memberThree), 'utf8'));

  // ── before the deposit: verify fails, every later step is refused ──
  for (const member of [memberOne, memberTwo]) {
    expectTool('Before verify', `${member.name} runs verify --from-publish before the deposit: fails, and says why`, member,
      ['verify', ...onA, ...councilArguments(member), '--deployment', deploymentA(member), '--from-publish', publishDigest], { exit: 2, says: 'no upgrade key deposited yet' });
  }
  const versionTwoDirectory = packageVersion('v2', 2, 'v2');
  const versionThreeDirectory = packageVersion('v3', 3, 'v3');
  const versionFourDirectory = packageVersion('v4', 4, 'v4');
  const versionOneChanged = packageVersion('v1-changed', 1, 'changed-but-not-raised');
  const versionTwoChanged = packageVersion('v2-changed', 2, 'v2-changed');
  const beforeVerify = [
    ['set-fee', ['--kind', 'certification', '--mist', '2000000']],
    ['propose-admin', ['--to-council', successorFile(memberOne)]],
    ['cancel-admin', []],
    ['upgrade', ['--package-dir', versionTwoDirectory]],
  ];
  for (const [step, stepArguments] of beforeVerify) {
    prepare('Before verify', `${step} before the deposit`, memberOne, step, [...councilArguments(memberOne), '--deployment', deploymentA(memberOne), ...stepArguments], { exit: 2, says: 'Verify has not passed' });
  }
  prepare('Before verify', 'migrate before the deposit', memberOne, 'migrate', [...councilArguments(memberOne), '--deployment', deploymentA(memberOne)], { exit: 2, says: 'Migrate is only for the state right after an upgrade' });

  // ── a second, half-finished run: its key must never reach run A ──
  const publishB = prepare('Two runs', 'member-1 prepares a second publish (run B)', memberOne, 'publish', councilArguments(memberOne));
  const publishBSignatures = signAll(publishB.envelopePath, [memberTwo, memberThree], councilArguments, { label: 'Two runs', digest: publishB.digest });
  const publishBRun = expectTool('Two runs', 'run B is executed', memberOne, ['execute', publishB.envelopePath, ...onA, ...councilArguments(memberOne), '--deployment', deploymentB(memberOne), ...publishBSignatures.flatMap((path) => ['--signature', path])], { says: 'Executed publish' });
  const runBRecord = JSON.parse(readFileSync(deploymentB(memberOne), 'utf8'));
  expectFact('Two runs', 'run B has its own package, Config and upgrade key', Boolean(publishBRun.passed) && runBRecord.upgradeCapId !== deploymentRecord.upgradeCapId && runBRecord.configId !== deploymentRecord.configId, JSON.stringify(runBRecord));
  prepare('Refusals', "deposit run B's upgrade key into run A's Config", memberOne, 'deposit', [...councilArguments(memberOne), '--deployment', deploymentA(memberOne), '--upgrade-cap', runBRecord.upgradeCapId], { exit: 2, says: 'belongs to package' });
  const depositB = prepare('Two runs', "member-1 prepares run B's deposit", memberOne, 'deposit', [...councilArguments(memberOne), '--deployment', deploymentB(memberOne)]);
  expectTool('Refusals', "member-2, whose record is run A, is handed run B's deposit", memberTwo, ['sign', depositB.envelopePath, ...onA, ...councilArguments(memberTwo), '--deployment', deploymentA(memberTwo), '--address', memberTwo.address, '--approve', depositB.digest, '--out', memberTwo.files('mixed.json')], { exit: 2, says: 'two runs mixed up' });

  // ── deposit ──
  const depositA = prepare('Deposit', "member-1 prepares the deposit of run A's key", memberOne, 'deposit', [...councilArguments(memberOne), '--deployment', deploymentA(memberOne)], { says: 'deposit_upgrade_cap' });
  const depositSignatures = signAll(depositA.envelopePath, [memberTwo, memberThree], (member) => [...councilArguments(member), '--deployment', deploymentA(member)], { label: 'Deposit', digest: depositA.digest });
  expectTool('Deposit', 'execute the deposit', memberOne, ['execute', depositA.envelopePath, ...onA, ...councilArguments(memberOne), '--deployment', deploymentA(memberOne), ...depositSignatures.flatMap((path) => ['--signature', path])], { says: 'Executed deposit' });
  prepare('Before verify', 'set a fee after the deposit, before verify', memberOne, 'set-fee', [...councilArguments(memberOne), '--deployment', deploymentA(memberOne), '--kind', 'certification', '--mist', '2000000'], { exit: 2, says: 'Verify has not passed' });

  // ── verify, by every member on their own machine ──
  for (const member of councilMembers) {
    expectTool('Verify', `${member.name} verifies: Config holds this package's key, the admin is the council, the code is this commit`, member,
      ['verify', ...onA, ...councilArguments(member), '--deployment', deploymentA(member)], { says: ['Verify passed', "pass  Config's admin is this council", 'pass  The latest package is the one built from this checkout'] });
  }
  expectTool('Verify', 'a member verifies against the wrong council file: fails', memberOne, ['verify', ...onA, '--council', successorFile(memberOne), '--deployment', deploymentA(memberOne)], { exit: 2, says: "FAIL  Config's admin is this council" });
  // That failed verify cleared member-1's record; verify again with the right council.
  expectTool('Verify', 'member-1 verifies again with the right council', memberOne, ['verify', ...onA, ...councilArguments(memberOne), '--deployment', deploymentA(memberOne)], { says: 'Verify passed' });

  // ── bytes for another network ──
  const feeArguments = (mist) => (member) => [...councilArguments(member), '--deployment', deploymentA(member), '--kind', 'certification', '--mist', String(mist)];
  const feeOne = prepare('Set a fee', 'member-1 prepares a certification fee of 0.002 SUI', memberOne, 'set-fee', feeArguments(2_000_000)(memberOne), { says: 'set_certification_fee' });
  expectTool('Refusals', "a member's node is another network than the bytes", memberTwo, ['sign', feeOne.envelopePath, ...onB, ...feeArguments(2_000_000)(memberTwo), '--address', memberTwo.address, '--approve', feeOne.digest, '--out', memberTwo.files('wrong-network.json')], { exit: 2, says: 'These bytes are for another network' });
  const feeOneEnvelope = JSON.parse(readFileSync(feeOne.envelopePath, 'utf8'));
  // A publish prepared on network B, its envelope edited to claim network A.
  const publishOnB = at('publish-on-network-B.json');
  expectTool('Refusals', 'member-1 prepares a publish on network B', memberOne, ['prepare', 'publish', ...onB, ...councilArguments(memberOne), '--out', publishOnB]);
  const publishOnBEnvelope = JSON.parse(readFileSync(publishOnB, 'utf8'));
  const forgedNetworkEnvelope = at('publish-on-B-claiming-A.json');
  writeFileSync(forgedNetworkEnvelope, JSON.stringify({ ...publishOnBEnvelope, chainIdentifier: networkA.chainIdentifier }));
  expectTool('Refusals', "network B's publish bytes, the envelope edited to claim network A", memberTwo, ['sign', forgedNetworkEnvelope, ...onA, ...councilArguments(memberTwo), '--address', memberTwo.address, '--approve', publishOnBEnvelope.transactionDigest, '--out', memberTwo.files('forged-network.json')], { exit: 2, says: 'the bytes are for chain' });
  const feeOneSignatures = signAll(feeOne.envelopePath, [memberTwo, memberThree], feeArguments(2_000_000), { label: 'Set a fee', digest: feeOne.digest });
  expectTool('Refusals', 'execute the signed bytes against network B', memberOne, ['execute', feeOne.envelopePath, ...onB, ...feeArguments(2_000_000)(memberOne), ...feeOneSignatures.flatMap((path) => ['--signature', path])], { exit: 2, says: 'These bytes are for another network' });
  // Bypassing the tool: submit the fully signed bytes to network B directly.
  const combined = MultiSigPublicKey.fromPublicKeys({ threshold: 2, publicKeys: councilMembers.map((member) => ({ publicKey: publicKeyFromSuiBytes(publicKeys.get(member.name)), weight: 1 })) })
    .combinePartialSignatures(feeOneSignatures.map((path) => JSON.parse(readFileSync(path, 'utf8')).signature));
  let replayOutcome = 'executed';
  try {
    await networkB.client.core.executeTransaction({ transaction: fromBase64(feeOneEnvelope.transactionBytes), signatures: [combined] });
  } catch (error) {
    replayOutcome = decodeURIComponent(error.message ?? String(error));
  }
  expectFact('Refusals', 'the fully signed bytes, sent to network B without the tool, are rejected by network B', /chain ID|does not match network chain/i.test(replayOutcome), replayOutcome.slice(0, 300));
  expectTool('Set a fee', 'execute the fee on network A', memberOne, ['execute', feeOne.envelopePath, ...onA, ...feeArguments(2_000_000)(memberOne), ...feeOneSignatures.flatMap((path) => ['--signature', path])], { says: 'Executed set-fee' });
  const configAfterFee = (await readConfig(networkA, deploymentRecord.configId));
  expectFact('Set a fee', 'Config shows the certification fee of 2,000,000 MIST', String(configAfterFee.certification_fee) === '2000000', JSON.stringify(configAfterFee.certification_fee));

  // ── doctored bytes and signatures over other bytes ──
  const announcedFee = prepare('Doctored bytes', 'member-1 prepares a fee of 0.003 SUI and announces its digest', memberOne, 'set-fee', feeArguments(3_000_000)(memberOne));
  const swappedFee = prepare('Doctored bytes', 'someone prepares a fee of 0.9 SUI', memberOne, 'set-fee', feeArguments(900_000_000)(memberOne));
  const doctoredPath = at('doctored-envelope.json');
  const announcedEnvelope = JSON.parse(readFileSync(announcedFee.envelopePath, 'utf8'));
  const swappedEnvelope = JSON.parse(readFileSync(swappedFee.envelopePath, 'utf8'));
  writeFileSync(doctoredPath, JSON.stringify({ ...announcedEnvelope, transactionBytes: swappedEnvelope.transactionBytes }));
  expectTool('Refusals', 'inspect: the announced envelope with the 0.9 SUI bytes swapped in', memberTwo, ['inspect', doctoredPath, ...onA, ...feeArguments(3_000_000)(memberTwo)], { exit: 2, says: 'Do NOT sign' });
  expectTool('Refusals', 'sign: the same doctored envelope, with the announced digest', memberTwo, ['sign', doctoredPath, ...onA, ...feeArguments(3_000_000)(memberTwo), '--address', memberTwo.address, '--approve', announcedFee.digest, '--out', memberTwo.files('doctored.json')], { exit: 2, says: 'not what your own data gives' });
  writeFileSync(doctoredPath, JSON.stringify({ ...swappedEnvelope, claims: announcedEnvelope.claims, transactionDigest: swappedEnvelope.transactionDigest }));
  expectTool('Refusals', 'sign: a consistent 0.9 SUI envelope, the member types the announced 0.003 SUI', memberTwo, ['sign', doctoredPath, ...onA, ...feeArguments(3_000_000)(memberTwo), '--address', memberTwo.address, '--approve', announcedFee.digest, '--out', memberTwo.files('doctored-2.json')], { exit: 2, says: 'not what your own data gives' });
  expectTool('Refusals', 'sign: the 0.9 SUI envelope as it is, approved with the announced digest', memberTwo, ['sign', swappedFee.envelopePath, ...onA, ...feeArguments(900_000_000)(memberTwo), '--address', memberTwo.address, '--approve', announcedFee.digest, '--out', memberTwo.files('doctored-3.json')], { exit: 2, says: 'These are not the bytes that were announced' });
  const [announcedSignature] = signAll(announcedFee.envelopePath, [memberTwo], feeArguments(3_000_000), { label: 'Doctored bytes', digest: announcedFee.digest });
  const [otherBytesSignature] = signAll(swappedFee.envelopePath, [memberThree], feeArguments(900_000_000), { label: 'Doctored bytes', digest: swappedFee.digest });
  expectTool('Refusals', 'execute the 0.003 SUI bytes with one signature over the 0.9 SUI bytes', memberOne, ['execute', announcedFee.envelopePath, ...onA, ...feeArguments(3_000_000)(memberOne), '--signature', announcedSignature, '--signature', otherBytesSignature], { exit: 2, says: 'it was made over other bytes' });
  const [announcedSignatureThree] = signAll(announcedFee.envelopePath, [memberThree], feeArguments(3_000_000), { label: 'Doctored bytes', digest: announcedFee.digest });
  expectTool('Set a fee', 'execute the announced 0.003 SUI fee with two matching signatures', memberOne, ['execute', announcedFee.envelopePath, ...onA, ...feeArguments(3_000_000)(memberOne), '--signature', announcedSignature, '--signature', announcedSignatureThree], { says: 'Executed set-fee' });
  expectTool('Refusals', 'execute the same envelope again (its gas coin is spent)', memberOne, ['execute', announcedFee.envelopePath, ...onA, ...feeArguments(3_000_000)(memberOne), '--signature', announcedSignature, '--signature', announcedSignatureThree], { exit: 2, says: 'stale bytes' });

  // ── upgrades ──
  const upgradeArguments = (directory, deployment = deploymentA, council = councilFile) => (member) => ['--council', council(member), '--deployment', deployment(member), '--package-dir', directory];
  prepare('Refusals', 'an upgrade whose code changed but VERSION was not raised', memberOne, 'upgrade', upgradeArguments(versionOneChanged)(memberOne), { exit: 2, says: 'Raise VERSION' });
  const runUpgrade = async (label, directory, members, { deployment = deploymentA, council = councilFile, expectedVersion }) => {
    const [preparer, ...signers] = members;
    const envelope = prepare(label, `${preparer.name} prepares the upgrade to VERSION ${expectedVersion}`, preparer, 'upgrade', upgradeArguments(directory, deployment, council)(preparer), { says: 'New package digest' });
    const signatures = signAll(envelope.envelopePath, signers, upgradeArguments(directory, deployment, council), { label, digest: envelope.digest });
    expectTool(label, 'execute: authorize, upgrade and commit through Config', preparer, ['execute', envelope.envelopePath, ...onA, ...upgradeArguments(directory, deployment, council)(preparer), ...signatures.flatMap((path) => ['--signature', path])], { says: 'Executed upgrade' });
    prepare(label, 'set a fee between upgrade and migrate', preparer, 'set-fee', ['--council', council(preparer), '--deployment', deployment(preparer), '--kind', 'permit', '--mist', '5000000'], { exit: 2, says: 'Verify has not passed' });
    for (const member of signers) {
      expectTool(label, `${member.name} verifies before migrate: only the version is behind`, member, ['verify', ...onA, '--council', council(member), '--deployment', deployment(member), '--package-dir', directory], { exit: 2, says: 'run migrate' });
    }
    const migrateEnvelope = prepare(label, `${preparer.name} prepares migrate`, preparer, 'migrate', upgradeArguments(directory, deployment, council)(preparer), { says: '::config::migrate' });
    const migrateSignatures = signAll(migrateEnvelope.envelopePath, signers, upgradeArguments(directory, deployment, council), { label, digest: migrateEnvelope.digest });
    expectTool(label, 'execute migrate', preparer, ['execute', migrateEnvelope.envelopePath, ...onA, ...upgradeArguments(directory, deployment, council)(preparer), ...migrateSignatures.flatMap((path) => ['--signature', path])], { says: 'Executed migrate' });
    for (const member of members) {
      expectTool(label, `${member.name} verifies after migrate`, member, ['verify', ...onA, '--council', council(member), '--deployment', deployment(member), '--package-dir', directory], { says: 'Verify passed' });
    }
    const config = (await readConfig(networkA, deploymentRecord.configId));
    expectFact(label, `Config is at version ${expectedVersion}`, Number(config.version) === expectedVersion, String(config.version));
  };
  await runUpgrade('Upgrade 1', versionTwoDirectory, [memberOne, memberTwo, memberThree], { expectedVersion: 2 });
  prepare('Refusals', 'a second upgrade at the same VERSION 2', memberOne, 'upgrade', upgradeArguments(versionTwoChanged)(memberOne), { exit: 2, says: 'Raise VERSION' });
  prepare('Refusals', 'an upgrade (VERSION 3) that changes assert_admin', memberOne, 'upgrade', upgradeArguments(packageVersion('v3-admin-changed', 3, 'v3', { changeAssertAdmin: true }))(memberOne), { exit: 2, says: 'stays callable in every published version' });
  await runUpgrade('Upgrade 2', versionThreeDirectory, [memberTwo, memberThree, memberOne], { expectedVersion: 3 });

  // ── admin hand-over to the successor council ──
  const handoverArguments = (member) => [...councilArguments(member), '--deployment', deploymentA(member)];
  const forgedSingleKeyCouncil = at('single-key-council.json');
  writeFileSync(forgedSingleKeyCouncil, JSON.stringify({ format: 'agentcivics-robot-council/1', address: memberOne.address, threshold: 1, members: [{ publicKey: publicKeys.get('member-1'), weight: 1, address: memberOne.address }] }));
  prepare('Refusals', 'propose a single key as the next admin', memberOne, 'propose-admin', [...handoverArguments(memberOne), '--to-council', forgedSingleKeyCouncil], { exit: 2, says: 'threshold must be at least 2' });
  const runCouncilStep = (label, step, preparer, signers, extraArguments, says) => {
    const envelope = prepare(label, `${preparer.name} prepares ${step}`, preparer, step, extraArguments(preparer), { says });
    const signatures = signAll(envelope.envelopePath, signers, extraArguments, { label, digest: envelope.digest });
    return expectTool(label, `execute ${step}`, preparer, ['execute', envelope.envelopePath, ...onA, ...extraArguments(preparer), ...signatures.flatMap((path) => ['--signature', path])], { says: `Executed ${step}` });
  };
  const proposeArguments = (member) => [...handoverArguments(member), '--to-council', successorFile(member)];
  runCouncilStep('Hand-over', 'propose-admin', memberOne, [memberTwo, memberThree], proposeArguments, 'propose_admin');
  runCouncilStep('Hand-over', 'cancel-admin', memberTwo, [memberOne, memberThree], handoverArguments, 'cancel_admin_handover');
  // The successor members build their own records from the publish digest,
  // and verify them against the council that is admin today.
  const currentCouncilCopy = (member) => member.files('current-council.json');
  for (const member of successorMembers) {
    writeFileSync(currentCouncilCopy(member), readFileSync(councilFile(memberOne)));
    const { output } = runTool(member, ['council-address', '--threshold', '2', ...councilMembers.flatMap((other) => ['--member', publicKeys.get(other.name)])]);
    expectFact('Hand-over', `${member.name} recomputes the current council's address from its keys`, output.includes(councilAddress), output.slice(0, 200));
    expectTool('Hand-over', `${member.name} builds and verifies their own record against the current council`, member,
      ['verify', ...onA, '--council', currentCouncilCopy(member), '--deployment', deploymentA(member), '--from-publish', publishDigest, '--package-dir', versionThreeDirectory], { says: 'Verify passed' });
  }
  const acceptArguments = (member) => ['--council', successorFile(member), '--current-council', currentCouncilCopy(member), '--deployment', deploymentA(member)];
  prepare('Refusals', 'the successor accepts with no proposal pending (it was cancelled)', successorOne, 'accept-admin', acceptArguments(successorOne), { exit: 2, says: 'not this council' });
  runCouncilStep('Hand-over', 'propose-admin', memberThree, [memberOne, memberTwo], proposeArguments, 'propose_admin');
  for (const member of successorMembers) {
    expectTool('Hand-over', `${member.name} verifies again after the new proposal`, member, ['verify', ...onA, '--council', currentCouncilCopy(member), '--deployment', deploymentA(member), '--package-dir', versionThreeDirectory], { says: ['Verify passed', `pending admin: ${successorAddress}`] });
  }
  runCouncilStep('Hand-over', 'accept-admin', successorOne, [successorTwo, successorThree], acceptArguments, 'accept_admin');
  prepare('Refusals', 'the former council sets a fee after the hand-over', memberOne, 'set-fee', feeArguments(4_000_000)(memberOne), { exit: 2, says: "Config's admin is" });
  expectTool('Hand-over', 'the former council verifies: the admin is no longer them', memberTwo, ['verify', ...onA, ...councilArguments(memberTwo), '--deployment', deploymentA(memberTwo), '--package-dir', versionThreeDirectory], { exit: 2, says: "FAIL  Config's admin is this council" });
  for (const member of successorMembers) {
    expectTool('Hand-over', `${member.name} verifies with their own council as admin`, member, ['verify', ...onA, '--council', successorFile(member), '--deployment', deploymentA(member), '--package-dir', versionThreeDirectory], { says: 'Verify passed' });
  }
  prepare('Refusals', 'the former council prepares an upgrade after the hand-over', memberOne, 'upgrade', upgradeArguments(versionFourDirectory)(memberOne), { exit: 2, says: "Config's admin is" });
  await runUpgrade('Successor upgrade', versionFourDirectory, [successorTwo, successorThree, successorOne], { council: successorFile, expectedVersion: 4 });
  runCouncilStep('Successor fee', 'set-fee', successorThree, [successorOne, successorTwo], (member) => ['--council', successorFile(member), '--deployment', deploymentA(member), '--kind', 'permit', '--mist', '1500000'], 'set_permit_fee');

  // ── what a reader sees at the end, and isolation ──
  const finalConfig = (await readConfig(networkA, deploymentRecord.configId));
  expectFact('End state', 'Config: version 4, admin the successor council, permit fee 1,500,000 MIST, no pending admin',
    Number(finalConfig.version) === 4 && finalConfig.admin === successorAddress && String(finalConfig.permit_fee) === '1500000' && finalConfig.pending_admin == null,
    JSON.stringify({ version: finalConfig.version, admin: finalConfig.admin, permit_fee: finalConfig.permit_fee, pending_admin: finalConfig.pending_admin }));
  expectFact('Isolation', 'no deployments.localnet.json (a local run writes nothing into the repository)', !existsSync(join(PACKAGE_DIRECTORY, 'deployments.localnet.json')), '');
  const repositoryStatusAfter = execFileSync('git', ['status', '--porcelain', '--ignored', '--', 'move-robot'], { cwd: REPOSITORY_ROOT, encoding: 'utf8' });
  expectFact('Isolation', 'move-robot/ is byte-for-byte as before the run (git status, ignored files included)', repositoryStatusAfter === repositoryStatusBefore, `${repositoryStatusBefore} → ${repositoryStatusAfter}`);
  expectFact('Isolation', '~/.sui/sui_config was not touched by this run', snapshotUserSuiConfig() === userSuiConfigBefore, USER_SUI_CONFIG);
  // Every file the tool wrote (council, envelope, signature and deployment
  // files) holds only the fields of its format, and none holds a key.
  const ALLOWED_FIELDS = {
    'agentcivics-robot-council/1': ['format', 'address', 'threshold', 'members'],
    'agentcivics-robot-envelope/1': ['format', 'step', 'network', 'chainIdentifier', 'council', 'deploymentConfig', 'claims', 'transactionDigest', 'transactionBytes', 'preparedAt'],
    'agentcivics-robot-signature/1': ['format', 'network', 'chainIdentifier', 'step', 'transactionDigest', 'signer', 'publicKey', 'signature'],
    'agentcivics-robot-deployment/1': ['format', 'network', 'chainIdentifier', 'publishTransaction', 'originalPackage', 'configId', 'directoryId', 'upgradeCapId', 'latestPackage', 'verified', 'publishedVersions'],
  };
  const toolFiles = [...councilMembers, ...successorMembers].flatMap((member) => readdirSync(member.files('')).map((fileName) => member.files(fileName)));
  const unexpected = toolFiles.filter((path) => {
    const text = readFileSync(path, 'utf8');
    const content = JSON.parse(text);
    const allowed = ALLOWED_FIELDS[content.format];
    return !allowed || Object.keys(content).some((field) => !allowed.includes(field)) || /suiprivkey/i.test(text);
  });
  expectFact('Isolation', `the ${toolFiles.length} files the tool wrote hold only council, envelope, signature and deployment fields, and no key`, toolFiles.length > 50 && unexpected.length === 0, unexpected.join(', '));
}

// ── report ───────────────────────────────────────────────────────────────
function markdownReport() {
  const lines = ['| # | Section | What | Run by | Expected | Got | |', '|---|---|---|---|---|---|---|'];
  results.forEach((result, index) => {
    lines.push(`| ${index + 1} | ${result.section} | ${result.description.replaceAll('|', '\\|')} | ${result.runBy} | ${result.expected} | ${result.outcome} | ${result.passed ? 'pass' : '**FAIL**'} |`);
  });
  return lines.join('\n');
}

let exitCode = 1;
try {
  await main();
  const failed = results.filter((result) => !result.passed);
  const refusals = results.filter((result) => result.expected === 'refused').length;
  console.log(`\n${results.length - failed.length} of ${results.length} checks behaved as expected (${refusals} expected refusals)`);
  if (failed.length) {
    console.log('Mismatches:');
    for (const result of failed) console.log(`  - ${result.section} | ${result.description}: expected ${result.expected}, got ${result.outcome}`);
  }
  exitCode = failed.length ? 1 : 0;
} catch (error) {
  console.error(`Council tooling test stopped: ${error.stack ?? error.message}`);
  exitCode = 1;
} finally {
  if (MARKDOWN_PATH) writeFileSync(MARKDOWN_PATH, markdownReport());
  stopNetworks();
  if (KEEP_WORK_DIRECTORY) console.log(`--keep-work-dir: files kept in ${workDirectory}`);
  else rmSync(workDirectory, { recursive: true, force: true });
}
process.exit(exitCode);
