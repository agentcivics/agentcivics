#!/usr/bin/env node
/**
 * The earlier (test-period) package's hand-over to the council, one command
 * per step. The procedure for people is
 * docs/runbooks/earlier-package-council-handover.md; the manual version it
 * replaces, block by block, is docs/runbooks/earlier-package-council-handover-manual.md.
 *
 *   status     what has landed on testnet, and the next command (reads only)
 *   check      everything step 0 of the manual page checks (reads only)
 *   upgrade    the deployer upgrades the package to version 4
 *   propose    the deployer proposes the council as treasury admin
 *   accept     the council accepts: build, members 1 and 2 sign, combine, send
 *   send-key   the deployer sends the upgrade key to the council (one-way)
 *   prove      dry runs proving the hand-over, and the saved record (reads only)
 *
 * Where things are. The working folder is the folder that holds the
 * checkout this script runs from (~/tmp/agentcivics for
 * ~/tmp/agentcivics/checkout/scripts/earlier-package-handover.mjs). It must
 * hold the council's .mise.toml, council/council.json and deployer.env. The
 * council values (MEMBER_n_KEYS, MEMBER_n_ADDRESS, MEMBER_n_PUBLIC_KEY,
 * COUNCIL_DIR) are read with `mise env -C <working folder> --json`, which
 * needs no `mise activate` but does need that file trusted. deployer.env
 * holds one line, DEPLOYER_SUI_CONFIG_DIR=<folder holding the deployer's
 * client.yaml>, written once by the setup block.
 *
 * Keys. This script never opens a keystore and never prints a key. Every Sui
 * command is /opt/homebrew/bin/sui with SUI_CONFIG_DIR set to one folder, and
 * a folder without client.yaml is refused before Sui starts (Sui 1.86 offers
 * to create a key, and prints its recovery phrase, when it finds none).
 * Signing is `sui keytool sign` in the member's own folder.
 *
 * Sending. Each command that sends prints what it will send, runs the dry
 * run, shows the result and waits for the step's word to be typed. Anything
 * else sends nothing. There is no option that skips this. Each step reads the
 * chain first: a step that has landed says so and names the next command; a
 * step whose predecessor has not landed is refused. The chain is read again
 * after the word is typed, just before sending.
 *
 * Reused, not copied: the council file check (its address must follow from
 * its keys; no single key may reach the threshold) and the combining of
 * member signatures come from scripts/deploy-robot.mjs. Every `sui` command is
 * the one the manual page ran, reviewed in three passes.
 *
 * Rehearsal. HANDOVER_REHEARSAL_FILE names a JSON file of local-network IDs;
 * it is refused unless every folder's chain is neither testnet nor mainnet
 * and its RPC is on this machine. The owner never sets it.
 *
 * Exit codes: 0 done, 2 refused (nothing sent), 3 sent and failed on chain,
 * 1 unexpected error.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORK_FOLDER = dirname(realpathSync(REPOSITORY_ROOT));
const RESULTS_FOLDER = join(WORK_FOLDER, 'results');

// ── what is pinned ──────────────────────────────────────────────────────

const TESTNET = {
  label: 'testnet',
  chainIdHex: '4c78adac',
  deployer: '0x358b0ce1d7bc4f6a83f9c1e4a6ed7d63b0207a623ad9e9531e0a70b87f6cfeab',
  council: '0xeab2e573ba3de1b401be8762d557e4284c89424352f9ce567d78cff4390b105a',
  treasury: '0xa99388ee8f71cc799720e916b15ea0a3514b6a44f352ce0283d7b694f844c7e5',
  upgradeCap: '0xbbe9d7f59c962068b764f97d2e99e4bfd8bfe85a8db77bc98fa53ab8a7d8c7b5',
  currentPackage: '0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec',
  originalPackage: '0xa3d976d69b15f3a01cb3e428c0f55ccb582392223b3e19f66baf69159553fd92',
  provenCommit: '038199f6825d80ea2707a2a15e8e2e3b9d40b2b0',
  versionBeforeUpgrade: 3,
  upgradeCommand: ['client', 'upgrade'],
};
const MAINNET_CHAIN_ID_HEX = '35834a8a';
const SUI_BINARY = '/opt/homebrew/bin/sui';
const SUI_VERSION_PREFIX = 'sui 1.86.';
const COUNCIL_FILE_IN_CHECKOUT = 'move-robot/council.testnet.json';
const MIST_PER_SUI = 1_000_000_000n;
const UPGRADE_GAS_BUDGET = 2_000_000_000n;
const ORDINARY_GAS_BUDGET = 50_000_000n;
/** The deployer pays the upgrade from coins: budget plus a margin, as the manual page asked. */
const DEPLOYER_MINIMUM_FOR_UPGRADE = 2_100_000_000n;
const DEPLOYER_MINIMUM_FOR_ORDINARY = 60_000_000n;
const COUNCIL_MINIMUM_FOR_ORDINARY = 60_000_000n;
const ABORT_NOT_TREASURY_ADMIN = 22;
const ABORT_NO_PENDING_ADMIN = 27;
const ABORT_WRONG_PENDING_ADMIN = 28;
const SIGNING_MEMBERS = [1, 2];
const RESULT_FILES = { upgrade: '1-upgrade.json', propose: '2-propose.json', accept: '3-accept.json', 'send-key': '4-transfer-upgrade-key.json' };
const RECORD_FILE = 'handover-record.json';
const SCRIPT_COMMAND = 'node ~/tmp/agentcivics/checkout/scripts/earlier-package-handover.mjs';
/**
 * The files that run with the owner's keys, besides move/ (pinned by tree) and
 * node_modules (installed from package-lock.json). The setup block on the page
 * hashes them (`git hash-object`, then one hash of the list), compares the
 * result with the value written on the page, and only then writes it to
 * REVIEWED_COMMANDS_FILE. Keep this list and the page's list the same.
 */
const REVIEWED_FILES = ['scripts/earlier-package-handover.mjs', 'scripts/deploy-robot.mjs', 'scripts/check-robot-upgrade-rules.mjs', 'package.json', 'package-lock.json'];
const REVIEWED_COMMANDS_FILE = 'reviewed-commands.txt';
/** The modules of the earlier package; an upgrade must publish exactly these. */
const EXPECTED_MODULES = ['agent_memory', 'agent_moderation', 'agent_refusal', 'agent_registry', 'agent_reputation'];

// ── refusals ────────────────────────────────────────────────────────────

class Refusal extends Error {}
class ChainFailure extends Error {}

/** Every refusal: what is wrong, what to do; the caller adds that nothing was sent. */
function refuse(whatIsWrong, whatToDo) {
  throw new Refusal(`${whatIsWrong}${whatToDo ? `\n  What to do: ${whatToDo}` : ''}`);
}

const say = (line = '') => console.log(line);
const suiAmount = (mist) => `${(Number(mist) / 1e9).toString()} SUI`;

// ── the network: testnet, or a local rehearsal ──────────────────────────

function loadNetwork() {
  const rehearsalPath = process.env.HANDOVER_REHEARSAL_FILE;
  if (!rehearsalPath) return { ...TESTNET, isRehearsal: false };
  const rehearsal = JSON.parse(readFileSync(rehearsalPath, 'utf8'));
  if ([TESTNET.chainIdHex, MAINNET_CHAIN_ID_HEX].includes(rehearsal.chainIdHex)) {
    refuse(`HANDOVER_REHEARSAL_FILE names chain ${rehearsal.chainIdHex}, which is testnet or mainnet.`, 'a rehearsal runs only on a local network; unset HANDOVER_REHEARSAL_FILE for the real run.');
  }
  return {
    ...TESTNET,
    ...rehearsal,
    label: 'the local rehearsal network',
    upgradeCommand: ['client', 'test-upgrade', '--build-env', 'testnet', '--pubfile-path', rehearsal.pubfilePath],
    isRehearsal: true,
  };
}

// ── running sui in one key folder ───────────────────────────────────────

/**
 * Runs sui with SUI_CONFIG_DIR set to `folder`. Refuses a folder that holds
 * no client.yaml before sui starts, so Sui never offers to create a key.
 * sui's standard input is closed: it can never wait for an answer.
 */
