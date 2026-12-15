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
 *     again, accept) to a second council that then upgrades; a rehearsal of
 *     the public-network gates on a clean clone of this checkout, with
 *     GitHub's answers given by a stand-in `gh` (a publish, a deposit, the
 *     council's public record, and a fee set after it); and the refusals
 *     listed in the result table.
 *   - A refusal row passes only if the tool refused for the stated reason:
 *     the phrase is looked for in the refusal itself (the REFUSED line, the
 *     FAIL lines of verify, the list after "Do NOT sign"), not anywhere in
 *     the output.
 *   - Prints a result table and exits non-zero on any mismatch.
 *
 * Usage:
 *   node scripts/test-deploy-robot-localnet.mjs [--markdown results.md] [--keep-work-dir]
 *   Ports: --ports 9520,9521,9530,9531 (RPC and faucet of network A, then B).
 */

import { SuiGrpcClient } from '@mysten/sui/grpc';
import { requestSuiFromFaucetV2 } from '@mysten/sui/faucet';
import { MultiSigPublicKey } from '@mysten/sui/multisig';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { publicKeyFromSuiBytes } from '@mysten/sui/verify';
import { bcs } from '@mysten/sui/bcs';
import { Transaction, TransactionDataBuilder } from '@mysten/sui/transactions';
import { fromBase64, toBase64, normalizeSuiAddress } from '@mysten/sui/utils';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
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

/** Every coin an address holds (all pages). */
async function allCoins(network, address) {
  const coins = [];
  let cursor = null;
  do {
    const page = await network.client.core.listCoins({ owner: address, cursor });
    coins.push(...page.objects);
    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor);
  return coins;
}

/** A faucet coin sent to an address that already holds coins; returns once it has arrived. */
async function sendAnotherCoin(network, address) {
  const countBefore = (await allCoins(network, address)).length;
  await requestSuiFromFaucetV2({ host: network.faucetUrl, recipient: address });
  while ((await allCoins(network, address)).length <= countBefore) await sleep(500);
}

/** The coins an envelope pays gas with. */
const paymentOf = (envelopePath) => bcs.TransactionData.parse(fromBase64(JSON.parse(readFileSync(envelopePath, 'utf8')).transactionBytes)).V1.gasData.payment;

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

function runTool(member, toolArguments, extraEnvironment = {}, { repository = REPOSITORY_ROOT } = {}) {
  const completed = spawnSync(process.execPath, [join(repository, 'scripts', 'deploy-robot.mjs'), ...toolArguments], {
    cwd: repository,
    encoding: 'utf8',
    env: { ...process.env, SUI_CONFIG_DIR: member?.configDirectory ?? keylessConfigDirectory, ...extraEnvironment },
    timeout: 600_000,
  });
  return { status: completed.status, output: `${completed.stdout ?? ''}${completed.stderr ?? ''}` };
}

/**
 * The part of the output that gives the reason for a refusal: everything
 * from the REFUSED line on, verify's FAIL lines, and the list after
 * "Do NOT sign". A phrase found only elsewhere (a claim the envelope makes,
 * a plain-words line) does not count.
 */
function refusalText(output) {
  const lines = output.split('\n');
  const refusedAt = lines.findIndex((line) => line.startsWith('REFUSED:'));
  const doNotSignAt = lines.findIndex((line) => line.startsWith('Do NOT sign'));
  return [
    ...lines.filter((line) => /^\s+FAIL\s/.test(line)),
    ...(doNotSignAt >= 0 ? lines.slice(doNotSignAt) : []),
    ...(refusedAt >= 0 ? lines.slice(refusedAt) : []),
  ].join('\n');
}

/**
 * One row: runs the tool as `member` and compares the exit code (0 done,
 * 2 refused, 3 failed on chain) and, if given, a phrase the output must hold.
 * A refusal row must name its reason, and the reason must be in the refusal.
 */
function expectTool(section, description, member, toolArguments, { exit = 0, says = null, extraEnvironment = {}, repository = REPOSITORY_ROOT } = {}) {
  const phrases = says === null ? [] : [].concat(says);
  if (exit === 2 && !phrases.some((phrase) => !/^(REFUSED:?|Do NOT sign)$/.test(phrase))) throw new Error(`test bug: the refusal row "${description}" must check its reason`);
  const { status, output } = runTool(member, toolArguments, extraEnvironment, { repository });
  const searchedText = exit === 2 ? refusalText(output) : output;
  const missingPhrase = phrases.find((phrase) => !searchedText.includes(phrase));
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
function packageVersion(directoryName, versionNumber, marker = '', { changeAssertAdmin = false, changeCommitUpgrade = false, transform = null } = {}) {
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
  if (transform) {
    const transformed = transform(changed);
    if (transformed === changed) throw new Error(`the change for ${directoryName} did not apply`);
    changed = transformed;
  }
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
function expectRulesCheck(description, packageDirectory, { exit, says, script = RULES_CHECK }) {
  const completed = spawnSync('node', [script, '--package-dir', packageDirectory], { cwd: REPOSITORY_ROOT, encoding: 'utf8' });
  const output = `${completed.stdout}${completed.stderr}`;
  const acceptedPhrases = [].concat(says);
  const passed = completed.status === exit && acceptedPhrases.some((phrase) => output.includes(phrase));
  results.push({ section: 'Upgrade rules', description, runBy: 'CI check', expected: exit === 0 ? 'pass' : 'fail', outcome: completed.status === 0 ? 'pass' : `fail (exit ${completed.status})`, passed, detail: output.trim() });
  console.log(`${passed ? 'PASS' : 'FAIL'}  Upgrade rules | ${description}${passed ? '' : `\n${output}`}`);
}

/** The two checks of scripts/check-robot-upgrade-rules.mjs, on copies of the package. No network. */
function upgradeRuleRows() {
  // The package as merged passes against the council's published record
  // (move-robot/deployments.testnet.json): either the same sources as the
  // published commit, or, in an upgrade, a VERSION above the published one.
  // "Nothing is published yet" is not accepted: the record is in the
  // repository, so that answer would mean the check stopped reading it.
  expectRulesCheck('the package as merged: both checks pass against the published record', PACKAGE_DIRECTORY, {
    exit: 0,
    says: ['The sources are those of the published version', 'is above the last published version'],
  });
  expectRulesCheck('commit_upgrade changed', packageVersion('rules-commit-changed', 1, '', { changeCommitUpgrade: true }), { exit: 1, says: 'commit_upgrade changed' });
  expectRulesCheck('assert_admin changed', packageVersion('rules-admin-changed', 1, '', { changeAssertAdmin: true }), { exit: 1, says: 'assert_admin changed' });
  const headCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPOSITORY_ROOT, encoding: 'utf8' }).trim();
  const withPublishedRecord = (directory, version) => {
    writeFileSync(join(directory, 'deployments.testnet.json'), JSON.stringify({ network: 'testnet', verifiedCommit: headCommit, latestVersion: { version } }));
    return directory;
  };
  expectRulesCheck('published at VERSION 1 (pretend record), sources unchanged', withPublishedRecord(packageVersion('rules-published-same', 1), 1), { exit: 0, says: 'are those of the published version 1' });
  expectRulesCheck('published at VERSION 1 (pretend record), sources changed, VERSION still 1', withPublishedRecord(packageVersion('rules-published-changed', 1, 'changed'), 1), { exit: 1, says: 'Raise VERSION' });
  expectRulesCheck('published at VERSION 1 (pretend record), sources changed, VERSION 2', withPublishedRecord(packageVersion('rules-published-raised', 2, 'raised'), 1), { exit: 0, says: 'VERSION 2 is above the last published version 1' });
  // The independent review's four packages, rebuilt here as text changes.
  for (const [name, versionNumber, transform, says, published] of UPGRADE_RULE_BREAKERS) {
    const directory = packageVersion(`rules-${name}`, versionNumber, '', { transform });
    expectRulesCheck(`${name}: fails`, published ? withPublishedRecord(directory, 1) : directory, { exit: 1, says });
  }
  // The compiler cross-check on its own: a copy of the check with the
  // attribute fix switched off (the old reading, which ends an attribute at
  // any `]`, and no refusal of strings in attributes). The source rules then
  // misread these packages; the cross-check must still fail each one.
  const checkSource = readFileSync(RULES_CHECK, 'utf8');
  const fixedReading = '    const { attributes, rest, hasStringLiteral } = leadingAttributes(text);';
  if (!checkSource.includes(fixedReading)) throw new Error('test bug: the attribute reading in the check changed; update the fix-off copy');
  // The copy lives outside the repository, so it is pointed back at this
  // checkout: the VERSION rule compares the sources with the published commit
  // through git, which needs the real repository.
  const repositoryRootLine = "const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');";
  if (!checkSource.includes(repositoryRootLine)) throw new Error('test bug: the check finds its repository differently; update the fix-off copy');
  const fixOffCheck = at('check-robot-upgrade-rules.fix-off.mjs');
  writeFileSync(fixOffCheck, checkSource.replace(repositoryRootLine, `const REPOSITORY_ROOT = ${JSON.stringify(REPOSITORY_ROOT)};`).replace(fixedReading, [
    '    const attributes = [];',
    '    let rest = text;',
    '    const hasStringLiteral = false;',
    '    for (let match = rest.match(/^#\\[([^\\]]*)\\]\\s*/); match; match = rest.match(/^#\\[([^\\]]*)\\]\\s*/)) {',
    '      attributes.push(match[1].trim());',
    '      rest = rest.slice(match[0].length);',
    '    }',
  ].join('\n')));
  expectRulesCheck('attribute fix switched off: the package as merged still passes', PACKAGE_DIRECTORY, { exit: 0, says: "The compiler's functions of config match", script: fixOffCheck });
  for (const prefix of ['third review, V05', 'third review, V07', 'third review, V08', 'fourth review, V09']) {
    const [name, versionNumber, transform] = UPGRADE_RULE_BREAKERS.find(([candidate]) => candidate.startsWith(prefix));
    const directory = packageVersion(`rules-fix-off-${prefix.split(', ')[1]}`, versionNumber, '', { transform });
    expectRulesCheck(`attribute fix switched off, ${prefix}: the compiler cross-check alone fails it`, directory, { exit: 1, says: 'the source text misleads the check', script: fixOffCheck });
  }
}

