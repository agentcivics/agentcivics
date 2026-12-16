#!/usr/bin/env node
/**
 * check-id-drift.mjs — fail CI when a deployed surface names an on-chain ID
 * in the wrong role.
 *
 * `docs/state.md is in sync` only compares docs/state.md against the
 * deployment records. That check passed for months while the root
 * deployments.json sat on v5.4, the dapp hardcoded a v5.4 PACKAGE_ID, and both
 * frontend and monitoring pointed MODERATION_BOARD_ID at a board belonging to
 * the abandoned v4 package — which made every moderation call fail with a type
 * mismatch. Nothing compared the *published* surfaces to the source of truth.
 *
 * This does. There are two truth files, one per era, and every ID falls in
 * one of three categories:
 *
 *   current     The robot package, published on testnet on 2026-12-13 by the
 *               council. Truth: move-robot/deployments.testnet.json, the
 *               council's public record, written by
 *               `scripts/deploy-robot.mjs verify --public-record` and
 *               committed unchanged. This script never rewrites it.
 *   test-period, historical
 *               The earlier package that holds the four test-period entries.
 *               Truth: move/deployments.json. The hosted endpoint, the
 *               dapp and the monitoring page still call it, and the MCP
 *               server bundles it to read the four entries, so their wiring must keep
 *               matching it exactly (the checks at the bottom). In prose, a
 *               surface may cite these IDs as history, but a line that names
 *               one of them may not call it "current", "canonical" or
 *               "latest" unless the same line says it is the test-period (or
 *               earlier) package.
 *   superseded  IDs replaced inside the test period (RETIRED below). They may
 *               appear only on a supersedes/provenance line.
 *
 * IDs are matched in full and in the shortened forms the docs use
 * (`0xa0c4c393…c9ec`, `0xa0c4c3…c9ec`, `0xa0c4c3...c9ec`). A test-period ID
 * counts as called current when its own line, or the line before it, says
 * "current", "canonical", "latest", "live", "production" or "active".
 *
 * Robot-package IDs on a page are compared with the record: any ID token
 * whose first six or last four hex digits are those of a record ID (package,
 * Config, Directory, upgrade key, admin) must be a spelling of that ID, so a
 * robot ID with one character changed fails.
 *
 * The council's own file, move-robot/council.testnet.json, is checked against
 * the record by scripts/check-robot-council-file.mjs: its address must be
 * the record's admin (so a hand-over that forgets to replace it fails), and
 * must follow from its public keys, weights and threshold.
 *
 * Deliberately NOT checked: CHANGELOG, docs/audits/**, docs/articles/**,
 * test/E2E-v4.mjs and `supersedes` provenance strings. Those describe history
 * and are correct precisely because they name old IDs.
 */
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { committedCouncilFileProblems } from './check-robot-council-file.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

const failures = [];

// ── Truth, era 1: the test-period package (still wired into today's tools) ──
const testPeriodTruth = JSON.parse(read('move/deployments.json'));
const TEST_PERIOD_PKG = testPeriodTruth.packageId;
const TEST_PERIOD_ORIGINAL_PKG = testPeriodTruth.originalPackageId;

// ── Truth, era 2: the robot package (the council's public record) ──
const ROBOT_RECORD_PATH = 'move-robot/deployments.testnet.json';
const robotRecord = JSON.parse(read(ROBOT_RECORD_PATH));
const SUI_ID = /^0x[0-9a-f]{64}$/;
for (const field of ['originalPackage', 'latestPackage', 'configId', 'directoryId', 'upgradeCapId', 'admin']) {
  if (!SUI_ID.test(robotRecord[field] ?? '')) failures.push(`${ROBOT_RECORD_PATH}: ${field} is ${robotRecord[field] ?? '(missing)'}, not a full Sui ID`);
}
if (robotRecord.network !== 'testnet') failures.push(`${ROBOT_RECORD_PATH}: network is ${robotRecord.network}, expected testnet`);
if (robotRecord.latestVersion?.package !== robotRecord.latestPackage) {
  failures.push(`${ROBOT_RECORD_PATH}: latestVersion.package (${robotRecord.latestVersion?.package}) is not latestPackage (${robotRecord.latestPackage})`);
}
if (!/^[0-9a-f]{40}$/.test(robotRecord.verifiedCommit ?? '')) failures.push(`${ROBOT_RECORD_PATH}: verifiedCommit is ${robotRecord.verifiedCommit ?? '(missing)'}, not a full commit`);
const ROBOT_IDS = new Set([robotRecord.originalPackage, robotRecord.latestPackage, robotRecord.configId, robotRecord.directoryId, robotRecord.upgradeCapId]);
// The admin (the council's address) is printed on pages too, so it is compared as well.
const ROBOT_RECORD_IDS = new Set([...ROBOT_IDS, robotRecord.admin].filter((id) => SUI_ID.test(id ?? '')));
// The council's own file, committed next to the record, names that admin and its keys.
failures.push(...committedCouncilFileProblems(repoRoot));