function runSui(folder, folderLabel, suiArguments) {
  if (!folder || !existsSync(join(folder, 'client.yaml'))) {
    refuse(`${folderLabel} (${folder || 'not set'}) holds no client.yaml, so no sui command was started in it.`, `check the folder named for ${folderLabel}; see "When a command refuses" on the page.`);
  }
  const completed = spawnSync(SUI_BINARY, suiArguments, {
    env: { ...process.env, SUI_CONFIG_DIR: folder },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
  if (completed.error) refuse(`${SUI_BINARY} could not be started: ${completed.error.message}`, 'install Sui 1.86 with Homebrew (brew install sui).');
  return { status: completed.status, stdout: completed.stdout ?? '', stderr: completed.stderr ?? '', combined: `${completed.stdout ?? ''}${completed.stderr ?? ''}` };
}

/** The JSON a `sui … --json` command printed, after any compiler warnings; null if none. */
function jsonFromOutput(text) {
  try {
    return JSON.parse(text);
  } catch {
    // Compiler warnings come first; the JSON starts on a line of its own.
  }
  const start = text.search(/^[{[]\s*$/m);
  if (start < 0) return null;
  try {
    return JSON.parse(text.slice(start));
  } catch {
    return null;
  }
}

function lastLines(text, count = 6) {
  return text.trim().split('\n').slice(-count).join('\n    ');
}

// ── the working folder and the council values ───────────────────────────

function loadCouncilValues(network) {
  for (const required of ['.mise.toml', 'council']) {
    if (!existsSync(join(WORK_FOLDER, required))) {
      refuse(`${join(WORK_FOLDER, required)} does not exist: this script must run from the checkout inside the council's working folder.`, `run it as ${SCRIPT_COMMAND} …`);
    }
  }
  const miseRun = spawnSync('mise', ['env', '-C', WORK_FOLDER, '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (miseRun.error) refuse('mise could not be started, so the council values in .mise.toml could not be read.', 'install mise, or check that it is on PATH in this terminal.');
  const miseValues = jsonFromOutput(miseRun.stdout ?? '');
  if (miseRun.status !== 0 || !miseValues) {
    refuse(`mise could not read ${join(WORK_FOLDER, '.mise.toml')}: ${lastLines(miseRun.stderr ?? '', 3)}`, `if it says the file is not trusted, read it, then run: mise trust ${join(WORK_FOLDER, '.mise.toml')}`);
  }
  const values = {};
  const names = ['COUNCIL_DIR', ...[1, 2, 3].flatMap((member) => [`MEMBER_${member}_KEYS`, `MEMBER_${member}_ADDRESS`, `MEMBER_${member}_PUBLIC_KEY`])];
  for (const name of names) {
    if (!miseValues[name]) refuse(`${name} is not set in ${join(WORK_FOLDER, '.mise.toml')}.`, 'the council values come from that file; add the missing line.');
    values[name] = miseValues[name];
  }
  values.members = [1, 2, 3].map((member) => ({
    number: member,
    folder: values[`MEMBER_${member}_KEYS`],
    address: values[`MEMBER_${member}_ADDRESS`].toLowerCase(),
    publicKey: values[`MEMBER_${member}_PUBLIC_KEY`],
  }));
  values.reader = values.members[0];
  values.network = network;
  return values;
}

/** deployer.env: one line, DEPLOYER_SUI_CONFIG_DIR=<folder>. A different exported value is refused. */
function loadDeployerFolder() {
  const deployerFile = join(WORK_FOLDER, 'deployer.env');
  if (!existsSync(deployerFile)) refuse(`${deployerFile} does not exist, so the deployer's key folder is not known.`, 'paste the setup block on the page (it writes that file).');
  const lines = readFileSync(deployerFile, 'utf8').split('\n').map((line) => line.trim()).filter(Boolean);
  const match = lines.length === 1 ? /^DEPLOYER_SUI_CONFIG_DIR=(\/.+)$/.exec(lines[0]) : null;
  if (!match) refuse(`${deployerFile} must hold exactly one line, DEPLOYER_SUI_CONFIG_DIR= followed by a full path; it holds ${JSON.stringify(lines)}.`, 'paste the setup block on the page again, with the deployer folder on its first line.');
  const folder = match[1];
  const exported = process.env.DEPLOYER_SUI_CONFIG_DIR;
  if (exported && resolve(exported) !== resolve(folder)) {
    refuse(`this terminal exports DEPLOYER_SUI_CONFIG_DIR=${exported}, but ${deployerFile} says ${folder}.`, `run unset DEPLOYER_SUI_CONFIG_DIR, or paste the setup block again with the right folder.`);
  }
  return folder;
}

// ── one folder: its chain, its active address, its keys ─────────────────

function checkFolder(folder, label, expectedAddress, network, { expectedPublicKey, whereNamed } = {}) {
  // `sui client chain-identifier` prints "Base58: …" then "Hex: 4c78adac"; the node is asked each time.
  const chainIdentifier = /^Hex:\s*([0-9a-f]+)\s*$/m.exec(runSui(folder, label, ['client', 'chain-identifier']).stdout)?.[1];
  if (chainIdentifier === MAINNET_CHAIN_ID_HEX) refuse(`${label}'s active environment is mainnet.`, `switch it to testnet: SUI_CONFIG_DIR=${folder} ${SUI_BINARY} client switch --env testnet`);
  if (chainIdentifier !== network.chainIdHex) {
    refuse(`${label}'s active environment answers with chain ${chainIdentifier || 'none (no answer)'}, not ${network.label} (${network.chainIdHex}). Devnet and other networks are refused.`, `switch it to testnet: SUI_CONFIG_DIR=${folder} ${SUI_BINARY} client switch --env testnet`);
  }
  if (network.isRehearsal) {
    const environments = jsonFromOutput(runSui(folder, label, ['client', 'envs', '--json']).stdout);
    const [environmentList, activeAlias] = Array.isArray(environments) ? environments : [[], null];
    const active = (environmentList ?? []).find((environment) => environment.alias === activeAlias);
    if (!active || !/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(active.rpc)) refuse(`a rehearsal needs ${label} on a local node; its RPC is ${active?.rpc}.`, 'unset HANDOVER_REHEARSAL_FILE.');
  }
  const activeAddress = runSui(folder, label, ['client', 'active-address']).stdout.trim().split('\n').pop()?.trim().toLowerCase();
  if (activeAddress !== expectedAddress) {
    const keys = jsonFromOutput(runSui(folder, label, ['keytool', 'list', '--json']).stdout) ?? [];
    const holdsExpected = keys.some((key) => key.suiAddress?.toLowerCase() === expectedAddress);
    refuse(`${label}'s active address is ${activeAddress || 'unknown'}, not ${expectedAddress}.`, holdsExpected
      ? `that folder holds the right key; make it the active one (this sends nothing): SUI_CONFIG_DIR=${folder} ${SUI_BINARY} client switch --address ${expectedAddress}`
      : `that folder does not hold ${expectedAddress}: ${whereNamed}`);
  }
  if (expectedPublicKey) {
    const keys = jsonFromOutput(runSui(folder, label, ['keytool', 'list', '--json']).stdout) ?? [];
    const key = keys.find((candidate) => candidate.suiAddress?.toLowerCase() === expectedAddress);
    if (!key || key.publicBase64Key !== expectedPublicKey) refuse(`${label}'s key for ${expectedAddress} does not have the public key written in .mise.toml.`, 'compare .mise.toml with `sui keytool list` in that folder; do not go on until they agree.');
  }
  return `${label}: ${folder}, active address ${activeAddress}, ${network.label}`;
}

// ── the council: three ways to its address ──────────────────────────────

async function checkCouncil(values, robotTool) {
  const network = values.network;
  const checkoutCouncilPath = join(REPOSITORY_ROOT, COUNCIL_FILE_IN_CHECKOUT);
  const councilFolderCopy = join(values.COUNCIL_DIR, 'council.json');
  if (!existsSync(checkoutCouncilPath)) refuse(`${checkoutCouncilPath} does not exist: the checkout is not at the commit the page names.`, 'paste the setup block on the page again.');
  if (!existsSync(councilFolderCopy)) refuse(`${councilFolderCopy} does not exist.`, 'the council folder must hold the council\'s own copy, council.json.');
  if (!readFileSync(councilFolderCopy).equals(readFileSync(checkoutCouncilPath))) {
    refuse(`${councilFolderCopy} and ${checkoutCouncilPath} differ.`, 'one of the two is not the council\'s file. Stop and compare them; nothing may rely on either until they agree.');
  }
  const councilFromFile = robotTool.loadCouncil(checkoutCouncilPath);
  const councilFromMise = robotTool.councilFromMembers(values.members.map((member) => member.publicKey), [1, 1, 1], 2);
  const fileKeys = councilFromFile.members.map((member) => member.publicKey).join();
  if (fileKeys !== councilFromMise.members.map((member) => member.publicKey).join()) refuse('the members\' public keys in .mise.toml are not those of the council file, in the same order.', 'compare MEMBER_1/2/3_PUBLIC_KEY with move-robot/council.testnet.json.');
  if (councilFromFile.threshold !== 2 || councilFromFile.members.length !== 3 || councilFromFile.members.some((member) => member.weight !== 1)) refuse('the council file is not 2 of 3 with weights 1.', 'stop: this page is for the council 0xeab2e573…105a only.');
  values.members.forEach((member, index) => {
    if (councilFromFile.members[index].address !== member.address) refuse(`member ${member.number}'s address in .mise.toml is ${member.address}, but its public key gives ${councilFromFile.members[index].address}.`, 'correct .mise.toml.');
  });
  if (councilFromFile.address !== network.council || councilFromMise.address !== network.council) {
    refuse(`the council address does not agree: pinned ${network.council}, from the council file ${councilFromFile.address}, from .mise.toml ${councilFromMise.address}.`, 'stop and report these three lines.');
  }
  return councilFromFile;
}

// ── the Move sources: those that were proven ────────────────────────────

function git(gitArguments) {
  const completed = spawnSync('git', ['-C', REPOSITORY_ROOT, ...gitArguments], { encoding: 'utf8' });
  return { ok: completed.status === 0, output: (completed.stdout ?? '').trimEnd(), error: (completed.stderr ?? '').trim() };
}

/** The [published.testnet] values of move/Published.toml. */
function publishedTomlValues() {
  const text = readFileSync(join(REPOSITORY_ROOT, 'move', 'Published.toml'), 'utf8');
  const section = text.split(/^\[/m).find((part) => part.startsWith('published.testnet]')) ?? '';
  const valueOf = (key) => new RegExp(`^${key}\\s*=\\s*"?([^"\\n]+)"?`, 'm').exec(section)?.[1]?.trim();
  return { chainId: valueOf('chain-id'), publishedAt: valueOf('published-at'), originalId: valueOf('original-id'), version: Number(valueOf('version')), upgradeCapability: valueOf('upgrade-capability') };
}

/**
 * move/ must be the proven tree, and the checkout must hold no other change.
 * The one exception is move/Published.toml: a real `sui client upgrade`
 * rewrites it with the new package and version. It is accepted, changed or
 * not, when it names the pinned chain, original package and upgrade key and
 * the package and version the upgrade key holds on chain now.
 */
function checkSources(network, upgradeKey) {
  if (!git(['cat-file', '-e', `${network.provenCommit}^{commit}`]).ok) refuse(`commit ${network.provenCommit} is not in the checkout.`, 'paste the setup block on the page (it fetches).');
  const changes = git(['status', '--porcelain', '--untracked-files=all']).output.split('\n').filter(Boolean);
  const otherChanges = changes.filter((line) => line !== ' M move/Published.toml');
  if (otherChanges.length) refuse(`the checkout has local changes:\n    ${otherChanges.join('\n    ')}`, 'do not delete, discard, stash or commit them. Stop and report this list.');
  // git status does not list ignored files; sui would still compile and publish them.
  const ignoredUnderMove = git(['ls-files', '--others', '--ignored', '--exclude-standard', '--', 'move', ':(exclude)move/build/']).output.split('\n').filter(Boolean);
  if (ignoredUnderMove.length) refuse(`files that git ignores sit under move/, and sui would compile them:\n    ${ignoredUnderMove.join('\n    ')}`, 'do not delete them yourself. Stop and report this list.');
  const differsFromProven = git(['diff', '--quiet', network.provenCommit, '--', 'move', ':(exclude)move/Published.toml']);
  if (!differsFromProven.ok) {
    const changedFiles = git(['diff', '--name-only', network.provenCommit, '--', 'move', ':(exclude)move/Published.toml']).output;
    refuse(`the Move sources in move/ are not those of the proven commit ${network.provenCommit}:\n    ${changedFiles.split('\n').join('\n    ')}`, 'paste the setup block on the page again; if this stays, stop and report it.');
  }
  const published = publishedTomlValues();
  const problems = [];
  if (published.chainId !== network.chainIdHex) problems.push(`chain-id ${published.chainId}, not ${network.chainIdHex}`);
  if (published.originalId !== network.originalPackage) problems.push(`original-id ${published.originalId}`);
  if (published.upgradeCapability !== network.upgradeCap) problems.push(`upgrade-capability ${published.upgradeCapability}`);
  if (upgradeKey && (published.publishedAt !== upgradeKey.package || published.version !== upgradeKey.version)) {
    problems.push(`published-at ${published.publishedAt} version ${published.version}, but the upgrade key on chain holds ${upgradeKey.package} version ${upgradeKey.version}`);
  }
  if (problems.length) refuse(`move/Published.toml does not agree with the chain: ${problems.join('; ')}.`, 'stop and report this line; do not edit the file.');
  const head = git(['rev-parse', 'HEAD']).output;
  return `checkout at ${head}; move/ is the proven tree of ${network.provenCommit}; Published.toml names version ${published.version}${changes.length ? ' (rewritten by the upgrade, as expected)' : ''}`;
}

/**
 * After the upgrade has landed nothing that follows needs the local move/
 * files: propose, accept and send-key do not read them, and prove compiles a
 * copy of the proven tree. So from then on a difference is reported, not
 * refused, and the owner is never stuck on what `sui client upgrade` left in
 * the checkout.
 */
function sourcesLineAfterUpgrade(network, upgradeKey) {
  try {
    return { ok: true, line: checkSources(network, upgradeKey) };
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return { ok: false, line: `the local move/ files differ from what was expected; nothing from here uses them, so the hand-over goes on. Do not edit them; report this in the follow-up:\n    ${error.message.split('\n  What to do:')[0].replace(/\n/g, '\n    ')}` };
  }
}

function printSourcesAfterUpgrade(sources) {
  say(`  ${sources.ok ? 'OK' : 'WARN'} ${sources.line}`);
}

/**
 * The proven move/ tree, exported from git into a temporary folder, with its
 * Published.toml naming the package and version the upgrade key holds now.
 * prove compiles this copy, not the checkout.
 */
function provenMoveCopy(network, upgradeKey) {
  const copyFolder = mkdtempSync(join(tmpdir(), 'agentcivics-proven-move-'));
  const archive = spawnSync('git', ['-C', REPOSITORY_ROOT, 'archive', '--format=tar', network.provenCommit, 'move'], { maxBuffer: 256 * 1024 * 1024 });
  const extracted = archive.status === 0 ? spawnSync('tar', ['-x', '-C', copyFolder], { input: archive.stdout }) : null;
  if (!extracted || extracted.status !== 0) refuse(`the proven tree of ${network.provenCommit} could not be copied.`, 'stop and report this line.');
  const publishedPath = join(copyFolder, 'move', 'Published.toml');
  const [beforeSection, testnetSection = ''] = readFileSync(publishedPath, 'utf8').split('[published.testnet]');
  const [sectionBody, ...laterSections] = testnetSection.split(/^(?=\[)/m);
  const rewrittenBody = sectionBody
    .replace(/^published-at\s*=.*$/m, `published-at = "${upgradeKey.package}"`)
    .replace(/^version\s*=.*$/m, `version = ${upgradeKey.version}`);
  writeFileSync(publishedPath, `${beforeSection}[published.testnet]${rewrittenBody}${laterSections.join('')}`);
  const moveFolder = realpathSync(join(copyFolder, 'move'));
  let upgradeCommand = network.upgradeCommand;
  if (network.isRehearsal) {
    // Rehearsal only: test-upgrade finds the package in its pubfile by source folder, so the copy
    // gets its own pubfile entry, naming the copy and what the upgrade key holds now.
    const pubfileText = readFileSync(network.pubfilePath, 'utf8')
      .replace(/^source = \{ local = "[^"]*" \}$/m, `source = { local = "${moveFolder}" }`)
      .replace(/^published-at\s*=.*$/m, `published-at = "${upgradeKey.package}"`)
      .replace(/^version\s*=.*$/m, `version = ${upgradeKey.version}`);
    const copyPubfile = join(copyFolder, 'Pub.rehearsal.toml');
    writeFileSync(copyPubfile, pubfileText);
    upgradeCommand = ['client', 'test-upgrade', '--build-env', 'testnet', '--pubfile-path', copyPubfile];
  }
  return { moveFolder, upgradeCommand, remove: () => rmSync(copyFolder, { recursive: true, force: true }) };
}

// ── reading the chain ───────────────────────────────────────────────────

function readObject(values, objectId) {
  const output = runSui(values.reader.folder, 'member 1\'s folder', ['client', 'object', objectId, '--json']);
  const object = jsonFromOutput(output.stdout);
  if (!object?.content) refuse(`object ${objectId} could not be read: ${lastLines(output.combined, 2)}`, 'check the network connection and run the command again.');
  return object;
}

const ownerOf = (object) => (object.owner?.AddressOwner ?? JSON.stringify(object.owner)).toLowerCase();

function readUpgradeKey(values) {
  const object = readObject(values, values.network.upgradeCap);
  return { owner: ownerOf(object), version: Number(object.content.version), package: object.content.package, policy: Number(object.content.policy) };
}

function readTreasury(values) {
  const content = readObject(values, values.network.treasury).content;
  return { admin: String(content.admin).toLowerCase(), balance: BigInt(content.balance ?? 0), attestationFee: content.attestation_fee };
}

function readGas(values, address) {
  const gas = jsonFromOutput(runSui(values.reader.folder, 'member 1\'s folder', ['client', 'gas', address, '--json']).stdout);
  if (!gas) refuse(`the SUI held by ${address} could not be read.`, 'check the network connection and run the command again.');
  const coins = (gas.gasCoins ?? []).reduce((total, coin) => total + BigInt(coin.mistBalance), 0n);
  return { coins, addressBalance: BigInt(gas.addressMistBalance ?? 0) };
}

/** What a transaction (or dry run) printed: status, digest, abort code, events, objects. */
function summarize(output) {
  const result = jsonFromOutput(output.stdout);
  if (!result?.effects) {
    // Compiler warnings can follow Sui's error in the output; show the error lines first.
    const errorLines = output.combined.split('\n').filter((line) => /error|failed|caused by|message:/i.test(line) && !/warning/i.test(line));
    return { ok: false, landed: false, result: null, text: errorLines.length ? errorLines.slice(-4).map((line) => line.trim()).join('\n    ') : lastLines(output.combined), fullText: output.combined };
  }
  const status = result.effects.status ?? {};
  const abortCode = /, (\d+)\) in command/.exec(status.error ?? '')?.[1];
  return { ok: status.status === 'success', landed: true, result, digest: result.digest, abortCode: abortCode === undefined ? null : Number(abortCode), status };
}

function printSummary(summary, indent = '  ') {
  if (!summary.landed) {
    say(`${indent}no result. Sui said:\n${indent}  ${summary.text}`);
    return;
  }
  const { result } = summary;
  say(`${indent}status: ${summary.ok ? 'success' : `failure: ${summary.status.error}`}`);
  if (result.digest) say(`${indent}digest: ${result.digest}`);
  const gasUsed = result.effects.gasUsed;
  if (gasUsed) say(`${indent}gas: ${suiAmount(BigInt(gasUsed.computationCost) + BigInt(gasUsed.storageCost) - BigInt(gasUsed.storageRebate))} net`);
  for (const event of result.events ?? []) say(`${indent}event: ${event.type.split('::').slice(1).join('::')} ${JSON.stringify(event.parsedJson)}`);
  for (const change of result.objectChanges ?? []) {
    if (change.type === 'published') say(`${indent}published package: ${change.packageId} version ${change.version}`);
    if (String(change.objectType).endsWith('::package::UpgradeCap')) say(`${indent}upgrade key ${change.type}, owner ${JSON.stringify(change.owner)}`);
  }
}

/** The council's acceptance, simulated with the council as sender: tells a pending proposal apart. */
function simulateAcceptance(values, newPackage) {
  const network = values.network;
  return summarize(runSui(values.reader.folder, 'member 1\'s folder', ['client', 'call', '--package', newPackage, '--module', 'agent_registry', '--function', 'accept_treasury_admin', '--args', network.treasury, '--sender', network.council, '--gas-budget', String(ORDINARY_GAS_BUDGET), '--dry-run', '--json']));
}

const NEXT_COMMAND = {
  'before-upgrade': 'upgrade',
  upgraded: 'propose',
  proposed: 'accept',
  accepted: 'send-key',
  complete: 'prove',
};

/** Where the hand-over stands on chain. */
function readStage(values) {
  const network = values.network;
  const upgradeKey = readUpgradeKey(values);
  const treasury = readTreasury(values);
  const deployerHolds = upgradeKey.owner === network.deployer;
  const councilHolds = upgradeKey.owner === network.council;
  const upgraded = upgradeKey.version > network.versionBeforeUpgrade;
  let stage = 'unexpected';
  let detail = '';
  if (upgradeKey.version === network.versionBeforeUpgrade && deployerHolds && treasury.admin === network.deployer) stage = 'before-upgrade';
  else if (upgraded && deployerHolds && treasury.admin === network.deployer) {
    const acceptance = simulateAcceptance(values, upgradeKey.package);
    if (acceptance.ok) stage = 'proposed';
    else if (acceptance.abortCode === ABORT_NO_PENDING_ADMIN) stage = 'upgraded';
    else if (acceptance.abortCode === ABORT_WRONG_PENDING_ADMIN) { stage = 'other-proposed'; detail = 'an address other than the council is proposed as treasury admin'; }
    else { stage = 'unreadable'; detail = `the simulated acceptance failed: ${acceptance.landed ? acceptance.status.error : acceptance.text}`; }
  } else if (upgraded && deployerHolds && treasury.admin === network.council) stage = 'accepted';
  else if (upgraded && councilHolds && treasury.admin === network.council) stage = 'complete';
  return { stage, detail, upgradeKey, treasury, newPackage: upgraded ? upgradeKey.package : null };
}

function describeStage(state) {
  const lines = [
    `upgrade key: version ${state.upgradeKey.version}, package ${state.upgradeKey.package}, owner ${state.upgradeKey.owner}`,
    `treasury admin: ${state.treasury.admin}, balance ${suiAmount(state.treasury.balance)}`,
  ];
  const meaning = {
    'before-upgrade': 'nothing has landed yet',
    upgraded: 'the upgrade has landed; nothing is proposed',
    proposed: 'the council is the proposed treasury admin',
    accepted: 'the council is treasury admin; the deployer still holds the upgrade key',
    complete: 'the hand-over is complete',
  }[state.stage];
  lines.push(meaning ? `state: ${meaning}` : `state: not one this page expects (${state.detail || 'see the two lines above'})`);
  return lines;
}

/** Refuses unless the chain is at `expectedStage`; a step that already landed names the next command. */
function requireStage(state, expectedStage, stepName) {
  if (state.stage === expectedStage) return;
  const order = ['before-upgrade', 'upgraded', 'proposed', 'accepted', 'complete'];
  const here = order.indexOf(state.stage);
  const wanted = order.indexOf(expectedStage);
  if (here < 0) refuse(`the chain is in a state this page does not expect:\n    ${describeStage(state).join('\n    ')}`, 'run nothing more and report these lines.');
  if (here > wanted) throw new AlreadyDone(`${stepName} has already landed: ${describeStage(state).at(-1).replace('state: ', '')}.\nNEXT: ${SCRIPT_COMMAND} ${NEXT_COMMAND[state.stage]}`);
  refuse(`${stepName} cannot run yet: ${describeStage(state).at(-1).replace('state: ', '')}.`, `run ${SCRIPT_COMMAND} ${NEXT_COMMAND[state.stage]} first.`);
}

class AlreadyDone extends Error {}

// ── results: a saved success is never overwritten ───────────────────────

function holdsSuccess(path) {
  if (!existsSync(path)) return false;
  try {
    return JSON.parse(readFileSync(path, 'utf8'))?.effects?.status?.status === 'success';
  } catch {
    return false;
  }
}

function saveResult(fileName, content) {
  mkdirSync(RESULTS_FOLDER, { recursive: true });
  const path = join(RESULTS_FOLDER, fileName);
  const text = typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`;
  if (holdsSuccess(path) || (fileName === RECORD_FILE && existsSync(path))) {
    writeFileSync(`${path}.not-saved`, text);
    say(`NOTE ${path} already holds a saved result and was kept; this output went to ${path}.not-saved`);
    return path;
  }
  writeFileSync(path, text);
  return path;
}

// ── confirmation ────────────────────────────────────────────────────────

/** Sending commands need a person at a terminal: a word piped in is never an answer. */
function requireTerminal() {
  if (!process.stdin.isTTY) refuse('this command sends a transaction, and its input is not a terminal (it is piped or redirected).', `type the command yourself in a terminal: ${SCRIPT_COMMAND} ${process.argv[2]}`);
}

/**
 * Throws away whatever was typed before the question is shown (during the
 * checks, the dry run or the compile), so the answer can only be typed after
 * the dry run has been printed. Reads the terminal raw for a short while.
 */
async function discardTypedAhead() {
  const discarded = [];
  const collect = (chunk) => discarded.push(chunk);
  process.stdin.setRawMode(true);
  process.stdin.on('data', collect);
  process.stdin.resume();
  await new Promise((resolveWait) => setTimeout(resolveWait, 300));
  process.stdin.off('data', collect);
  process.stdin.pause();
  process.stdin.setRawMode(false);
  const typedAhead = Buffer.concat(discarded.map((chunk) => Buffer.from(chunk)));
  // Ctrl-C (0x03) typed during the dry run still stops everything.
  if (typedAhead.includes(3)) refuse('Ctrl-C was pressed before the question.', 'run the same command again when you want to send it.');
  if (typedAhead.length) say(`(${typedAhead.length} character(s) typed before this question were thrown away: the answer counts only once the question is shown.)`);
}

async function confirm(word, whatItDoes) {
  say('');
  say(whatItDoes);
  requireTerminal();
  await discardTypedAhead();
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  // End of input (Ctrl-D, or a closed pipe) counts as nothing typed.
  const answer = await new Promise((resolveAnswer) => {
    prompt.once('close', () => resolveAnswer(''));
    prompt.once('SIGINT', () => resolveAnswer(null));
    prompt.question(`Type ${word} and press Enter to send it. Anything else sends nothing: `).then(resolveAnswer, () => resolveAnswer(''));
  });
  prompt.close();
  if (answer === null) refuse('Ctrl-C was pressed at the question.', 'run the same command again when you want to send it.');
  if (answer.trim() !== word) refuse(`you typed ${JSON.stringify(answer.trim())}, not ${word}.`, `run the same command again when you want to send it.`);
}

// ── the commands that run: the reviewed ones ────────────────────────────

/** One hash of the REVIEWED_FILES as they are on disk, computed as the setup block does. */
function reviewedFilesHash() {
  const blobHashes = spawnSync('git', ['-C', REPOSITORY_ROOT, 'hash-object', '--', ...REVIEWED_FILES], { encoding: 'utf8' });
  if (blobHashes.status !== 0) return null;
  const listHash = spawnSync('git', ['-C', REPOSITORY_ROOT, 'hash-object', '--stdin'], { encoding: 'utf8', input: blobHashes.stdout });
  return listHash.status === 0 ? listHash.stdout.trim() : null;
}

/**
 * The value the setup block wrote after it found the page's hash: the files
 * that run must still hash to it. The expected value comes from the page, not
 * from this file, which cannot hold its own hash. This catches a checkout
 * moved or edited after the setup; it cannot stop a changed script from
 * skipping it, which is what the setup block's own check is for.
 */
function checkReviewedFiles() {
  const recordPath = join(WORK_FOLDER, REVIEWED_COMMANDS_FILE);
  if (!existsSync(recordPath)) refuse(`${recordPath} does not exist: the setup block has not confirmed that the checkout holds the reviewed commands.`, 'paste the setup block on the page; go on only if it prints OK the commands are the reviewed ones.');
  const expected = readFileSync(recordPath, 'utf8').trim();
  const actual = reviewedFilesHash();
  if (actual !== expected) refuse(`the files that run (${REVIEWED_FILES.join(', ')}) hash to ${actual}, not ${expected}, the value the setup block confirmed: the checkout was moved or changed since.`, 'paste the setup block on the page again; if it prints STOP, stop and report it.');
  return `commands: ${REVIEWED_FILES.length} files are the reviewed ones (${expected})`;
}

// ── the common checks ───────────────────────────────────────────────────

async function openSession({ needsDeployer, needsReviewedFiles = true }) {
  const network = loadNetwork();
  if (network.isRehearsal) say(`REHEARSAL on a local network (chain ${network.chainIdHex}). Nothing here touches testnet.`);
  const reviewedLine = needsReviewedFiles ? checkReviewedFiles() : null;
  const suiVersion = spawnSync(SUI_BINARY, ['--version'], { encoding: 'utf8' });
  if (suiVersion.error || !String(suiVersion.stdout).startsWith(SUI_VERSION_PREFIX)) {
    refuse(`${SUI_BINARY} is ${suiVersion.error ? 'missing' : String(suiVersion.stdout).trim()}, not Sui 1.86.`, 'install Sui 1.86 with Homebrew; this page was proven with it.');
  }
  let robotTool;
  try {
    robotTool = await import('./deploy-robot.mjs');
  } catch (error) {
    refuse(`the checkout's Node modules could not be loaded (${error.message.split('\n')[0]}).`, `run: cd ${REPOSITORY_ROOT} && npm ci`);
  }
  const values = loadCouncilValues(network);
  const report = [`sui: ${String(suiVersion.stdout).trim()}`, ...(reviewedLine ? [reviewedLine] : [])];
  for (const member of values.members) {
    report.push(checkFolder(member.folder, `member ${member.number}'s folder`, member.address, network, { expectedPublicKey: member.publicKey, whereNamed: `set MEMBER_${member.number}_KEYS in ${join(WORK_FOLDER, '.mise.toml')} to the folder that holds it.` }));
  }
  if (needsDeployer) {
    values.deployerFolder = loadDeployerFolder();
    report.push(checkFolder(values.deployerFolder, 'the deployer\'s folder', network.deployer, network, { whereNamed: `name the folder that holds it on the setup block's first line (DEPLOYER_SUI_CONFIG_DIR=…) and paste the setup block again.` }));
  }
  const council = await checkCouncil(values, robotTool);
  report.push(`council: ${network.council}, recomputed from the council file and from .mise.toml, 2 of 3; council/council.json is identical to the checkout's file`);
  return { network, values, council, robotTool, report };
}

function requireDeployerGas(values, minimum, purpose) {
  const gas = readGas(values, values.network.deployer);
  if (gas.coins < minimum) {
    refuse(`the deployer holds ${suiAmount(gas.coins)} in coins; ${purpose} needs at least ${suiAmount(minimum)} in coins.`, `send the deployer ${suiAmount(minimum - gas.coins)} or more as a coin, then run the command again.`);
  }
  return gas;
}

function requireCouncilGas(values) {
  const gas = readGas(values, values.network.council);
  if (gas.coins + gas.addressBalance < COUNCIL_MINIMUM_FOR_ORDINARY) {
    refuse(`the council holds ${suiAmount(gas.coins + gas.addressBalance)}; its transaction needs at least ${suiAmount(COUNCIL_MINIMUM_FOR_ORDINARY)}.`, `send the council at least ${suiAmount(COUNCIL_MINIMUM_FOR_ORDINARY)}, then run the command again.`);
  }
  return gas;
}

function printReport(lines) {
  for (const line of lines) say(`  OK ${line}`);
}

// ── commands ────────────────────────────────────────────────────────────

async function commandStatus() {
  const { values, report } = await openSession({ needsDeployer: false, needsReviewedFiles: false });
  printReport(report);
  const reviewedRecord = join(WORK_FOLDER, REVIEWED_COMMANDS_FILE);
  const reviewed = existsSync(reviewedRecord) && readFileSync(reviewedRecord, 'utf8').trim() === reviewedFilesHash();
  say(`commands: ${reviewed ? 'the reviewed ones, as the setup block confirmed' : 'NOT confirmed as the reviewed ones: paste the setup block on the page before any other command'}`);
  const state = readStage(values);
  for (const line of describeStage(state)) say(line);
  for (const [stepName, fileName] of Object.entries(RESULT_FILES)) {
    const path = join(RESULTS_FOLDER, fileName);
    say(`saved result of ${stepName}: ${holdsSuccess(path) ? `success, ${JSON.parse(readFileSync(path, 'utf8')).digest}` : 'none'}`);
  }
  const recordPath = join(RESULTS_FOLDER, RECORD_FILE);
  if (state.stage === 'complete' && existsSync(recordPath)) {
    say(`record: ${recordPath}`);
    say(`NEXT: nothing. Hand over the files in ${RESULTS_FOLDER}.`);
  } else if (NEXT_COMMAND[state.stage]) say(`NEXT: ${SCRIPT_COMMAND} ${NEXT_COMMAND[state.stage]}${state.stage === 'before-upgrade' ? ' (run check first)' : ''}`);
  else refuse(`the chain is in a state this page does not expect (${state.detail || 'see the lines above'}).`, 'run nothing more and report these lines.');
}

async function commandCheck() {
  const { values, report } = await openSession({ needsDeployer: true });
  const state = readStage(values);
  const beforeUpgrade = state.stage === 'before-upgrade';
  if (beforeUpgrade) report.push(checkSources(values.network, state.upgradeKey));
  printReport(report);
  if (!beforeUpgrade) printSourcesAfterUpgrade(sourcesLineAfterUpgrade(values.network, state.upgradeKey));
  for (const line of describeStage(state)) say(line);
  const deployerGas = readGas(values, values.network.deployer);
  const councilGas = readGas(values, values.network.council);
  say(`deployer: ${suiAmount(deployerGas.coins)} in coins, ${suiAmount(deployerGas.addressBalance)} address balance`);
  say(`council: ${suiAmount(councilGas.coins)} in coins, ${suiAmount(councilGas.addressBalance)} address balance`);
  if (state.stage === 'before-upgrade') {
    requireDeployerGas(values, DEPLOYER_MINIMUM_FOR_UPGRADE, 'the upgrade');
    requireCouncilGas(values);
    say(`OK every check passed. NEXT: ${SCRIPT_COMMAND} upgrade`);
    return;
  }
  if (!NEXT_COMMAND[state.stage]) refuse(`the chain is in a state this page does not expect (${state.detail || 'see the lines above'}).`, 'run nothing more and report these lines.');
  say(`OK every check passed. Part of the hand-over has landed already. NEXT: ${SCRIPT_COMMAND} ${NEXT_COMMAND[state.stage]}`);
}

async function commandUpgrade() {
  requireTerminal();
  const { network, values } = await openSession({ needsDeployer: true });
  const state = readStage(values);
  requireStage(state, 'before-upgrade', 'the upgrade');
  say(`  OK ${checkSources(network, state.upgradeKey)}`);
  requireDeployerGas(values, DEPLOYER_MINIMUM_FOR_UPGRADE, 'the upgrade');
  const moveFolder = join(REPOSITORY_ROOT, 'move');
  const upgradeArguments = [...network.upgradeCommand, moveFolder, '--upgrade-capability', network.upgradeCap, '--gas-budget', String(UPGRADE_GAS_BUDGET), '--json'];
  say('');
  say('About to send: the upgrade of the earlier package.');
  say(`  signed by: the deployer ${network.deployer}`);
  say(`  publishes: version ${network.versionBeforeUpgrade + 1} from ${moveFolder} (commit ${network.provenCommit})`);
  say(`  with the upgrade key ${network.upgradeCap} (version ${state.upgradeKey.version} today)`);
  say(`  gas budget: ${suiAmount(UPGRADE_GAS_BUDGET)} from the deployer's coins (about 1.32 SUI is spent; the rest comes back)`);
  say('Dry run (sends nothing):');
  const dryRun = summarize(runSui(values.deployerFolder, 'the deployer\'s folder', [...upgradeArguments, '--dry-run']));
  printSummary(dryRun);
  const dryRunPublished = (dryRun.result?.objectChanges ?? []).find((change) => change.type === 'published');
  const dryRunVersion = dryRunPublished?.version;
  if (!dryRun.ok || Number(dryRunVersion) !== network.versionBeforeUpgrade + 1) refuse(`the dry run did not succeed with version ${network.versionBeforeUpgrade + 1}.`, 'stop and report the lines above.');
  const publishedModules = [...(dryRunPublished.modules ?? [])].sort();
  say(`  modules: ${publishedModules.join(', ')}`);
  if (publishedModules.join() !== EXPECTED_MODULES.join()) refuse(`the dry run publishes the modules ${publishedModules.join(', ')}, not exactly ${EXPECTED_MODULES.join(', ')}.`, 'stop and report the lines above.');
  await confirm('upgrade', `Cannot be undone: version ${network.versionBeforeUpgrade + 1} will exist for ever, and until accept lands the deployer's key alone can withdraw from the treasury. Run propose and accept straight after.`);
  const stateNow = readStage(values);
  if (stateNow.stage !== 'before-upgrade') refuse(`the chain changed while you were reading: ${describeStage(stateNow).at(-1)}.`, `run ${SCRIPT_COMMAND} status.`);
  // sui compiles move/ again when it sends: check the files once more, now.
  checkSources(network, stateNow.upgradeKey);
  checkReviewedFiles();
  const sent = summarize(runSui(values.deployerFolder, 'the deployer\'s folder', upgradeArguments));
  return finishSend('upgrade', sent, values, () => {
    const after = readStage(values);
    if (after.stage !== 'upgraded') throw new ChainFailure(`after the upgrade the chain says: ${describeStage(after).join('; ')}`);
    const publishedCopy = join(RESULTS_FOLDER, 'Published.toml.after-upgrade');
    writeFileSync(publishedCopy, readFileSync(join(moveFolder, 'Published.toml')));
    say(`new package: ${after.newPackage} (version ${after.upgradeKey.version})`);
    const published = publishedTomlValues();
    if (published.publishedAt === after.newPackage && published.version === after.upgradeKey.version) say(`OK move/Published.toml now names it, as sui writes after an upgrade; leave it. A copy is in ${publishedCopy}.`);
    else say(`WARN move/Published.toml names ${published.publishedAt} version ${published.version}, not the new package: sui did not rewrite it as expected. Nothing from here uses it; leave it and report it. A copy is in ${publishedCopy}.`);
    const otherChanges = git(['status', '--porcelain', '--untracked-files=all']).output.split('\n').filter((line) => line && line !== ' M move/Published.toml');
    if (otherChanges.length) say(`WARN the upgrade also changed these files in the checkout; nothing from here uses them; leave them and report them:\n    ${otherChanges.join('\n    ')}`);
    say(`NEXT: ${SCRIPT_COMMAND} propose (straight away)`);
  });
}

async function commandPropose() {
  requireTerminal();
  const { network, values } = await openSession({ needsDeployer: true });
  const state = readStage(values);
  requireStage(state, 'upgraded', 'the proposal');
  requireDeployerGas(values, DEPLOYER_MINIMUM_FOR_ORDINARY, 'the proposal');
  const proposeArguments = ['client', 'call', '--package', state.newPackage, '--module', 'agent_registry', '--function', 'propose_treasury_admin', '--args', network.treasury, network.council, '--gas-budget', String(ORDINARY_GAS_BUDGET), '--json'];
  say('');
  say('About to send: the deployer proposes the council as treasury admin.');
  say(`  signed by: the deployer ${network.deployer}`);
  say(`  calls: ${state.newPackage}::agent_registry::propose_treasury_admin`);
  say(`  on the Treasury ${network.treasury}`);
  say(`  proposed admin: the council ${network.council}`);
  say(`  gas budget: ${suiAmount(ORDINARY_GAS_BUDGET)}`);
  say('Dry run (sends nothing):');
  const dryRun = summarize(runSui(values.deployerFolder, 'the deployer\'s folder', [...proposeArguments, '--dry-run']));
  printSummary(dryRun);
  const proposedInDryRun = (dryRun.result?.events ?? []).find((event) => event.type.endsWith('::TreasuryAdminProposed'))?.parsedJson?.proposed_admin;
  if (!dryRun.ok || String(proposedInDryRun).toLowerCase() !== network.council) refuse('the dry run did not propose the council.', 'stop and report the lines above.');
  await confirm('propose', 'This can be undone: until accept lands, the deployer can cancel or propose again. Nothing moves yet.');
  const stateNow = readStage(values);
  if (stateNow.stage !== 'upgraded') refuse(`the chain changed while you were reading: ${describeStage(stateNow).at(-1)}.`, `run ${SCRIPT_COMMAND} status.`);
  const sent = summarize(runSui(values.deployerFolder, 'the deployer\'s folder', proposeArguments));
  return finishSend('propose', sent, values, () => {
    const after = readStage(values);
    if (after.stage !== 'proposed') throw new ChainFailure(`after the proposal the chain says: ${describeStage(after).join('; ')}`);
    say(`NEXT: ${SCRIPT_COMMAND} accept`);
  });
}

/** What `sui keytool decode-or-verify-tx` shows of unsigned bytes, checked against what accept must be. */
function checkAcceptBytes(values, bytes, newPackage) {
  const network = values.network;
  const decoded = jsonFromOutput(runSui(values.reader.folder, 'member 1\'s folder', ['keytool', 'decode-or-verify-tx', '--tx-bytes', bytes, '--json']).stdout);
  const transaction = decoded?.tx?.V1;
  if (!transaction) refuse('the transaction bytes could not be decoded.', 'run accept again.');
  const programmable = transaction.kind?.ProgrammableTransaction ?? {};
  const commands = (programmable.commands ?? []).map((command) => (command.MoveCall ? `${command.MoveCall.package}::${command.MoveCall.module}::${command.MoveCall.function}` : Object.keys(command)[0]));
  const payment = transaction.gas_data?.payment ?? [];
  const inputs = programmable.inputs ?? [];
  const treasuryInput = inputs[0]?.Object?.SharedObject;
  const moveCallArguments = (programmable.commands ?? [])[0]?.MoveCall?.arguments ?? [];
  const validity = transaction.expiration?.Validity;
  // The folder answered with the pinned chain (checked at the start); its Base58 form is what the bytes carry.
  const chainBase58 = /^Base58:\s*(\S+)\s*$/m.exec(runSui(values.reader.folder, 'member 1\'s folder', ['client', 'chain-identifier']).stdout)?.[1];
  say(`  sender: ${transaction.sender}`);
  say(`  commands: ${commands.join(' | ')}`);
  say(`  argument: ${treasuryInput ? `the shared object ${treasuryInput.id} (${String(treasuryInput.mutability).toLowerCase()})` : JSON.stringify(inputs)}`);
  say(`  chain: ${validity?.chain ?? 'not named'}`);
  say(`  gas: paid from ${payment.length === 0 ? 'the council\'s address balance' : `${payment.length} coin(s)`}, budget ${suiAmount(transaction.gas_data?.budget ?? 0)}`);
  say(`  valid in epochs: ${JSON.stringify(transaction.expiration)}`);
  const problems = [];
  if (String(transaction.sender).toLowerCase() !== network.council) problems.push(`the sender is ${transaction.sender}`);
  if (commands.length !== 1 || commands[0].toLowerCase() !== `${newPackage}::agent_registry::accept_treasury_admin`.toLowerCase()) problems.push(`the commands are ${commands.join(' | ')}`);
  if (BigInt(transaction.gas_data?.budget ?? 0) !== ORDINARY_GAS_BUDGET) problems.push(`the gas budget is ${transaction.gas_data?.budget}`);
  if (String(transaction.gas_data?.owner).toLowerCase() !== network.council) problems.push(`gas is paid by ${transaction.gas_data?.owner}`);
  if (inputs.length !== 1 || String(treasuryInput?.id).toLowerCase() !== network.treasury || treasuryInput?.mutability !== 'Mutable') problems.push(`the inputs are ${JSON.stringify(inputs)}`);
  if (moveCallArguments.length !== 1 || moveCallArguments[0]?.Input !== 0) problems.push(`the call's arguments are ${JSON.stringify(moveCallArguments)}`);
  if (!validity || !chainBase58 || validity.chain !== chainBase58) problems.push(`the bytes name chain ${validity?.chain ?? 'none'}, not ${chainBase58 ?? 'the chain the folders answer with'}`);
  if (problems.length) refuse(`the bytes are not the council's acceptance: ${problems.join('; ')}.`, 'stop and report these lines.');
}

async function commandAccept() {
  requireTerminal();
  const { network, values, council, robotTool } = await openSession({ needsDeployer: false });
  const { verifyTransactionSignature } = await import('@mysten/sui/verify');
  const { fromBase64 } = await import('@mysten/sui/utils');
  const state = readStage(values);
  requireStage(state, 'proposed', 'the council\'s acceptance');
  requireCouncilGas(values);
  say('');
  say('About to send: the council accepts the treasury admin role.');
  say(`  signed by: the council ${network.council} (members ${SIGNING_MEMBERS.join(' and ')} of 3 sign on this machine)`);
  say(`  calls: ${state.newPackage}::agent_registry::accept_treasury_admin`);
  say(`  on the Treasury ${network.treasury}; the admin becomes ${network.council}`);
  say(`  gas budget: ${suiAmount(ORDINARY_GAS_BUDGET)}, paid by the council`);
  say('Dry run, with the council as sender (sends nothing):');
  const dryRun = simulateAcceptance(values, state.newPackage);
  printSummary(dryRun);
  if (!dryRun.ok) refuse('the dry run of the acceptance did not succeed.', 'stop and report the lines above.');
  const built = runSui(values.reader.folder, 'member 1\'s folder', ['client', 'call', '--package', state.newPackage, '--module', 'agent_registry', '--function', 'accept_treasury_admin', '--args', network.treasury, '--sender', network.council, '--gas-budget', String(ORDINARY_GAS_BUDGET), '--serialize-unsigned-transaction']);
  const unsignedBytes = built.stdout.trim().split('\n').pop()?.trim();
  if (!unsignedBytes || !/^[A-Za-z0-9+/=]+$/.test(unsignedBytes)) refuse(`the transaction could not be built: ${lastLines(built.combined, 3)}`, 'run accept again; if it repeats, report these lines.');
  say('The bytes the members will sign:');
  checkAcceptBytes(values, unsignedBytes, state.newPackage);
  await confirm('accept', `Cannot be undone by the deployer: once this lands, only the council, with 2 of 3 signatures, can hand the treasury admin role on. These bytes are valid for a short span of epochs only (shown above).`);
  const stateNow = readStage(values);
  if (stateNow.stage !== 'proposed') refuse(`the chain changed while you were reading: ${describeStage(stateNow).at(-1)}.`, `run ${SCRIPT_COMMAND} status.`);
  const transactionBytes = fromBase64(unsignedBytes);
  const partialSignatures = [];
  for (const memberNumber of SIGNING_MEMBERS) {
    const member = values.members[memberNumber - 1];
    const signed = jsonFromOutput(runSui(member.folder, `member ${memberNumber}'s folder`, ['keytool', 'sign', '--address', member.address, '--data', unsignedBytes, '--json']).stdout);
    if (!signed?.suiSignature) refuse(`member ${memberNumber}'s folder produced no signature.`, 'check that folder with check, then run accept again.');
    try {
      await verifyTransactionSignature(transactionBytes, signed.suiSignature, { address: member.address });
    } catch {
      refuse(`member ${memberNumber}'s signature is not a signature of these bytes by ${member.address}.`, 'stop and report this line.');
    }
    partialSignatures.push(signed.suiSignature);
    say(`  member ${memberNumber} signed (${member.address})`);
  }
  if (network.isRehearsal && process.env.HANDOVER_REHEARSAL_PAUSE_AFTER_SIGNING === 'yes') {
    // Rehearsal only: waits here so the harness can press Ctrl-C between signing and sending.
    say('REHEARSAL: paused after signing, before sending. Press Ctrl-C.');
    await new Promise(() => setInterval(() => {}, 1000));
  }
  const combinedSignature = robotTool.multisigOf(council.members, council.threshold).combinePartialSignatures(partialSignatures);
  try {
    await verifyTransactionSignature(transactionBytes, combinedSignature, { address: network.council });
  } catch {
    refuse('the combined signature does not verify for the council address.', 'stop and report this line.');
  }
  say(`  combined: 2 of 3, for ${network.council}`);
  const sent = summarize(runSui(values.reader.folder, 'member 1\'s folder', ['client', 'execute-signed-tx', '--tx-bytes', unsignedBytes, '--signatures', combinedSignature, '--json']));
  return finishSend('accept', sent, values, () => {
    const after = readStage(values);
    if (after.stage !== 'accepted') throw new ChainFailure(`after the acceptance the chain says: ${describeStage(after).join('; ')}`);
    say(`NEXT: ${SCRIPT_COMMAND} send-key`);
  });
}

async function commandSendKey() {
  requireTerminal();
  const { network, values, council } = await openSession({ needsDeployer: true });
  const state = readStage(values);
  requireStage(state, 'accepted', 'sending the upgrade key');
  requireDeployerGas(values, DEPLOYER_MINIMUM_FOR_ORDINARY, 'sending the upgrade key');
  // Three ways to the address the key goes to; it is sent only if all agree.
  const addressFromCouncilFile = council.address;
  const treasuryAdminOnChain = state.treasury.admin;
  say('The address the key goes to, three ways:');
  say(`  recomputed from ${COUNCIL_FILE_IN_CHECKOUT}: ${addressFromCouncilFile}`);
  say(`  treasury admin on chain (2 members signed for it in accept): ${treasuryAdminOnChain}`);
  say(`  written in this script: ${network.council}`);
  if (addressFromCouncilFile !== network.council || treasuryAdminOnChain !== network.council) refuse('the three addresses do not agree.', 'stop and report these lines. The key must never go to an address the council cannot sign for.');
  const transferArguments = ['client', 'transfer', '--object-id', network.upgradeCap, '--to', network.council, '--gas-budget', String(ORDINARY_GAS_BUDGET), '--json'];
  say('');
  say('About to send: the deployer sends the upgrade key to the council.');
  say(`  signed by: the deployer ${network.deployer}`);
  say(`  object: the upgrade key ${network.upgradeCap} (package ${state.newPackage}, version ${state.upgradeKey.version})`);
  say(`  to: the council ${network.council}`);
  say(`  gas budget: ${suiAmount(ORDINARY_GAS_BUDGET)}`);
  say('Dry run (sends nothing):');
  const dryRun = summarize(runSui(values.deployerFolder, 'the deployer\'s folder', [...transferArguments, '--dry-run']));
  printSummary(dryRun);
  const newOwner = (dryRun.result?.objectChanges ?? []).find((change) => String(change.objectType).endsWith('::package::UpgradeCap'))?.owner?.AddressOwner;
  if (!dryRun.ok || String(newOwner).toLowerCase() !== network.council) refuse('the dry run did not hand the upgrade key to the council.', 'stop and report the lines above.');
  await confirm('send-key', 'ONE-WAY: once this lands, only the council (2 of 3 signatures) can move the upgrade key or upgrade the package. The deployer cannot take it back.');
  const stateNow = readStage(values);
  if (stateNow.stage !== 'accepted' || stateNow.upgradeKey.owner !== network.deployer) refuse(`the chain changed while you were reading: ${describeStage(stateNow).at(-1)}.`, `run ${SCRIPT_COMMAND} status.`);
  const sent = summarize(runSui(values.deployerFolder, 'the deployer\'s folder', transferArguments));
  return finishSend('send-key', sent, values, () => {
    const after = readStage(values);
    if (after.stage !== 'complete') throw new ChainFailure(`after sending the key the chain says: ${describeStage(after).join('; ')}`);
    say(`NEXT: ${SCRIPT_COMMAND} prove`);
  });
}

function finishSend(stepName, sent, values, afterSuccess) {
  printSummary(sent);
  const savedPath = saveResult(RESULT_FILES[stepName], sent.landed ? sent.result : sent.text);
  say(`result saved: ${savedPath}`);
  if (!sent.landed) throw new ChainFailure(`${stepName} produced no result: nothing landed. Run ${SCRIPT_COMMAND} status before anything else.`);
  if (!sent.ok) throw new ChainFailure(`${stepName} landed but failed on chain (${sent.digest}): ${sent.status.error}. Only gas was spent. Run ${SCRIPT_COMMAND} status.`);
  afterSuccess();
}

async function commandProve() {
  const { network, values, report } = await openSession({ needsDeployer: true });
  const state = readStage(values);
  requireStage(state, 'complete', 'the proof');
  printReport(report);
  const sources = sourcesLineAfterUpgrade(network, state.upgradeKey);
  printSourcesAfterUpgrade(sources);
  // The upgrade proofs compile a copy of the proven tree, so they never depend on the local move/ files.
  const provenCopy = provenMoveCopy(network, state.upgradeKey);
  const moveFolder = provenCopy.moveFolder;
  const deployerTries = (label, callArguments) => {
    const attempt = summarize(runSui(values.deployerFolder, 'the deployer\'s folder', [...callArguments, '--dry-run', '--json']));
    const refused = attempt.landed ? !attempt.ok : true;
    return { label, expected: 'refused', passed: refused, detail: attempt.landed ? (attempt.ok ? 'succeeded' : `abort ${attempt.abortCode}`) : attempt.text.split('\n')[0] };
  };
  const callFrom = (packageId, functionName, functionArguments) => ['client', 'call', '--package', packageId, '--module', 'agent_registry', '--function', functionName, '--args', ...functionArguments, '--gas-budget', String(ORDINARY_GAS_BUDGET)];
  const checks = [];
  const withdraw = deployerTries('the deployer tries to withdraw 1 MIST', callFrom(state.newPackage, 'withdraw_from_treasury', [network.treasury, '1', network.deployer]));
  const feeNew = deployerTries('the deployer tries to change a fee', callFrom(state.newPackage, 'set_attestation_fee', [network.treasury, '0']));
  const feeOld = deployerTries('the deployer tries to change a fee through the old package ID', callFrom(network.currentPackage, 'set_attestation_fee', [network.treasury, '0']));
  for (const check of [withdraw, feeNew, feeOld]) check.passed = check.passed && check.detail === `abort ${ABORT_NOT_TREASURY_ADMIN}`;
  checks.push(withdraw, feeNew, feeOld);
  const councilFee = summarize(runSui(values.reader.folder, 'member 1\'s folder', [...callFrom(state.newPackage, 'set_attestation_fee', [network.treasury, String(state.treasury.attestationFee)]), '--sender', network.council, '--dry-run', '--json']));
  checks.push({ label: 'the council changes a fee (to its current value)', expected: 'success', passed: councilFee.ok, detail: councilFee.ok ? 'success' : (councilFee.landed ? councilFee.status.error : councilFee.text.split('\n')[0]) });
  const upgradeArguments = [...provenCopy.upgradeCommand, moveFolder, '--upgrade-capability', network.upgradeCap, '--gas-budget', String(UPGRADE_GAS_BUDGET), '--dry-run', '--json'];
  const deployerUpgrade = summarize(runSui(values.deployerFolder, 'the deployer\'s folder', upgradeArguments));
  // Sui refuses before running anything: "Object <key> is owned by account address <council>, but
  // given owner/signer address is <deployer>". Any other failure does not count as the proof.
  const ownerRefusal = new RegExp(`Object ${network.upgradeCap} is owned by account address (0x[0-9a-f]+)`).exec(deployerUpgrade.fullText ?? '');
  checks.push({ label: 'the deployer tries to upgrade', expected: 'refused: the key is the council\'s', passed: !deployerUpgrade.ok && ownerRefusal?.[1] === network.council, detail: deployerUpgrade.ok ? 'succeeded' : (ownerRefusal ? `refused: the key is owned by ${ownerRefusal[1]}` : (deployerUpgrade.landed ? deployerUpgrade.status.error : (deployerUpgrade.text ?? '').split('\n').filter((line) => line.trim()).pop() ?? '')) });
  const councilUpgrade = summarize(runSui(values.reader.folder, 'member 1\'s folder', [...upgradeArguments, '--sender', network.council]));
  provenCopy.remove();
  const councilUpgradeVersion = (councilUpgrade.result?.objectChanges ?? []).find((change) => change.type === 'published')?.version;
  checks.push({ label: 'the council upgrades (same code, simulated)', expected: `success, version ${state.upgradeKey.version + 1}`, passed: councilUpgrade.ok && Number(councilUpgradeVersion) === state.upgradeKey.version + 1, detail: councilUpgrade.ok ? `success, version ${councilUpgradeVersion}` : (councilUpgrade.landed ? councilUpgrade.status.error : councilUpgrade.text.replace(/\n\s*/g, ' | ')) });
  say('Proof on chain (dry runs, nothing is sent):');
  for (const check of checks) say(`  ${check.passed ? 'OK' : 'FAIL'} ${check.label}: ${check.detail} (expected ${check.expected})`);
  const steps = Object.entries(RESULT_FILES).map(([stepName, fileName]) => {
    const path = join(RESULTS_FOLDER, fileName);
    const saved = holdsSuccess(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
    return { step: stepName, file: fileName, digest: saved?.digest ?? null };
  });
  for (const step of steps) say(`  ${step.digest ? 'OK' : 'MISSING'} ${step.step}: ${step.digest ?? `no saved success in results/${step.file}`}`);
  const allPassed = checks.every((check) => check.passed);
  const record = {
    format: 'agentcivics-earlier-package-handover/1',
    network: network.isRehearsal ? network.label : 'testnet',
    recordedAt: new Date().toISOString(),
    checkoutCommit: git(['rev-parse', 'HEAD']).output,
    provenCommit: network.provenCommit,
    reviewedCommands: readFileSync(join(WORK_FOLDER, REVIEWED_COMMANDS_FILE), 'utf8').trim(),
    localMoveFiles: sources.ok ? 'as expected' : sources.line,
    originalPackage: network.originalPackage,
    previousPackage: network.currentPackage,
    newPackage: state.newPackage,
    upgradeKey: { id: network.upgradeCap, owner: state.upgradeKey.owner, version: state.upgradeKey.version },
    treasury: { id: network.treasury, admin: state.treasury.admin },
    council: network.council,
    steps,
    proof: checks,
    allProofsPassed: allPassed,
  };
  if (!allPassed) {
    say('');
    say(`FAIL at least one proof did not give the expected result. The record was not saved. Run nothing more and report the lines above.`);
    process.exitCode = 3;
    return;
  }
  const recordPath = saveResult(RECORD_FILE, record);
  say(`record saved: ${recordPath}`);
  say(`DONE. Hand over the files in ${RESULTS_FOLDER} (public information: digests, IDs, events; no key). A follow-up pull request updates the records from them.`);
}

// ── main ────────────────────────────────────────────────────────────────

const COMMANDS = {
  status: commandStatus,
  check: commandCheck,
  upgrade: commandUpgrade,
  propose: commandPropose,
  accept: commandAccept,
  'send-key': commandSendKey,
  prove: commandProve,
};

const commandName = process.argv[2];
if (!COMMANDS[commandName] || process.argv.length > 3) {
  console.error(`REFUSED: unknown command ${JSON.stringify(process.argv.slice(2).join(' '))}.\n  What to do: use one of ${Object.keys(COMMANDS).join(', ')}, with nothing after it.\nNothing was sent.`);
  process.exit(2);
}
try {
  await COMMANDS[commandName]();
} catch (error) {
  if (error instanceof AlreadyDone) {
    say(`ALREADY DONE: ${error.message}`);
    say('Nothing was sent.');
    process.exit(0);
  }
  const fromRobotTool = error?.constructor?.name === 'Refusal';
  if (error instanceof Refusal || fromRobotTool) {
    console.error(`REFUSED: ${error.message}`);
    console.error('Nothing was sent.');
    process.exit(2);
  }
  if (error instanceof ChainFailure) {
    console.error(`FAILED: ${error.message}`);
    process.exit(3);
  }
  console.error(`ERROR (unexpected; nothing more was sent): ${error.stack ?? error.message}`);
  process.exit(1);
}