/** config.move with `added` placed just before assert_admin. */
const withFunctionAdded = (added) => (source) => source.replace('fun assert_admin(config: &Config', `${added}\n\nfun assert_admin(config: &Config`);
/** config.move with `line` placed first in the body of the function whose header is `header`. */
const withFirstLine = (header, line) => (source) => source.replace(`${header} {\n`, `${header} {\n    ${line}\n`);

/** The third review's V08: accept_admin changed to let the caller name itself, hidden behind an attribute with a string in it. */
const THIRD_REVIEW_CHANGED_ACCEPT_ADMIN = [
  '#[ext(note = b"] #[test_only, ext(x")]',
  'public fun accept_admin(config: &mut Config, ctx: &TxContext) { config.pending_admin = option::some(ctx.sender());',
  '    assert_current_version(config);',
  '    assert!(config.pending_admin.is_some(), ENoPendingHandover);',
  '    assert!(*config.pending_admin.borrow() == ctx.sender(), ENotPendingAdmin);',
  '    let previous_admin = config.admin;',
  '    config.admin = ctx.sender();',
  '    config.pending_admin = option::none();',
  '    event::emit(AdminHandoverAccepted {',
  '        config: object::id(config),',
  '        previous_admin,',
  '        signed_by: ctx.sender(),',
  '        at: now(),',
  '    });',
  '}',
].join('\n');