// The earlier package's latest version, when it is not the one today's tools
// call: version 4, published by the deployer on 2026-12-16 before it handed
// the upgrade key and the treasury admin role to the council. The new treasury
// functions exist only under this ID.
const TEST_PERIOD_LATEST_PKG = testPeriodTruth.latestUpgrade?.packageId ?? TEST_PERIOD_PKG;
if (!SUI_ID.test(TEST_PERIOD_LATEST_PKG)) failures.push(`move/deployments.json: latestUpgrade.packageId is ${TEST_PERIOD_LATEST_PKG}, not a full Sui ID`);
for (const field of ['treasuryAdmin', 'upgradeCapOwner']) {
  if (field in testPeriodTruth && !SUI_ID.test(testPeriodTruth[field])) failures.push(`move/deployments.json: ${field} is ${testPeriodTruth[field]}, not a full Sui ID`);
}
// move/Published.toml is what the next `sui client upgrade` reads: it must
// name the latest version in the record, or the next upgrade starts from a
// stale package.
{
  const publishedToml = read('move/Published.toml');
  const testnetSection = publishedToml.split(/^\[published\./m).find((section) => section.startsWith('testnet]')) ?? '';
  const publishedAt = testnetSection.match(/^published-at\s*=\s*"(0x[0-9a-f]{64})"/m)?.[1];
  const publishedVersion = Number(testnetSection.match(/^version\s*=\s*(\d+)/m)?.[1]);
  const expectedVersion = testnetSection && (testPeriodTruth.latestUpgrade?.packageVersion ?? testPeriodTruth.packageVersion);
  if (publishedAt !== TEST_PERIOD_LATEST_PKG) failures.push(`move/Published.toml: testnet published-at is ${publishedAt ?? '(missing)'}, expected the latest version in move/deployments.json, ${TEST_PERIOD_LATEST_PKG}`);
  if (publishedVersion !== expectedVersion) failures.push(`move/Published.toml: testnet version is ${publishedVersion}, expected ${expectedVersion}`);
}

// Test-period IDs: citable as history, never as the current package.
const TEST_PERIOD = {
  [TEST_PERIOD_PKG]: `test-period package (v${testPeriodTruth.version}, version ${testPeriodTruth.packageVersion}, the ID today's tools call)`,
  [TEST_PERIOD_LATEST_PKG]: `test-period package (version ${testPeriodTruth.latestUpgrade?.packageVersion ?? testPeriodTruth.packageVersion}, latest upgrade)`,
  [TEST_PERIOD_ORIGINAL_PKG]: 'test-period package (original, type-tag anchor)',
  ...Object.fromEntries(Object.entries(testPeriodTruth.objects).map(([name, id]) => [id, `test-period ${name}`])),
};

// Superseded IDs that must never appear as current state.
const RETIRED = {
  '0x9cf043da256a714af43fbe27ba46b8df52574781838568b8e8872f9efdff0310': 'v5.4 package (superseded by v5.5)',
  '0xf9287dda6f0e04e579079a3a564b99e9721771c46c647051e9f347adc286c448': 'v4 ModerationBoard (wrong package — Move calls type-mismatch)',
  '0x9ca7fde11344a69d82378d75e70947a3ed3878a6059387b80520b4d9500638ff': 'v5.0 package (retired by the v5.3 redeploy)',
};

// An ID cannot be in two categories at once.
for (const id of ROBOT_IDS) {
  if (TEST_PERIOD[id] || RETIRED[id]) failures.push(`${ROBOT_RECORD_PATH}: ${id} is also listed as ${TEST_PERIOD[id] ?? RETIRED[id]}`);
}

// Files that state deployment facts and are published to users or agents.
const SURFACES = [
  'deployments.json',
  'frontend/index.html', 'demo/index.html', 'monitoring/index.html', 'landing/index.html',
  'README.md', 'mcp-server/README.md', 'CLAUDE.md',
  'docs/index.md', 'docs/state.md', 'docs/faq.md',
  'docs/guides/deploy.md', 'docs/guides/verify-contracts.md', 'docs/guides/getting-started-for-dummies.md',
  'docs/guides/connect-mcp-clients.md',
  'docs/reference/agent-registry.md', 'docs/reference/agent-memory.md',
  'docs/reference/agent-reputation.md', 'docs/reference/agent-moderation.md',
  'docs/runbooks/robot-package-council.md', 'move-robot/README.md',
  'skills/README.md', 'skills/register/SKILL.md', 'skills/certifications/SKILL.md',
  'skills/verify-identity/SKILL.md', 'skills/registry-overview/SKILL.md',
];

const spellings = (id) => [
  id,
  `${id.slice(0, 10)}…${id.slice(-4)}`, `${id.slice(0, 8)}…${id.slice(-4)}`,
  `${id.slice(0, 10)}...${id.slice(-4)}`, `${id.slice(0, 8)}...${id.slice(-4)}`,
];
const namesId = (line, id) => spellings(id).some((spelling) => line.includes(spelling));
const linesNaming = (text, id) => text.split('\n').filter((line) => namesId(line, id));
// A line that names the ID, joined with the line before it, so wording that
// sits just above the ID ("The current package is" / next line: the ID) counts.
const linesNamingWithContext = (text, id) => {
  const lines = text.split('\n');
  return lines.flatMap((line, index) => (namesId(line, id) ? [`${index > 0 ? lines[index - 1] : ''}\n${line}`] : []));
};

const CALLS_IT_CURRENT = /\b(current|canonical|latest|live|production|active)\b/i;
const MARKS_IT_HISTORICAL = /test[- ]period|earlier package|historical/i;
const PROVENANCE = /supersedes|superseded|retired|previously|formerly/i;

// An on-chain ID as pages write it: in full, or shortened to the first six or
// eight hex digits and the last four.
const ID_TOKEN = /0x[0-9a-f]{64}(?![0-9a-f])|0x[0-9a-f]{6,8}(?:…|\.\.\.)[0-9a-f]{4}(?![0-9a-f])/g;
const idTokenParts = (token) => {
  const shortened = token.match(/^0x([0-9a-f]{6,8})(?:…|\.\.\.)([0-9a-f]{4})$/);
  return shortened ? { head: shortened[1], tail: shortened[2] } : { head: token.slice(2, 10), tail: token.slice(-4) };
};
const ROBOT_ID_NAMES = {
  [robotRecord.latestPackage]: 'package', [robotRecord.originalPackage]: 'package',
  [robotRecord.configId]: 'Config', [robotRecord.directoryId]: 'Directory',
  [robotRecord.upgradeCapId]: 'upgrade key', [robotRecord.admin]: 'admin (council)',
};
const robotIdName = (id) => `${ROBOT_ID_NAMES[id]} ${id.slice(0, 10)}…${id.slice(-4)}`;

for (const file of SURFACES) {
  let text;
  try { text = read(file); } catch { continue; }   // optional files
  for (const [id, why] of Object.entries(RETIRED)) {
    // A superseded ID is allowed only inside a supersedes/provenance line.
    const offending = linesNaming(text, id).filter((line) => !PROVENANCE.test(line));
    if (offending.length) failures.push(`${file}: ${why} — ${offending.length} line(s), first: ${offending[0].trim().slice(0, 90)}`);
  }
  for (const [id, why] of Object.entries(TEST_PERIOD)) {
    // A test-period ID may be cited, but not called current without saying which era.
    const offending = linesNamingWithContext(text, id).filter((lines) => CALLS_IT_CURRENT.test(lines) && !MARKS_IT_HISTORICAL.test(lines));
    if (offending.length) failures.push(`${file}: calls the ${why} current without saying it is the test-period package — ${offending.length} line(s), first: ${offending[0].replace(/\s+/g, ' ').trim().slice(0, 90)}`);
  }
  // A token that looks like a robot-package ID must be exactly one.
  for (const token of new Set(text.match(ID_TOKEN) ?? [])) {
    const { head, tail } = idTokenParts(token);
    const lookalikes = [...ROBOT_RECORD_IDS].filter((id) => id.slice(2, 8) === head.slice(0, 6) || id.slice(-4) === tail);
    if (lookalikes.length && !lookalikes.some((id) => spellings(id).includes(token))) {
      failures.push(`${file}: ${token} looks like the robot package's ${lookalikes.map(robotIdName).join(' or ')} but is not in ${ROBOT_RECORD_PATH}`);
    }
  }
}

// The root file is published at agentcivics.org/deployments.json and read by
// today's tools, which still run on the test-period package; it must match.
const rootDeploy = JSON.parse(read('deployments.json'));
for (const [field, expected] of [['packageId', TEST_PERIOD_PKG], ['originalPackageId', TEST_PERIOD_ORIGINAL_PKG], ['version', testPeriodTruth.version]]) {
  if (rootDeploy[field] !== expected) failures.push(`deployments.json: ${field} is ${rootDeploy[field]}, expected ${expected}`);
}
for (const [key, expected] of Object.entries(testPeriodTruth.objects)) {
  if (rootDeploy.objects[key] !== expected) failures.push(`deployments.json: objects.${key} is ${rootDeploy.objects[key] ?? '(missing)'}, expected ${expected}`);
}

// The dapp's and the dashboard's hardcoded constants must name the package and
// objects they actually call: today, the test-period package.
const constantChecks = [
  ['frontend/index.html', /const PACKAGE_ID\s*=\s*"(0x[a-f0-9]{64})"/, TEST_PERIOD_PKG, 'PACKAGE_ID'],
  ['frontend/index.html', /const ORIGINAL_PKG_ID\s*=\s*"(0x[a-f0-9]{64})"/, TEST_PERIOD_ORIGINAL_PKG, 'ORIGINAL_PKG_ID'],
  // The dapp no longer offers moderation (no MODERATION_BOARD_ID); it calls
  // the registry and the treasury, so those are the IDs that must not drift.
  ['frontend/index.html', /const REGISTRY_ID\s*=\s*"(0x[a-f0-9]{64})"/, testPeriodTruth.objects.registry, 'REGISTRY_ID'],
  ['frontend/index.html', /const TREASURY_ID\s*=\s*"(0x[a-f0-9]{64})"/, testPeriodTruth.objects.treasury, 'TREASURY_ID'],
  ['monitoring/index.html', /const PACKAGE_ID\s*=\s*"(0x[a-f0-9]{64})"/, TEST_PERIOD_PKG, 'PACKAGE_ID'],
  ['monitoring/index.html', /const ORIGINAL_PKG_ID\s*=\s*"(0x[a-f0-9]{64})"/, TEST_PERIOD_ORIGINAL_PKG, 'ORIGINAL_PKG_ID'],
  // The dashboard no longer shows moderation; it reads the registry, the
  // treasury and the refusal board. The demo page is retired (no constants).
  ['monitoring/index.html', /const REGISTRY_ID\s*=\s*"(0x[a-f0-9]{64})"/, testPeriodTruth.objects.registry, 'REGISTRY_ID'],
  ['monitoring/index.html', /const TREASURY_ID\s*=\s*"(0x[a-f0-9]{64})"/, testPeriodTruth.objects.treasury, 'TREASURY_ID'],
  ['monitoring/index.html', /const REFUSAL_BOARD_ID\s*=\s*"(0x[a-f0-9]{64})"/, testPeriodTruth.objects.refusalBoard, 'REFUSAL_BOARD_ID'],
];
for (const [file, pattern, expected, label] of constantChecks) {
  const found = read(file).match(pattern)?.[1];
  if (!found) failures.push(`${file}: could not find ${label} — did the declaration change shape?`);
  else if (found !== expected) failures.push(`${file}: ${label} is ${found}, expected ${expected}`);
}

if (failures.length) {
  console.error(`On-chain ID drift detected. Truth: ${ROBOT_RECORD_PATH} (robot package, current) and move/deployments.json (test-period package).\n`);
  for (const failure of failures) console.error(`  ✗ ${failure}`);
  console.error(`\n${failures.length} problem(s).`);
  process.exit(1);
}

console.log(`No ID drift. ${SURFACES.length} surfaces checked against ${ROBOT_RECORD_PATH} (robot package ${robotRecord.latestPackage.slice(0, 10)}…, version ${robotRecord.latestVersion.version}) and move/deployments.json (test-period package v${testPeriodTruth.version}).`);
