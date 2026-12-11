#!/usr/bin/env node
/**
 * Two checks on the robot package (move-robot/) that the independent review
 * asked for before the package is published. CI runs both; each fails the
 * job on its own.
 *
 * 1. Frozen functions. `authorize_upgrade` and `commit_upgrade` skip the
 *    version guard, so every published version keeps them callable forever,
 *    and `migrate` cannot shut them off. They rely on `assert_admin`, and
 *    `accept_admin` is the only function that writes the admin, which holds
 *    the upgrade key. A mistake in any of the four in a later version would
 *    be permanent. This check fails if any of them differs from the text
 *    pinned below (comments and spacing aside). Changing one is possible, but
 *    only by changing this file in the same pull request, where a reviewer
 *    sees it.
 *
 * 2. VERSION. An upgrade must raise `VERSION` in sources/config.move above
 *    the last published version, or `migrate` could never lock out the
 *    version it replaces. The last published version is read from
 *    move-robot/deployments.<network>.json, which scripts/deploy-robot.mjs
 *    writes after verify passes on a public network. If the sources differ
 *    from the published commit and VERSION is not above the last published
 *    one, the check fails. With nothing published yet, it passes and says so.
 *
 * Usage: node scripts/check-robot-upgrade-rules.mjs [--package-dir <dir>]
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_PACKAGE_DIRECTORY = join(REPOSITORY_ROOT, 'move-robot');

/**
 * SHA-256 of each function's text, with comments removed and runs of white
 * space collapsed to one space. Pinned from the source merged in #113.
 */
export const FROZEN_FUNCTIONS = {
  authorize_upgrade: '693a527b911bd99ebe48ba1809e499d4fa5ec8ec92d30e7d40db3e73a95f64c6',
  commit_upgrade: '7cd0240ee43bf494b099f02be3ea9d0769d575c6ea360b3928d37f8f6d3d2ff1',
  assert_admin: 'ed73f725e7d76a38b719e2566be4f32d504e63726cf832b245f9afe3a9c209ad',
  accept_admin: '3bf197e45a5a5bad455fbe10ab496328aef6b21101965829e5dbd21bbc39574d',
};