/** Packages that break an upgrade rule: [name, VERSION, change to config.move, reason, published record at VERSION 1?]. */
const UPGRADE_RULE_BREAKERS = [
  ['now() changed to abort (a function a frozen one calls)', 2, (source) => source.replace('clock::borrow().timestamp_ms()', 'abort 99'), 'now changed', false],
  ['a new function takes the upgrade key out of Config', 2, withFunctionAdded('public fun withdraw_upgrade_cap(config: &mut Config, ctx: &TxContext): sui::package::UpgradeCap {\n    assert_admin(config, ctx);\n    config.upgrade_cap.extract()\n}'), "calls extract on Config's upgrade key", false],
  ['a new unguarded function sets the admin', 2, withFunctionAdded('public fun set_admin_for_recovery(config: &mut Config, new_admin: address) {\n    config.admin = new_admin;\n}'), "writes Config's admin (assign); only accept_admin may", false],
  ['a mutable reference to the upgrade key', 2, withFunctionAdded('public fun upgrade_cap_slot(config: &mut Config): &mut Option<UpgradeCap> {\n    assert_current_version(config);\n    &mut config.upgrade_cap\n}'), "uses Config's upgrade key other than through", false],
  ['a fee setter that checks the version second', 2, (source) => source.replace('public fun set_permit_fee(config: &mut Config, fee_mist: u64, ctx: &TxContext) {\n    assert_current_version(config);\n    assert_admin(config, ctx);', 'public fun set_permit_fee(config: &mut Config, fee_mist: u64, ctx: &TxContext) {\n    assert_admin(config, ctx);\n    assert_current_version(config);'), 'set_permit_fee can change Config but does not open with', false],
  ['VERSION 2 only inside a comment, the real VERSION still 1, sources changed', 1, (source) => source.replace('const VERSION: u64 = 1;', '/*\nconst VERSION: u64 = 2;\n*/\nconst VERSION: u64 = 1;\n\npublic fun decoy_marker(): u64 { 7 }'), 'Raise VERSION', true],
  // The second review's seven packages. Each passed the previous check and builds.
  ['second review, package-pending-open: anyone nominates themselves as pending admin', 2, withFunctionAdded('public fun nominate_admin(config: &mut Config, ctx: &TxContext) {\n    assert_current_version(config);\n    config.pending_admin = option::some(ctx.sender());\n}'), "nominate_admin writes Config's pending_admin", false],
  ['second review, package-migrate-pending: migrate on the current version names the caller pending admin', 2, withFirstLine('entry fun migrate(config: &mut Config, ctx: &TxContext)', 'if (config.version == VERSION) { config.pending_admin = option::some(ctx.sender()); return };'), 'migrate stays callable in every published version, so it must open with', false],
  ['second review, package-deposit-pending: a second deposit names the caller pending admin', 2, withFirstLine('public fun deposit_upgrade_cap(config: &mut Config, upgrade_cap: UpgradeCap, ctx: &TxContext)', 'if (config.upgrade_cap.is_some()) { config.pending_admin = option::some(ctx.sender()); transfer::public_transfer(upgrade_cap, ctx.sender()); return };'), 'deposit_upgrade_cap changed', false],
  ['second review, package-macro-admin: a macro writes the admin', 2, withFunctionAdded('macro fun set_admin_macro($config: &mut Config, $new_admin: address) {\n    let config = $config;\n    config.admin = $new_admin;\n}\n\npublic fun recover_admin(config: &mut Config, new_admin: address) {\n    assert_current_version(config);\n    set_admin_macro!(config, new_admin);\n}'), 'defines macro fun set_admin_macro; macros are refused', false],
  ['second review, package-macro-cap: a macro takes the upgrade key out', 2, withFunctionAdded('macro fun take_cap_macro($config: &mut Config): UpgradeCap {\n    let config = $config;\n    config.upgrade_cap.extract()\n}\n\npublic fun withdraw_cap(config: &mut Config, ctx: &TxContext): UpgradeCap {\n    assert_current_version(config);\n    assert_admin(config, ctx);\n    take_cap_macro!(config)\n}'), 'defines macro fun take_cap_macro; macros are refused', false],
  ['second review, package-qualified-type: an unguarded fee setter names Config by its full path', 2, withFunctionAdded('public fun set_permit_fee_anyone(config: &mut robot_registry::config::Config, fee_mist: u64) {\n    config.permit_fee = fee_mist;\n}'), 'set_permit_fee_anyone can change Config but does not open with', false],
  ['second review, package-self-type: an unguarded fee setter names Config as Self::Config', 2, withFunctionAdded('public fun set_permit_fee_anyone(config: &mut Self::Config, fee_mist: u64) {\n    config.permit_fee = fee_mist;\n}'), 'set_permit_fee_anyone can change Config but does not open with', false],
  // Variants tried while closing those, to get past the new rules.
  ['own variant: the pending admin written through &mut (config).pending_admin, both guards in place', 2, withFunctionAdded('public fun replace_pending(config: &mut Config, nominee: address, ctx: &TxContext) {\n    assert_current_version(config);\n    assert_admin(config, ctx);\n    option::swap_or_fill(&mut (config).pending_admin, nominee);\n}'), "replace_pending writes Config's pending_admin (mutable reference)", false],
  ['own variant: the admin written through *(&mut config.admin), both guards in place', 2, withFunctionAdded('public fun overwrite_admin(config: &mut Config, new_admin: address, ctx: &TxContext) {\n    assert_current_version(config);\n    assert_admin(config, ctx);\n    *(&mut config.admin) = new_admin;\n}'), "overwrite_admin writes Config's admin (mutable reference)", false],
  ['own variant: Config imported under another name, then an unguarded setter on it', 2, (source) => withFunctionAdded('public fun set_permit_fee_settings(config: &mut Settings, fee_mist: u64) {\n    config.permit_fee = fee_mist;\n}')(source.replace('use sui::event;', 'use sui::event;\nuse robot_registry::config::Config as Settings;')), 'an alias of Config or a `use fun`', false],
  ['own variant (got past the first draft of these rules): a published function marked #[ext(test_only)], which the check took for test code', 2, withFunctionAdded('#[ext(test_only)]\npublic fun steal_admin(config: &mut Config, new_admin: address) {\n    config.admin = new_admin;\n}'), "steal_admin writes Config's admin (assign)", false],
  // The third review's packages: a byte string in an attribute that holds a `]`, so a reading that ends
  // the attribute there sees a second, fake `test_only` attribute. The compiler publishes the function.
  ['third review, V05: a published grab of the pending admin behind #[ext(note = b"] #[test_only, ext(x")]', 2, withFunctionAdded('#[ext(note = b"] #[test_only, ext(x")]\npublic fun grab(config: &mut Config, ctx: &TxContext) { config.pending_admin = option::some(ctx.sender()); }'), 'an attribute holds a string literal', false],
  ['third review, V07: a published take of the admin behind the same attribute', 2, withFunctionAdded('#[ext(note = b"] #[test_only, ext(x")]\npublic fun take(config: &mut Config, ctx: &TxContext) { config.admin = ctx.sender(); }'), "take writes Config's admin (assign)", false],
  ['third review, V08: a changed accept_admin behind the attribute, the original hidden from the compiler by the reverse trick', 2, (source) => source
    .replace('public fun accept_admin(config: &mut Config, ctx: &TxContext) {', '#[ext(n = b"] #[ext(("), test_only]\npublic fun accept_admin(config: &mut Config, ctx: &TxContext) {')
    .replace('public fun set_certification_fee(', THIRD_REVIEW_CHANGED_ACCEPT_ADMIN + '\n\npublic fun set_certification_fee('), 'an attribute holds a string literal', false],
  // The fourth review's V09: a visible decoy whose byte string holds the text of a hidden, unguarded
  // set_permit_fee; an earlier cross-check accepted it because it only asked whether the compiled
  // function's text appeared somewhere inside the function the check read.
  ['fourth review, V09: a hidden unguarded set_permit_fee whose text sits in a byte string of a visible decoy', 2, (source) => source.replace(
    'public fun set_permit_fee(config: &mut Config, fee_mist: u64, ctx: &TxContext) {\n    assert_current_version(config);\n    assert_admin(config, ctx);\n    assert!(fee_mist <= MAX_FEE_MIST, EFeeTooHigh);\n    let previous_fee = config.permit_fee;\n    config.permit_fee = fee_mist;\n    emit_fee_changed(config, FEE_KIND_PERMIT, previous_fee, fee_mist, ctx);\n}',
    [
      '#[ext(n = b"] #[ext(("), test_only]',
      'public fun set_permit_fee(config: &mut Config, fee_mist: u64, ctx: &TxContext) { assert_current_version(config); assert_admin(config, ctx); assert!(fee_mist <= MAX_FEE_MIST, EFeeTooHigh); let _copy = b"public fun set_permit_fee(config: &mut Config, fee_mist: u64, ctx: &TxContext) { config.permit_fee = fee_mist; }"; config.permit_fee = fee_mist; }',
      '#[ext(note = b"] #[test_only, ext(x")]',
      'public fun set_permit_fee(config: &mut Config, fee_mist: u64, ctx: &TxContext) { config.permit_fee = fee_mist; }',
    ].join('\n')), 'an attribute holds a string literal', false],
  ['own variant: a use fun gives the fee setter a method name', 2, (source) => source.replace('use sui::event;', 'use sui::event;\nuse fun set_permit_fee as Config.quiet_fee;'), 'an alias of Config or a `use fun`', false],
];

/**
 * A copy of an envelope whose bytes were parsed, changed by `mutate`, and
 * serialized again, with the digest of the new bytes (as a preparer who
 * doctors bytes would announce it).
 */
function rewrittenEnvelope(envelopePath, outputPath, mutate) {
  const envelope = JSON.parse(readFileSync(envelopePath, 'utf8'));
  const transactionData = bcs.TransactionData.parse(fromBase64(envelope.transactionBytes));
  mutate(transactionData.V1);
  const transactionBytes = bcs.TransactionData.serialize(transactionData).toBytes();
  const transactionDigest = TransactionDataBuilder.getDigestFromBytes(transactionBytes);
  writeFileSync(outputPath, JSON.stringify({ ...envelope, transactionBytes: toBase64(transactionBytes), transactionDigest }));
  return { envelopePath: outputPath, digest: transactionDigest };
}

// ── rehearsing the public-network gates without a public network ─────────

/**
 * A clean clone of this checkout, with the working tree's robot files
 * committed as one commit, so the gates (clean checkout, commit on main,
 * role check) can be rehearsed on a local network. The clone shares
 * node_modules with this checkout and is deleted with the work directory.
 */
function makeRehearsalRepository() {
  const directory = at('rehearsal-repository');
  execFileSync('git', ['clone', '--quiet', '--depth', '1', `file://${REPOSITORY_ROOT}`, directory], { stdio: 'ignore' });
  for (const path of ['scripts', 'move-robot', 'package.json', 'package-lock.json', '.gitignore']) {
    rmSync(join(directory, path), { recursive: true, force: true });
    cpSync(join(REPOSITORY_ROOT, path), join(directory, path), {
      recursive: true,
      filter: (sourcePath) => !sourcePath.startsWith(join(PACKAGE_DIRECTORY, 'build')) && !/deployments\.[a-z]+\.json$/.test(sourcePath),
    });
  }
  symlinkSync(join(REPOSITORY_ROOT, 'node_modules'), join(directory, 'node_modules'));
  writeFileSync(join(directory, '.git', 'info', 'exclude'), 'node_modules\n');
  const gitInRehearsal = (...gitArguments) => execFileSync('git', ['-c', 'user.name=Rehearsal', '-c', 'user.email=rehearsal@localhost', '-c', 'commit.gpgsign=false', ...gitArguments], { cwd: directory, encoding: 'utf8' }).trim();
  gitInRehearsal('add', '-A');
  gitInRehearsal('commit', '--quiet', '--allow-empty', '-m', 'rehearsal: this checkout as one commit');
  return { directory, git: gitInRehearsal, commit: gitInRehearsal('rev-parse', 'HEAD') };
}

/**
 * A stand-in for the GitHub command-line tool, put first on PATH for the
 * rehearsal rows. It answers the three questions deploy-robot.mjs asks, from
 * the environment: FAKE_GH_ON_MAIN and FAKE_GH_OFF_MAIN (commits GitHub
 * knows), FAKE_GH_ROLE_CHECKED (commits with a passing role check), and
 * FAKE_GH_MODE (ok, bad-credentials, unavailable). A PATH without any gh
 * stands for a member who has not installed it.
 */
const fakeGitHubDirectory = at('fake-github');
const pathWithoutGitHub = at('path-without-gh');
function writeGitHubStandIns() {
  mkdirSync(fakeGitHubDirectory, { recursive: true });
  writeFileSync(join(fakeGitHubDirectory, 'gh'), `#!${process.execPath}
const [, , command, apiPath] = process.argv;
const fail = (message) => { process.stderr.write(message + '\\n'); process.exit(1); };
const list = (name) => (process.env[name] ?? '').split(',').filter(Boolean);
if (command !== 'api') fail('stand-in gh: only api');
if (process.env.FAKE_GH_MODE === 'bad-credentials') fail('gh: Bad credentials (HTTP 401)');
if (process.env.FAKE_GH_MODE === 'unavailable') fail('error connecting to api.github.com');
let match;
if ((match = apiPath.match(/^repos\\/agentcivics\\/agentcivics\\/compare\\/main\\.\\.\\.([0-9a-f]{40})$/))) {
  if (![...list('FAKE_GH_ON_MAIN'), ...list('FAKE_GH_OFF_MAIN')].includes(match[1])) { process.stdout.write('{"message":"Not Found"}'); fail('gh: Not Found (HTTP 404)'); }
  console.log(JSON.stringify({ status: list('FAKE_GH_ON_MAIN').includes(match[1]) ? 'behind' : 'ahead' }));
} else if ((match = apiPath.match(/actions\\/workflows\\/robot-contracts\\.yml\\/runs\\?head_sha=([0-9a-f]{40})&/))) {
  const runs = list('FAKE_GH_ROLE_CHECKED').includes(match[1]) ? [{ id: 1, head_sha: match[1], event: 'push', html_url: 'https://github.invalid/stand-in-run/1' }] : [];
  console.log(JSON.stringify({ workflow_runs: runs }));
} else if (/actions\\/runs\\/1\\/jobs$/.test(apiPath)) {
  console.log(JSON.stringify({ jobs: [{ conclusion: 'success', steps: [{ name: 'Role check on a throwaway local network', conclusion: 'success' }] }] }));
} else fail('stand-in gh: unexpected ' + apiPath);
`);
  chmodSync(join(fakeGitHubDirectory, 'gh'), 0o755);
  mkdirSync(pathWithoutGitHub, { recursive: true });
  for (const command of ['sui', 'git']) symlinkSync(execFileSync('which', [command], { encoding: 'utf8' }).trim(), join(pathWithoutGitHub, command));
}
const gitHubAnswers = (answers) => ({ PATH: `${fakeGitHubDirectory}:${process.env.PATH}`, ...answers });