/** Removes Move comments and collapses white space. */
function normalizedMoveText(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The text of `fun <name>` up to its closing brace, or null. Every match is returned. */
function functionTexts(source, functionName) {
  const texts = [];
  const pattern = new RegExp(`(?:^|\\n)[ \\t]*((?:public(?:\\([a-z]+\\))? )?(?:entry )?fun ${functionName}\\s*[(<])`, 'g');
  for (const match of source.matchAll(pattern)) {
    const start = match.index + match[0].indexOf(match[1]);
    const bodyStart = source.indexOf('{', start);
    let depth = 0;
    let end = bodyStart;
    for (; end < source.length; end += 1) {
      if (source[end] === '{') depth += 1;
      if (source[end] === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    texts.push(source.slice(start, end + 1));
  }
  return texts;
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/** Problems with the frozen functions in `packageDirectory`; empty when all four are unchanged. */
export function frozenFunctionProblems(packageDirectory = DEFAULT_PACKAGE_DIRECTORY) {
  const sourcesDirectory = join(packageDirectory, 'sources');
  const sources = readdirSync(sourcesDirectory).filter((fileName) => fileName.endsWith('.move'))
    .map((fileName) => ({ fileName, source: normalizedMoveSource(readFileSync(join(sourcesDirectory, fileName), 'utf8')) }));
  const problems = [];
  for (const [functionName, pinnedHash] of Object.entries(FROZEN_FUNCTIONS)) {
    const found = sources.flatMap(({ fileName, source }) => functionTexts(source, functionName).map((text) => ({ fileName, text })));
    if (found.length !== 1) {
      problems.push(`${functionName}: found ${found.length} definitions (expected exactly one, in config.move)`);
      continue;
    }
    const [{ fileName, text }] = found;
    const normalized = normalizedMoveText(text);
    if (fileName !== 'config.move') problems.push(`${functionName} moved from config.move to ${fileName}`);
    if (sha256(normalized) !== pinnedHash) problems.push(`${functionName} changed. It stays callable in every published version, so a change is permanent. Now:\n    ${normalized}`);
  }
  return problems;
}

/** Comments inside the source are kept for function lookup; only line endings are unified. */
function normalizedMoveSource(source) {
  return source.replace(/\r\n/g, '\n');
}

function declaredVersion(packageDirectory) {
  const match = readFileSync(join(packageDirectory, 'sources', 'config.move'), 'utf8').match(/^const VERSION: u64 = (\d+);/m);
  if (!match) throw new Error('config.move declares no VERSION');
  return Number(match[1]);
}

/** The last version recorded as published on any public network, with its commit. */
function lastPublished(packageDirectory) {
  const records = readdirSync(packageDirectory).filter((fileName) => /^deployments\.[a-z]+\.json$/.test(fileName));
  let latest = null;
  for (const fileName of records) {
    const record = JSON.parse(readFileSync(join(packageDirectory, fileName), 'utf8'));
    for (const entry of record.publishedVersions ?? []) {
      if (!latest || entry.version > latest.version) latest = { version: entry.version, network: record.network, commit: record.verifiedCommit, fileName };
    }
  }
  return latest;
}

/**
 * Whether the package's sources are exactly those of move-robot/sources at
 * `commit`. null when the commit is not in this clone.
 */
function sameSourcesAsCommit(packageDirectory, commit) {
  let committedFiles;
  try {
    committedFiles = execFileSync('git', ['ls-tree', '-r', '--name-only', commit, '--', 'move-robot/sources'], { cwd: REPOSITORY_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').filter(Boolean);
  } catch {
    return null;
  }
  const localFiles = readdirSync(join(packageDirectory, 'sources')).map((fileName) => `move-robot/sources/${fileName}`);
  if (committedFiles.length !== localFiles.length || !committedFiles.every((path) => localFiles.includes(path))) return false;
  return committedFiles.every((path) => {
    const committed = execFileSync('git', ['show', `${commit}:${path}`], { cwd: REPOSITORY_ROOT, encoding: 'utf8' });
    return committed === readFileSync(join(packageDirectory, 'sources', path.split('/').pop()), 'utf8');
  });
}

/** Problems with VERSION, and a line saying what was compared. */
export function versionProblems(packageDirectory = DEFAULT_PACKAGE_DIRECTORY) {
  const version = declaredVersion(packageDirectory);
  const published = lastPublished(packageDirectory);
  if (!published) return { problems: [], summary: `Nothing is published yet (no move-robot/deployments.<network>.json), so any VERSION passes. VERSION is ${version}.` };
  if (version > published.version) return { problems: [], summary: `VERSION ${version} is above the last published version ${published.version} (${published.network}).` };
  if (!published.commit) return { problems: [`${published.fileName} records version ${published.version} without a commit, so it cannot tell whether the sources changed. VERSION is ${version}.`], summary: '' };
  const sourcesUnchanged = sameSourcesAsCommit(packageDirectory, published.commit);
  if (sourcesUnchanged === null) return { problems: [`Cannot compare with the published commit ${published.commit} (not in this clone; fetch the full history).`], summary: '' };
  if (sourcesUnchanged && version === published.version) return { problems: [], summary: `The sources are those of the published version ${published.version} (commit ${published.commit}).` };
  return {
    problems: [`The sources differ from the published version ${published.version} (commit ${published.commit} on ${published.network}), but VERSION is ${version}. Raise VERSION in move-robot/sources/config.move to ${published.version + 1} for this upgrade.`],
    summary: '',
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const packageDirectoryIndex = process.argv.indexOf('--package-dir');
  const packageDirectory = packageDirectoryIndex > 0 ? resolve(process.argv[packageDirectoryIndex + 1]) : DEFAULT_PACKAGE_DIRECTORY;
  if (!existsSync(join(packageDirectory, 'sources', 'config.move'))) {
    console.error(`${packageDirectory} is not the robot package`);
    process.exit(1);
  }
  let failed = false;
  const frozen = frozenFunctionProblems(packageDirectory);
  if (frozen.length) {
    failed = true;
    console.log('FAIL  Frozen upgrade functions:');
    for (const problem of frozen) console.log(`  - ${problem}`);
  } else {
    console.log(`pass  Frozen upgrade functions: ${Object.keys(FROZEN_FUNCTIONS).join(', ')} are unchanged.`);
  }
  const { problems, summary } = versionProblems(packageDirectory);
  if (problems.length) {
    failed = true;
    console.log('FAIL  VERSION above the last published version:');
    for (const problem of problems) console.log(`  - ${problem}`);
  } else {
    console.log(`pass  VERSION above the last published version: ${summary}`);
  }
  process.exit(failed ? 1 : 0);
}