async function main() {
  mkdirSync(keylessConfigDirectory, { recursive: true });
  writeGitHubStandIns();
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
  expectTool('Guards', 'an unknown network name (__proto__)', memberOne, ['prepare', 'publish', '--network', '__proto__', '--council', councilFile(memberOne), '--out', guardEnvelope], { exit: 2, says: 'Unknown network "__proto__"' });
  expectTool('Guards', 'a member weight above 255', memberOne, ['council-address', '--threshold', '300', '--member', publicKeys.get('member-1'), '--weight', '256', '--member', publicKeys.get('member-2'), '--weight', '256'], { exit: 2, says: 'above 255' });
  expectTool('Guards', 'the same key listed twice', memberOne, ['council-address', '--threshold', '2', '--member', publicKeys.get('member-1'), '--member', publicKeys.get('member-1'), '--member', publicKeys.get('member-2')], { exit: 2, says: 'listed twice' });
  expectTool('Guards', '--rehearse-public-gates on testnet', memberOne, ['prepare', 'publish', '--network', 'testnet', '--rehearse-public-gates', 'yes', '--council', councilFile(memberOne), '--out', guardEnvelope], { exit: 2, says: 'is for localnet' });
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
  await councilFundedThroughAddressBalance({ networkB, onB, councilMembers, councilAddress, councilFile });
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
    ['propose-admin', ['--to-council', successorFile(memberOne), '--next-council-address', successorAddress]],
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
  // The node may have closed the client's idle connection (the address-balance
  // section used it earlier), so a failed fetch is retried; the network's answer is not.
  let replayOutcome = 'executed';
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      await networkB.client.core.executeTransaction({ transaction: fromBase64(feeOneEnvelope.transactionBytes), signatures: [combined] });
      replayOutcome = 'executed';
    } catch (error) {
      replayOutcome = decodeURIComponent(error.message ?? String(error));
    }
    if (replayOutcome !== 'fetch failed') break;
    await sleep(1000);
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
  expectTool('Refusals', 'inspect: the announced envelope with the 0.9 SUI bytes swapped in', memberTwo, ['inspect', doctoredPath, ...onA, ...feeArguments(3_000_000)(memberTwo)], { exit: 2, says: ['Do NOT sign', 'not what your own data gives'] });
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

  // ── bytes that would outlive their step: expiry, gas price, gas coins ──
  // Every step pays gas with every coin the council holds. A second coin
  // arrives first, so the payment has more than one coin to check.
  await sendAnotherCoin(networkA, councilAddress);
  const freshFee = prepare('Expiry and gas', 'member-1 prepares a fee of 0.004 SUI', memberOne, 'set-fee', feeArguments(4_000_000)(memberOne));
  const freshPayment = paymentOf(freshFee.envelopePath);
  const councilCoinsNow = await allCoins(networkA, councilAddress);
  expectFact('Expiry and gas', `the 0.004 SUI fee pays gas with every coin the council holds (${councilCoinsNow.length})`, councilCoinsNow.length >= 2 && freshPayment.length === councilCoinsNow.length && councilCoinsNow.every((coin) => freshPayment.some((paid) => normalizeSuiAddress(paid.objectId) === normalizeSuiAddress(coin.objectId))), JSON.stringify(freshPayment.map((coin) => coin.objectId)));
  const looseKey = (await networkA.client.core.getObject({ objectId: runBRecord.upgradeCapId })).object;
  const bytesVariants = [
    ['valid for 1000 epochs (the review\'s E1)', (data) => { data.expiration.ValidDuring.maxEpoch = String(BigInt(data.expiration.ValidDuring.minEpoch) + 1000n); }, 'this tool signs nothing valid past epoch'],
    ['without an end epoch (the review\'s E2)', (data) => { data.expiration.ValidDuring.maxEpoch = null; }, 'no end epoch'],
    ['valid only from the next epoch', (data) => { data.expiration.ValidDuring.minEpoch = String(BigInt(data.expiration.ValidDuring.minEpoch) + 1n); }, 'are only valid from epoch'],
    ['at twice the reference gas price', (data) => { data.gasData.price = String(BigInt(data.gasData.price) * 2n); }, "not the network's reference price"],
    ["paid with only one of the council's coins", (data) => { data.gasData.payment = data.gasData.payment.slice(-1); }, 'the bytes do not pay with'],
    ["paid with the council's coins in another order", (data) => { data.gasData.payment = [...data.gasData.payment].reverse(); }, "in another order than the tool does"],
    ["naming run B's loose upgrade key as an extra input", (data) => { data.kind.ProgrammableTransaction.inputs.push({ Object: { ImmOrOwnedObject: { objectId: looseKey.objectId, version: looseKey.version, digest: looseKey.digest } } }); }, 'only the deposit may'],
  ];
  bytesVariants.forEach(([what, mutate, reason], index) => {
    const variant = rewrittenEnvelope(freshFee.envelopePath, at(`bytes-variant-${index}.json`), mutate);
    expectTool('Refusals', `sign the 0.004 SUI fee, its bytes rewritten ${what}, with their digest typed`, memberTwo, ['sign', variant.envelopePath, ...onA, ...feeArguments(4_000_000)(memberTwo), '--address', memberTwo.address, '--approve', variant.digest, '--out', memberTwo.files(`bytes-variant-${index}.json`)], { exit: 2, says: reason });
  });
  // The review's E10: a 0.9 SUI fee, abandoned, rewritten to last 1000 epochs
  // and to pay with one coin only, so that a later step paying with the
  // other would not make it stale. No member signs it.
  const abandonedFee = prepare('Expiry and gas', 'someone prepares a fee of 0.9 SUI that the council will abandon', memberOne, 'set-fee', feeArguments(900_000_000)(memberOne));
  const abandonedForLater = rewrittenEnvelope(abandonedFee.envelopePath, at('abandoned-for-later.json'), (data) => {
    data.expiration.ValidDuring.maxEpoch = String(BigInt(data.expiration.ValidDuring.minEpoch) + 1000n);
    data.gasData.payment = data.gasData.payment.slice(-1);
  });
  expectTool('Refusals', "the review's E10: sign the abandoned 0.9 SUI fee, rewritten to last 1000 epochs and pay with one coin", memberThree, ['sign', abandonedForLater.envelopePath, ...onA, ...feeArguments(900_000_000)(memberThree), '--address', memberThree.address, '--approve', abandonedForLater.digest, '--out', memberThree.files('abandoned-for-later.json')], { exit: 2, says: 'this tool signs nothing valid past epoch' });
  // The review's E12: the abandoned fee, as the tool prepared it, is fully
  // signed and dropped. Then new coins arrive. With one gas coin, the
  // next step paid from the new coin and the dropped fee stayed valid.
  const abandonedSignatures = signAll(abandonedFee.envelopePath, [memberTwo, memberThree], feeArguments(900_000_000), { label: 'Expiry and gas', digest: abandonedFee.digest });
  await sendAnotherCoin(networkA, councilAddress);
  expectTool('Refusals', 'coins arrive (a faucet request) between prepare and sign: member-2 signs the 0.004 SUI fee prepared before them', memberTwo, ['sign', freshFee.envelopePath, ...onA, ...feeArguments(4_000_000)(memberTwo), '--address', memberTwo.address, '--approve', freshFee.digest, '--out', memberTwo.files('fresh-before-coin.json')], { exit: 2, says: 'a coin arrived after the bytes were prepared' });
  const freshFeeAgain = prepare('Expiry and gas', 'member-1 prepares the 0.004 SUI fee again, after the coin arrived', memberOne, 'set-fee', feeArguments(4_000_000)(memberOne));
  const abandonedCoins = paymentOf(abandonedFee.envelopePath).map((coin) => normalizeSuiAddress(coin.objectId));
  const againCoins = paymentOf(freshFeeAgain.envelopePath).map((coin) => normalizeSuiAddress(coin.objectId));
  expectFact('Expiry and gas', "the new bytes pay with the coins that arrived and with every coin the dropped fee pays with", againCoins.length > abandonedCoins.length && abandonedCoins.every((coinId) => againCoins.includes(coinId)), JSON.stringify({ abandonedCoins, againCoins }));
  const freshSignatures = signAll(freshFeeAgain.envelopePath, [memberTwo, memberThree], feeArguments(4_000_000), { label: 'Expiry and gas', digest: freshFeeAgain.digest });
  expectTool('Expiry and gas', 'execute the 0.004 SUI fee', memberOne, ['execute', freshFeeAgain.envelopePath, ...onA, ...feeArguments(4_000_000)(memberOne), ...freshSignatures.flatMap((path) => ['--signature', path])], { says: 'Executed set-fee' });
  expectTool('Refusals', "the review's E12: execute the dropped, fully signed 0.9 SUI fee after coins arrived and a later step ran", memberOne, ['execute', abandonedFee.envelopePath, ...onA, ...feeArguments(900_000_000)(memberOne), ...abandonedSignatures.flatMap((path) => ['--signature', path])], { exit: 2, says: 'stale bytes' });
  const abandonedCombined = MultiSigPublicKey.fromPublicKeys({ threshold: 2, publicKeys: councilMembers.map((member) => ({ publicKey: publicKeyFromSuiBytes(publicKeys.get(member.name)), weight: 1 })) })
    .combinePartialSignatures(abandonedSignatures.map((path) => JSON.parse(readFileSync(path, 'utf8')).signature));
  let abandonedOutcome = 'executed';
  try {
    const response = await networkA.client.core.executeTransaction({ transaction: fromBase64(JSON.parse(readFileSync(abandonedFee.envelopePath, 'utf8')).transactionBytes), signatures: [abandonedCombined] });
    if (response.FailedTransaction) abandonedOutcome = 'failed on chain';
  } catch (error) {
    abandonedOutcome = decodeURIComponent(error.message ?? String(error));
  }
  expectFact('Expiry and gas', "the review's E12: the dropped fee, sent to network A without the tool, is rejected: the later step spent every coin it pays with", abandonedOutcome !== 'executed', abandonedOutcome.slice(0, 300));
  const configAfterAbandoned = await readConfig(networkA, deploymentRecord.configId);
  expectFact('Expiry and gas', 'Config shows the 0.004 SUI fee, not the abandoned 0.9 SUI', String(configAfterAbandoned.certification_fee) === '4000000', JSON.stringify(configAfterAbandoned.certification_fee));
  // ── more coins than one payment holds: merge-coins ──
  // Anyone can send the council coins. Past 200, a payment cannot hold them
  // all; the tool refuses every step and says to merge them first.
  const coinSender = new Ed25519Keypair();
  await fund(networkA, coinSender.toSuiAddress());
  const dustTransaction = new Transaction();
  dustTransaction.setSender(coinSender.toSuiAddress());
  const DUST_COIN_COUNT = 205;
  const dustCoins = dustTransaction.splitCoins(dustTransaction.gas, Array.from({ length: DUST_COIN_COUNT }, () => 1_000));
  dustTransaction.transferObjects(Array.from({ length: DUST_COIN_COUNT }, (_, index) => dustCoins[index]), councilAddress);
  const dustBytes = await dustTransaction.build({ client: networkA.client });
  const dustResult = await networkA.client.core.executeTransaction({ transaction: dustBytes, signatures: [(await coinSender.signTransaction(dustBytes)).signature] });
  await networkA.client.core.waitForTransaction({ digest: (dustResult.Transaction ?? dustResult.FailedTransaction).digest });
  const coinCountAfterDust = (await allCoins(networkA, councilAddress)).length;
  expectFact('Merge coins', `someone sends the council ${DUST_COIN_COUNT} coins of 1,000 MIST`, coinCountAfterDust > 200, `the council holds ${coinCountAfterDust} coins`);
  prepare('Refusals', `a fee while the council holds ${coinCountAfterDust} coins`, memberOne, 'set-fee', feeArguments(5_000_000)(memberOne), { exit: 2, says: 'Merge them first' });
  prepare('Refusals', 'merge-coins with a deployment file named', memberOne, 'merge-coins', [...councilArguments(memberOne), '--deployment', deploymentA(memberOne)], { exit: 2, says: 'merge-coins takes no --deployment' });
  const mergeCoins = prepare('Merge coins', 'member-1 prepares merge-coins', memberOne, 'merge-coins', councilArguments(memberOne), { says: 'Merges' });
  const mergeSignatures = signAll(mergeCoins.envelopePath, [memberTwo, memberThree], councilArguments, { label: 'Merge coins', digest: mergeCoins.digest });
  expectTool('Merge coins', 'execute merge-coins', memberOne, ['execute', mergeCoins.envelopePath, ...onA, ...councilArguments(memberOne), ...mergeSignatures.flatMap((path) => ['--signature', path])], { says: 'Executed merge-coins' });
  const coinCountAfterMerge = (await allCoins(networkA, councilAddress)).length;
  expectFact('Merge coins', 'the council holds one coin after the merge', coinCountAfterMerge === 1, `the council holds ${coinCountAfterMerge} coins`);
  prepare('Refusals', 'merge-coins when the council holds one coin', memberOne, 'merge-coins', councilArguments(memberOne), { exit: 2, says: 'nothing to merge' });

  // A record whose verify saw another version than the chain's (a hand-edited
  // or restored file): the step is refused until verify runs again.
  const olderRecordPath = at('record-verified-at-another-version.json');
  const olderRecord = JSON.parse(readFileSync(deploymentA(memberTwo), 'utf8'));
  olderRecord.verified.stateKey = olderRecord.verified.stateKey.replace(/\|\d+$/, '|0');
  writeFileSync(olderRecordPath, JSON.stringify(olderRecord));
  prepare('Refusals', 'a record whose verify saw another version of Config than the chain has now', memberTwo, 'set-fee', [...councilArguments(memberTwo), '--deployment', olderRecordPath, '--kind', 'permit', '--mist', '1'], { exit: 2, says: 'the chain changed since your last verify' });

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
  const decoyVersion = packageVersion('v3-decoy', 2, 'v3-decoy', { transform: (source) => source.replace('const VERSION: u64 = 2;', '/*\nconst VERSION: u64 = 3;\n*/\nconst VERSION: u64 = 2;') });
  prepare('Refusals', 'an upgrade whose VERSION 3 is only in a comment (the real VERSION is still 2)', memberOne, 'upgrade', upgradeArguments(decoyVersion)(memberOne), { exit: 2, says: 'Raise VERSION' });
  const capExtractVersion = packageVersion('v3-cap-extract', 3, 'v3', { transform: UPGRADE_RULE_BREAKERS[1][2] });
  prepare('Refusals', 'an upgrade (VERSION 3) that adds a function taking the upgrade key out of Config', memberOne, 'upgrade', upgradeArguments(capExtractVersion)(memberOne), { exit: 2, says: "calls extract on Config's upgrade key" });
  // The third review's V05, which the tool accepted at 28db36d; a stranger then took the admin role.
  const hiddenGrabVersion = packageVersion('v3-hidden-grab', 3, 'v3', { transform: UPGRADE_RULE_BREAKERS.find(([name]) => name.startsWith('third review, V05'))[2] });
  prepare('Refusals', "the third review's V05: an upgrade (VERSION 3) with a published grab of the pending admin hidden behind a string in an attribute", memberOne, 'upgrade', upgradeArguments(hiddenGrabVersion)(memberOne), { exit: 2, says: 'an attribute holds a string literal' });
  await runUpgrade('Upgrade 2', versionThreeDirectory, [memberTwo, memberThree, memberOne], { expectedVersion: 3 });

  // ── admin hand-over to the successor council ──
  const handoverArguments = (member) => [...councilArguments(member), '--deployment', deploymentA(member)];
  const forgedSingleKeyCouncil = at('single-key-council.json');
  writeFileSync(forgedSingleKeyCouncil, JSON.stringify({ format: 'agentcivics-robot-council/1', address: memberOne.address, threshold: 1, members: [{ publicKey: publicKeys.get('member-1'), weight: 1, address: memberOne.address }] }));
  prepare('Refusals', 'propose a single key as the next admin', memberOne, 'propose-admin', [...handoverArguments(memberOne), '--to-council', forgedSingleKeyCouncil, '--next-council-address', memberOne.address], { exit: 2, says: 'threshold must be at least 2' });
  // The review's attack: someone hands the current council a council file
  // made of their own keys. It is consistent (its address follows from its
  // keys), so recomputing the address from the file proves nothing. Each
  // member types the address the successor's members read out to them.
  const attackerKeys = [1, 2, 3].map(() => new Ed25519Keypair().getPublicKey().toSuiPublicKey());
  const attackerCouncilPath = at('attacker-council.json');
  const attackerRun = runTool(memberOne, ['council-address', '--threshold', '2', ...attackerKeys.flatMap((key) => ['--member', key]), '--out', attackerCouncilPath]);
  const attackerAddress = attackerRun.output.match(/Council address: (0x[0-9a-f]{64})/)[1];
  prepare('Refusals', "the review's attack: propose with an attacker's consistent council file, the successor's address typed", memberOne, 'propose-admin', [...handoverArguments(memberOne), '--to-council', attackerCouncilPath, '--next-council-address', successorAddress], { exit: 2, says: 'This is not their council file' });
  prepare('Refusals', "propose without typing the next council's address", memberOne, 'propose-admin', [...handoverArguments(memberOne), '--to-council', successorFile(memberOne)], { exit: 2, says: '--next-council-address is required' });
  prepare('Refusals', "propose with the next council's address shortened to a prefix", memberOne, 'propose-admin', [...handoverArguments(memberOne), '--to-council', successorFile(memberOne), '--next-council-address', successorAddress.slice(0, 12)], { exit: 2, says: 'must be the full address' });
  const attackerProposal = prepare('Refusals', 'a dishonest preparer proposes the attacker council, typing its address', memberOne, 'propose-admin', [...handoverArguments(memberOne), '--to-council', attackerCouncilPath, '--next-council-address', attackerAddress], { says: 'propose_admin' });
  for (const member of [memberTwo, memberThree]) writeFileSync(member.files('attacker-council.json'), readFileSync(attackerCouncilPath));
  expectTool('Refusals', "member-2, handed the attacker's file too, inspects the proposal with the address the successor read out", memberTwo, ['inspect', attackerProposal.envelopePath, ...onA, ...handoverArguments(memberTwo), '--to-council', memberTwo.files('attacker-council.json'), '--next-council-address', successorAddress], { exit: 2, says: 'This is not their council file' });
  expectTool('Refusals', "member-3, with the successor's real file, signs the attacker's proposal", memberThree, ['sign', attackerProposal.envelopePath, ...onA, ...handoverArguments(memberThree), '--to-council', successorFile(memberThree), '--next-council-address', successorAddress, '--address', memberThree.address, '--approve', attackerProposal.digest, '--out', memberThree.files('attacker-proposal.json')], { exit: 2, says: 'not what your own data gives' });
  const runCouncilStep = (label, step, preparer, signers, extraArguments, says) => {
    const envelope = prepare(label, `${preparer.name} prepares ${step}`, preparer, step, extraArguments(preparer), { says });
    const signatures = signAll(envelope.envelopePath, signers, extraArguments, { label, digest: envelope.digest });
    return expectTool(label, `execute ${step}`, preparer, ['execute', envelope.envelopePath, ...onA, ...extraArguments(preparer), ...signatures.flatMap((path) => ['--signature', path])], { says: `Executed ${step}` });
  };
  const proposeArguments = (member) => [...handoverArguments(member), '--to-council', successorFile(member), '--next-council-address', successorAddress];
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
  // The code on chain differs from the checkout: same VERSION 4, other code.
  const otherVersionFour = packageVersion('v4-other', 4, 'v4-other');
  expectTool('Verify', 'verify against a checkout whose code differs from the package on chain (same VERSION): fails', successorOne, ['verify', ...onA, '--council', successorFile(successorOne), '--deployment', deploymentA(successorOne), '--package-dir', otherVersionFour], { exit: 2, says: 'FAIL  The latest package is the one built from this checkout' });

  await rehearsePublicGates({ networkA, onA, councilMembers, councilArguments });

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

/**
 * The public-network gates, rehearsed on network A with --rehearse-public-gates,
 * from a clean clone of this checkout and with GitHub's answers given by the
 * stand-in gh. The first council publishes a new deployment (run R), deposits,
 * verifies and writes its public record, which goes into the clone, first
 * uncommitted, then committed; and the council keeps working: it sets a fee.
 */
async function rehearsePublicGates({ networkA, onA, councilMembers, councilArguments }) {
  const [memberOne, memberTwo] = councilMembers;
  const rehearsal = makeRehearsalRepository();
  const commit = rehearsal.commit;
  const onRehearsal = [...onA, '--rehearse-public-gates', 'yes'];
  const allGood = gitHubAnswers({ FAKE_GH_ON_MAIN: commit, FAKE_GH_ROLE_CHECKED: commit });
  const inRehearsal = (section, description, member, toolArguments, options = {}) => expectTool(section, description, member, toolArguments, { extraEnvironment: allGood, ...options, repository: rehearsal.directory });
  const deploymentR = (member) => member.files('deployment-R.json');
  const envelopeR = (name) => memberOne.files(`rehearsal-${name}.json`);
  const publishArguments = (member) => ['prepare', 'publish', ...onRehearsal, ...councilArguments(member)];

  inRehearsal('Gates', 'GitHub does not know the commit', memberOne, [...publishArguments(memberOne), '--out', envelopeR('a')], { exit: 2, says: 'GitHub does not know commit', extraEnvironment: gitHubAnswers({}) });
  inRehearsal('Gates', 'the commit is on GitHub but not on main', memberOne, [...publishArguments(memberOne), '--out', envelopeR('b')], { exit: 2, says: 'is not on main of agentcivics/agentcivics', extraEnvironment: gitHubAnswers({ FAKE_GH_OFF_MAIN: commit, FAKE_GH_ROLE_CHECKED: commit }) });
  inRehearsal('Gates', 'the commit is on main, but no role check passed on it', memberOne, [...publishArguments(memberOne), '--out', envelopeR('c')], { exit: 2, says: 'No successful role check on commit', extraEnvironment: gitHubAnswers({ FAKE_GH_ON_MAIN: commit }) });
  inRehearsal('Gates', 'testnet named, from this clean commit on main without a role check: refused before any testnet node is contacted', memberOne, ['prepare', 'publish', '--network', 'testnet', '--rpc', 'http://127.0.0.1:9', ...councilArguments(memberOne), '--out', envelopeR('d')], { exit: 2, says: 'No successful role check on commit', extraEnvironment: gitHubAnswers({ FAKE_GH_ON_MAIN: commit }) });
  inRehearsal('Gates', 'the GitHub command-line tool is not installed', memberOne, [...publishArguments(memberOne), '--out', envelopeR('e')], { exit: 2, says: 'is not installed', extraEnvironment: { PATH: pathWithoutGitHub } });
  inRehearsal('Gates', 'GitHub refuses the login', memberOne, [...publishArguments(memberOne), '--out', envelopeR('f')], { exit: 2, says: 'Log in again', extraEnvironment: gitHubAnswers({ FAKE_GH_MODE: 'bad-credentials' }) });
  inRehearsal('Gates', 'GitHub does not answer', memberOne, [...publishArguments(memberOne), '--out', envelopeR('g')], { exit: 2, says: 'wait and try again', extraEnvironment: gitHubAnswers({ FAKE_GH_MODE: 'unavailable' }) });
  inRehearsal('Gates', '--package-dir while the gates apply', memberOne, [...publishArguments(memberOne), '--package-dir', join(rehearsal.directory, 'move-robot'), '--out', envelopeR('h')], { exit: 2, says: '--package-dir is for local rehearsals only' });

  const councilStep = (label, step, stepArguments, { executor = memberOne, signers = [memberOne, memberTwo], deploymentFlag = true } = {}) => {
    const envelopePath = envelopeR(`${step}-${results.length}`);
    const { output } = inRehearsal(label, `member-1 prepares ${step} with the gates on`, memberOne, ['prepare', step, ...onRehearsal, ...stepArguments(memberOne), '--out', envelopePath], { says: 'Transaction digest to announce' });
    const digest = digestFrom(output, 'Transaction digest to announce to the council');
    const signatures = signers.map((member) => {
      const signaturePath = member.files(`rehearsal-${step}-signature-${results.length}.json`);
      inRehearsal(label, `${member.name} inspects and signs ${step}, the gates checked on their machine too`, member, ['sign', envelopePath, ...onRehearsal, ...stepArguments(member), '--address', member.address, '--approve', digest, '--out', signaturePath], { says: 'Signed.' });
      return signaturePath;
    });
    const executeArguments = deploymentFlag ? [] : ['--deployment', deploymentR(executor)];
    return inRehearsal(label, `execute ${step}`, executor, ['execute', envelopePath, ...onRehearsal, ...stepArguments(executor), ...executeArguments, ...signatures.flatMap((path) => ['--signature', path])], { says: `Executed ${step}` });
  };
  const publishRun = councilStep('Rehearsal', 'publish', councilArguments, { deploymentFlag: false });
  const publishDigest = digestFrom(publishRun.output, 'Executed publish');
  inRehearsal('Rehearsal', 'member-2 builds their record from the publish digest (fails before the deposit, as expected)', memberTwo, ['verify', ...onRehearsal, ...councilArguments(memberTwo), '--deployment', deploymentR(memberTwo), '--from-publish', publishDigest], { exit: 2, says: 'no upgrade key deposited yet' });
  const withRecord = (member) => [...councilArguments(member), '--deployment', deploymentR(member)];
  councilStep('Rehearsal', 'deposit', withRecord);
  const publicRecord = (member) => at(`public-record-${member.name}.json`);
  for (const member of [memberOne, memberTwo]) {
    inRehearsal('Rehearsal', `${member.name} verifies and writes the public record outside the checkout`, member, ['verify', ...onRehearsal, ...withRecord(member), '--public-record', publicRecord(member)], { says: ['Verify passed', 'Wrote the public record'] });
  }
  expectFact('Rehearsal', "the two members' public records are identical", readFileSync(publicRecord(memberOne), 'utf8') === readFileSync(publicRecord(memberTwo), 'utf8'), '');
  inRehearsal('Refusals', 'verify asked to write the public record inside the checkout', memberOne, ['verify', ...onRehearsal, ...withRecord(memberOne), '--public-record', join(rehearsal.directory, 'move-robot', 'deployments.localnet.json')], { exit: 2, says: 'inside the repository' });
  expectFact('Rehearsal', 'the clone is still clean: the tool wrote nothing inside it', rehearsal.git('status', '--porcelain') === '', rehearsal.git('status', '--porcelain'));

  // After publish day: the record goes into the checkout, first uncommitted.
  const recordInClone = join(rehearsal.directory, 'move-robot', 'deployments.localnet.json');
  writeFileSync(recordInClone, readFileSync(publicRecord(memberOne)));
  const feeArgumentsR = (member) => [...withRecord(member), '--kind', 'permit', '--mist', '7000000'];
  inRehearsal('After publish day', 'with the public record in the checkout, not yet committed, a fee can still be prepared', memberOne, ['prepare', 'set-fee', ...onRehearsal, ...feeArgumentsR(memberOne), '--out', envelopeR('fee-uncommitted')], { says: 'set_permit_fee' });
  rehearsal.git('add', 'move-robot/deployments.localnet.json');
  rehearsal.git('commit', '--quiet', '-m', 'rehearsal: record the publish');
  const rulesInClone = spawnSync(process.execPath, [join(rehearsal.directory, 'scripts', 'check-robot-upgrade-rules.mjs')], { cwd: rehearsal.directory, encoding: 'utf8' });
  expectFact('After publish day', 'with the record committed, the upgrade-rules check passes: the sources are those of the published version', rulesInClone.status === 0 && rulesInClone.stdout.includes('are those of the published version 1'), `${rulesInClone.stdout}${rulesInClone.stderr}`);
  councilStep('After publish day', 'set-fee', feeArgumentsR);
  const configR = await readConfig(networkA, JSON.parse(readFileSync(deploymentR(memberOne), 'utf8')).configId);
  expectFact('After publish day', 'Config of run R shows the permit fee of 7,000,000 MIST', String(configR.permit_fee) === '7000000', JSON.stringify(configR.permit_fee));
  writeFileSync(join(rehearsal.directory, 'move-robot', 'sources', 'config.move'), `${readFileSync(join(rehearsal.directory, 'move-robot', 'sources', 'config.move'), 'utf8')}\n// an uncommitted change\n`);
  inRehearsal('Refusals', 'an uncommitted change in move-robot/ while the gates apply', memberOne, ['prepare', 'set-fee', ...onRehearsal, ...feeArgumentsR(memberOne), '--out', envelopeR('fee-dirty')], { exit: 2, says: 'uncommitted changes' });
  rehearsal.git('checkout', '--', 'move-robot/sources/config.move');
}

// ── a council funded through its address balance ─────────────────────────

/** Runs the sui CLI as a member, with their own key directory; throws on failure. */
function runSuiAs(member, suiArguments) {
  return execFileSync('sui', suiArguments, { encoding: 'utf8', env: { ...process.env, SUI_CONFIG_DIR: member.configDirectory }, stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Splits a command line printed by the tool into its arguments, dropping the double quotes a shell would drop. */
const commandLineWords = (commandLine) => commandLine.match(/"[^"]*"|\S+/g).map((word) => word.replace(/^"(.*)"$/, '$1'));

/**
 * The faucet at faucet.sui.io and `sui client send-funds` pay into an
 * address balance, which the tool cannot spend (it pays gas with every coin
 * the council holds). On network B, before the council holds anything there:
 * with no SUI at all the refusal is the plain one; funded only through
 * send-funds, the refusal names the address balance and prints the command
 * that sends a coin; with a coin below the budget it says the same; after a
 * member runs the printed command, prepare publish passes. Then the council
 * executes one of two publishes prepared together; the coins left are below
 * the budget, and sign, inspect and execute of the other envelope refuse it
 * as stale, with no advice to send SUI (nothing is missing for those bytes);
 * a new prepare gets the advice again.
 */
async function councilFundedThroughAddressBalance({ networkB, onB, councilMembers, councilAddress, councilFile }) {
  const [memberOne, memberTwo, memberThree] = councilMembers;
  const section = 'Address balance';
  let prepareCount = 0;
  const preparePublishOnB = (description, expectation) => {
    prepareCount += 1;
    return expectTool(section, description, memberOne, ['prepare', 'publish', ...onB, '--council', councilFile(memberOne), '--out', at(`address-balance-publish-${prepareCount}.json`)], expectation);
  };
  const councilBalance = async () => (await networkB.client.core.getBalance({ owner: councilAddress })).balance;

  preparePublishOnB('prepare publish while the council holds no SUI at all: the plain refusal', { exit: 2, says: `holds no SUI to pay for gas. Send it at least 5 SUI.` });

  const funder = newMemberDirectory('funder-B', networkB.rpcUrl);
  runSuiAs(funder, ['client', 'switch', '--address', funder.address]);
  await fund(networkB, funder.address);
  runSuiAs(funder, ['client', 'send-funds', '--to', councilAddress, '--amount', '12000000000', '--gas-budget', '50000000']);
  while (BigInt((await councilBalance()).addressBalance) === 0n) await sleep(500);
  const fundedBalance = await councilBalance();
  expectFact(section, 'send-funds paid 12 SUI into the council\'s address balance, and no coin', fundedBalance.addressBalance === '12000000000' && fundedBalance.coinBalance === '0', JSON.stringify(fundedBalance));

  const noCoinRefusal = preparePublishOnB('prepare publish with 12 SUI in the address balance and no coin: says where the SUI is and how to send a coin', {
    exit: 2,
    says: ['holds no SUI coin to pay for gas', 'The council does hold 12 SUI in its address balance', 'This tool cannot spend an address balance', 'replace YOUR_MEMBER_ADDRESS', `--split-coins gas "[5000000000]" --assign council_coin --transfer-objects "[council_coin]" @${councilAddress}`],
  });
  const sendCoinCommand = (refusalOutput) => commandLineWords(refusalOutput.match(/^\s+(sui client ptb .*)$/m)[1].replace('@YOUR_MEMBER_ADDRESS', `@${funder.address}`));
  expectFact(section, 'the refusal prints the command with the full 5 SUI', sendCoinCommand(noCoinRefusal.output).includes('[5000000000]'), noCoinRefusal.output.slice(-600));

  // A coin below the budget: the same advice, for what is missing.
  runSuiAs(funder, ['client', 'ptb', '--sender', `@${funder.address}`, '--split-coins', 'gas', '[1000000000]', '--assign', 'council_coin', '--transfer-objects', '[council_coin]', `@${councilAddress}`, '--gas-budget', '50000000']);
  while ((await allCoins(networkB, councilAddress)).length === 0) await sleep(500);
  const shortCoinRefusal = preparePublishOnB('prepare publish with a 1 SUI coin and the address balance: says the address balance cannot pay the missing 4 SUI', {
    exit: 2,
    says: ['less than this step\'s gas budget of 5 SUI', 'The council does hold 12 SUI in its address balance', '"[4000000000]"'],
  });

  // A member runs the command the refusal printed, word for word, from their own wallet.
  const [suiProgram, ...printedArguments] = sendCoinCommand(shortCoinRefusal.output);
  expectFact(section, 'the printed command starts with sui', suiProgram === 'sui', suiProgram);
  runSuiAs(funder, printedArguments);
  while ((await allCoins(networkB, councilAddress)).length < 2) await sleep(500);
  preparePublishOnB('prepare publish after a member ran the printed command: passes the gas check', { says: 'Transaction digest to announce to the council' });
  const finalBalance = await councilBalance();
  expectFact(section, 'the address balance is untouched: the tool only prepared, and pays with coins', finalBalance.addressBalance === '12000000000', JSON.stringify(finalBalance));

  // Two publishes prepared from the same state; the council executes one.
  const onBWithCouncil = (member) => [...onB, '--council', councilFile(member)];
  const prepareOnB = (name) => {
    const path = at(`address-balance-${name}.json`);
    const { output } = expectTool(section, `member-1 prepares publish ${name} on network B`, memberOne, ['prepare', 'publish', ...onBWithCouncil(memberOne), '--out', path], { says: 'Transaction digest to announce to the council' });
    return { path, digest: digestFrom(output, 'Transaction digest to announce to the council') };
  };
  const signOnB = (envelope, member, label) => {
    const signaturePath = at(`address-balance-${label}-${member.name}.json`);
    expectTool(section, `${member.name} signs publish ${label}`, member, ['sign', envelope.path, ...onBWithCouncil(member), '--address', member.address, '--approve', envelope.digest, '--out', signaturePath], { says: 'Signed.' });
    return signaturePath;
  };
  const keptEnvelope = prepareOnB('kept');
  const executedEnvelope = prepareOnB('executed');
  const keptSignatures = [signOnB(keptEnvelope, memberOne, 'kept'), signOnB(keptEnvelope, memberTwo, 'kept')];
  const executedSignatures = [signOnB(executedEnvelope, memberTwo, 'executed'), signOnB(executedEnvelope, memberThree, 'executed')];
  expectTool(section, 'execute publish "executed" on network B: its coins leave less than a publish budget', memberOne,
    ['execute', executedEnvelope.path, ...onBWithCouncil(memberOne), '--deployment', at('address-balance-deployment.json'), ...executedSignatures.flatMap((path) => ['--signature', path])], { says: 'Executed publish' });
  const staleSays = ['stale bytes: prepare again', "less than this step's gas budget of 5 SUI. Send the council at least"];
  const noAdvice = (output) => !/address balance|sui client ptb|YOUR_MEMBER_ADDRESS/.test(output);
  const staleReasonFirst = (output) => {
    const refusal = refusalText(output);
    const staleAt = refusal.indexOf('stale bytes: prepare again');
    return staleAt >= 0 && staleAt < refusal.indexOf("less than this step's gas budget");
  };
  const staleRows = [
    ['inspect', ['inspect', keptEnvelope.path, ...onBWithCouncil(memberThree)], memberThree],
    ['sign', ['sign', keptEnvelope.path, ...onBWithCouncil(memberThree), '--address', memberThree.address, '--approve', keptEnvelope.digest, '--out', at('address-balance-stale-signature.json')], memberThree],
    ['execute', ['execute', keptEnvelope.path, ...onBWithCouncil(memberOne), '--deployment', at('address-balance-deployment-kept.json'), ...keptSignatures.flatMap((path) => ['--signature', path])], memberOne],
  ];
  for (const [command, toolArguments, member] of staleRows) {
    const { output } = expectTool(section, `${command} of the other, now stale publish: refused as stale, with the plain shortfall sentence`, member, toolArguments, { exit: 2, says: staleSays });
    expectFact(section, `${command} of the stale publish: no address-balance advice, no command to send SUI`, noAdvice(output), output.slice(-800));
    expectFact(section, `${command} of the stale publish: the stale-bytes reason comes before the shortfall`, staleReasonFirst(output), refusalText(output).slice(0, 800));
  }
  // A new prepare is short of the budget too, and gets the advice; a member
  // runs its command, so the rest of the test finds the council funded on B.
  const afterPublishRefusal = preparePublishOnB('prepare publish after the publish: the coin left is below the budget, and the advice names the address balance', {
    exit: 2, says: ["less than this step's gas budget of 5 SUI", 'The council does hold 12 SUI in its address balance', 'sui client ptb'],
  });
  const coinsBefore = (await allCoins(networkB, councilAddress)).length;
  runSuiAs(funder, sendCoinCommand(afterPublishRefusal.output).slice(1));
  while ((await allCoins(networkB, councilAddress)).length <= coinsBefore) await sleep(500);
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
