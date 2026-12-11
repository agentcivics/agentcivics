#!/usr/bin/env node
/**
 * Checks on the robot package (move-robot/) that hold for every version the
 * council may ever publish. CI runs them, and scripts/deploy-robot.mjs runs
 * the structural ones again before it prepares, signs or executes an
 * upgrade. Each failure fails the job on its own.
 *
 * The checks read sources/config.move with comments removed and every
 * `#[test_only]` or `#[test]` item left out, because neither reaches the
 * chain. Only config.move matters for the rules on `Config`'s fields: Move
 * lets a struct's fields be read or written only inside the module that
 * defines the struct.
 *
 * 1. Frozen functions. `authorize_upgrade` and `commit_upgrade` skip the
 *    version guard, so every published version keeps them callable forever,
 *    and `migrate` cannot shut them off. They rely on `assert_admin` and
 *    `now`; `accept_admin`, the only function that writes the admin (which
 *    holds the upgrade key), relies on `assert_current_version` and `now`.
 *    A mistake in any of these in a later version would be permanent. The
 *    check fails if any of them differs from the text pinned below (comments
 *    and spacing aside), or if a frozen function calls a function of the
 *    package that is not frozen itself. Changing one is possible, but only by
 *    changing this file in the same pull request, where a reviewer sees it.
 *
 * 2. Who writes the admin. Only `accept_admin` assigns or mutably borrows
 *    `Config`'s `admin`. A `Config` value is built only in `new_config`,
 *    and `new_config` is called only from `init` (which runs once, at the
 *    publish). Nothing else builds or unpacks a `Config`.
 *
 * 3. Who touches the upgrade key. Anyone may read `Config.upgrade_cap`
 *    (`is_some`, `is_none`, `borrow`, or an immutable reference). Only
 *    `deposit_upgrade_cap` fills it; only `authorize_upgrade` and
 *    `commit_upgrade` borrow it mutably. Any other use (extract, swap,
 *    destroy, a mutable reference, an assignment, a move) fails.
 *
 * 4. The version guard. Every function in config.move that can be called
 *    from outside the module (public, public(package) or entry) and takes a
 *    `&mut Config` calls `assert_current_version` on it as its first
 *    statement, so `migrate` locks it out of older versions. The exceptions
 *    are `authorize_upgrade`, `commit_upgrade` and `migrate`, which must work
 *    across versions, and `deposit_upgrade_cap`, which runs before the
 *    version guard can pass (the guard also requires the deposited key) and
 *    refuses to run twice. Functions that take no `&mut Config` cannot change
 *    it, and are not checked.
 *
 * 5. VERSION. config.move declares exactly one `const VERSION: u64` outside
 *    comments and test-only code. An upgrade must raise it above the last
 *    published version, or `migrate` could never lock out the version it
 *    replaces. The last published version is read from
 *    move-robot/deployments.<network>.json, which a council member commits
 *    after a publish or an upgrade (see docs/runbooks/robot-package-council.md).
 *    If the sources differ from the published commit and VERSION is not
 *    above the last published one, the check fails. With nothing published
 *    yet, it passes and says so.
 *
 * Usage: node scripts/check-robot-upgrade-rules.mjs [--package-dir <dir>]
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_PACKAGE_DIRECTORY = join(REPOSITORY_ROOT, 'move-robot');

/**
 * SHA-256 of each function's text, with comments removed and runs of white
 * space collapsed to one space. Pinned from the source merged in #113 (`now` and
 * `assert_current_version` pinned in #114).
 */
export const FROZEN_FUNCTIONS = {
  authorize_upgrade: '693a527b911bd99ebe48ba1809e499d4fa5ec8ec92d30e7d40db3e73a95f64c6',
  commit_upgrade: '7cd0240ee43bf494b099f02be3ea9d0769d575c6ea360b3928d37f8f6d3d2ff1',
  assert_admin: 'ed73f725e7d76a38b719e2566be4f32d504e63726cf832b245f9afe3a9c209ad',
  accept_admin: '3bf197e45a5a5bad455fbe10ab496328aef6b21101965829e5dbd21bbc39574d',
  now: 'fa3bb209b59f0ab35bd9b1c80d244d7bfc728993c0d252f3abdddd82fa0c9c40',
  assert_current_version: '2fe6b020ac0898a4420d1b183fa28cce8956119becab690d55fb334d41c89615',
};

/** Functions that may take `&mut Config` without the version guard, and why (rule 4). */
const VERSION_GUARD_EXCEPTIONS = {
  authorize_upgrade: 'upgrades must work from any published version',
  commit_upgrade: 'upgrades must work from any published version',
  migrate: 'moves Config to the new version',
  deposit_upgrade_cap: 'runs once, before the version guard can pass',
};

// ── reading Move source ──────────────────────────────────────────────────

/**
 * Removes `//` and `/* *\/` comments, keeping string literals and line
 * breaks. Move block comments do not nest: the first `*\/` ends one.
 */
export function withoutComments(source) {
  let output = '';
  let index = 0;
  while (index < source.length) {
    const twoCharacters = source.slice(index, index + 2);
    if (twoCharacters === '//') {
      while (index < source.length && source[index] !== '\n') index += 1;
      output += ' ';
    } else if (twoCharacters === '/*') {
      const end = source.indexOf('*/', index + 2);
      const comment = end === -1 ? source.slice(index) : source.slice(index, end + 2);
      output += ` ${comment.replace(/[^\n]/g, '')} `;
      index = end === -1 ? source.length : end + 2;
    } else if (source[index] === '"') {
      let end = index + 1;
      while (end < source.length && source[end] !== '"') end += source[end] === '\\' ? 2 : 1;
      output += source.slice(index, end + 1);
      index = end + 1;
    } else {
      output += source[index];
      index += 1;
    }
  }
  return output;
}

/** Collapses runs of white space to one space. */
const collapsed = (text) => text.replace(/\s+/g, ' ').trim();

/**
 * The top-level items of a module (after `module a::b;`): each with its
 * attributes, its text without them, and, for a function, its name,
 * visibility and body. Test-only items are marked.
 */
export function moduleItems(sourceWithoutComments) {
  const items = [];
  let depth = 0;
  let current = '';
  const finishItem = () => {
    const text = current.trim();
    current = '';
    if (!text) return;
    const attributes = [];
    let rest = text;
    for (let match = rest.match(/^#\[([^\]]*)\]\s*/); match; match = rest.match(/^#\[([^\]]*)\]\s*/)) {
      attributes.push(match[1].trim());
      rest = rest.slice(match[0].length);
    }
    const isTestOnly = attributes.some((attribute) => /^(test_only|test)\b/.test(attribute) || /\btest_only\b/.test(attribute));
    const functionMatch = rest.match(/^((?:public(?:\s*\(\s*\w+\s*\))?\s+|entry\s+|native\s+)*)fun\s+(\w+)/);
    const constantMatch = rest.match(/^const\s+(\w+)\s*:\s*(\w+)\s*=\s*([^;]+);$/);
    const item = { attributes, isTestOnly, text: rest, kind: 'other' };
    if (functionMatch) {
      const modifiers = functionMatch[1];
      item.kind = 'function';
      item.name = functionMatch[2];
      item.isPublic = /\bpublic\b(?!\s*\()/.test(modifiers);
      item.isPackage = /\bpublic\s*\(\s*(package|friend)\s*\)/.test(modifiers);
      item.isEntry = /\bentry\b/.test(modifiers);
      const bodyStart = rest.indexOf('{');
      item.signature = bodyStart === -1 ? rest : rest.slice(0, bodyStart);
      item.body = bodyStart === -1 ? '' : rest.slice(bodyStart + 1, rest.lastIndexOf('}'));
    } else if (constantMatch) {
      item.kind = 'constant';
      item.name = constantMatch[1];
      item.type = constantMatch[2];
      item.value = constantMatch[3].trim();
    } else if (/^module\s/.test(rest)) {
      item.kind = 'module';
    }
    items.push(item);
  };
  for (let index = 0; index < sourceWithoutComments.length; index += 1) {
    const character = sourceWithoutComments[index];
    if (character === '"') {
      let end = index + 1;
      while (end < sourceWithoutComments.length && sourceWithoutComments[end] !== '"') end += sourceWithoutComments[end] === '\\' ? 2 : 1;
      current += sourceWithoutComments.slice(index, end + 1);
      index = end;
      continue;
    }
    current += character;
    if (character === '{') depth += 1;
    if (character === '}') {
      depth -= 1;
      if (depth === 0) finishItem();
    }
    if (character === ';' && depth === 0) finishItem();
  }
  finishItem();
  return items;
}

/** The items of one source file that reach the chain (test-only items left out). */
function publishedItems(path) {
  return moduleItems(withoutComments(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'))).filter((item) => !item.isTestOnly);
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

function sourceFiles(packageDirectory) {
  const sourcesDirectory = join(packageDirectory, 'sources');
  return readdirSync(sourcesDirectory).filter((fileName) => fileName.endsWith('.move')).sort()
    .map((fileName) => ({ fileName, items: publishedItems(join(sourcesDirectory, fileName)) }));
}

/** Names of functions a body calls directly: `name(`, `module::name(`, or a method on `config`. */
function calledNames(item) {
  const names = new Set();
  for (const match of item.body.matchAll(/(?<![\w.])(?:\w+::)*(\w+)\s*(?:<[^<>()]*>)?\s*\(/g)) names.add(match[1]);
  for (const match of item.body.matchAll(/\bconfig\s*\.\s*(\w+)\s*(?:<[^<>()]*>)?\s*\(/g)) names.add(match[1]);
  return names;
}

// ── the checks ───────────────────────────────────────────────────────────

/** VERSION as config.move declares it (rule 5's first half). Throws with the reason when it cannot be read. */
export function declaredVersion(packageDirectory = DEFAULT_PACKAGE_DIRECTORY) {
  const declarations = publishedItems(join(packageDirectory, 'sources', 'config.move')).filter((item) => item.kind === 'constant' && item.name === 'VERSION');
  if (declarations.length !== 1) throw new Error(`config.move must declare exactly one VERSION outside comments and test-only code; found ${declarations.length}`);
  const [declaration] = declarations;
  if (declaration.type !== 'u64' || !/^\d+$/.test(declaration.value)) throw new Error(`config.move declares VERSION as \`${declaration.type} = ${declaration.value}\`, not a plain u64 number`);
  return Number(declaration.value);
}

/** Rule 1: the frozen functions, and the functions they call. */
function frozenFunctionProblems(files) {
  const problems = [];
  const definedFunctions = new Map();
  for (const { fileName, items } of files) {
    for (const item of items.filter((candidate) => candidate.kind === 'function')) {
      definedFunctions.set(item.name, [...(definedFunctions.get(item.name) ?? []), { fileName, item }]);
    }
  }
  for (const [functionName, pinnedHash] of Object.entries(FROZEN_FUNCTIONS)) {
    const found = definedFunctions.get(functionName) ?? [];
    if (found.length !== 1) {
      problems.push(`${functionName}: found ${found.length} definitions (expected exactly one, in config.move)`);
      continue;
    }
    const [{ fileName, item }] = found;
    if (fileName !== 'config.move') problems.push(`${functionName} moved from config.move to ${fileName}`);
    const normalized = collapsed(item.text);
    if (sha256(normalized) !== pinnedHash) problems.push(`${functionName} changed. It stays callable in every published version, or a frozen function relies on it, so a change is permanent. Now:\n    ${normalized}`);
    for (const calledName of calledNames(item)) {
      if (calledName !== functionName && definedFunctions.has(calledName) && !(calledName in FROZEN_FUNCTIONS)) {
        problems.push(`${functionName} calls ${calledName}, which is not frozen: a later version could change what ${functionName} does through it`);
      }
    }
  }
  return problems;
}

/** Rule 2: only accept_admin writes the admin; Config is built only by new_config from init. */
function adminProblems(configItems) {
  const problems = [];
  for (const item of configItems) {
    const text = item.kind === 'function' ? item.body : '';
    if (item.kind === 'function' && item.name !== 'accept_admin') {
      if (/\.\s*admin\b\s*=(?!=)/.test(text)) problems.push(`${item.name} assigns Config's admin; only accept_admin may`);
      if (/&\s*mut\s+[\w.\s]*\.\s*admin\b/.test(text)) problems.push(`${item.name} takes a mutable reference to Config's admin; only accept_admin may write it`);
    }
    if (item.kind === 'function' && item.name !== 'new_config' && /\bConfig\s*\{/.test(text)) problems.push(`${item.name} builds or unpacks a Config; only new_config may build one`);
    if (item.kind === 'function' && item.name !== 'init' && /\bnew_config\s*\(/.test(text)) problems.push(`${item.name} calls new_config; only init may`);
  }
  return problems;
}

/** Rule 3: who may touch Config's upgrade key, and how. */
function upgradeKeyProblems(configItems) {
  const allowedMethods = {
    is_some: null, is_none: null, borrow: null,
    borrow_mut: ['authorize_upgrade', 'commit_upgrade'],
    fill: ['deposit_upgrade_cap'],
  };
  const problems = [];
  for (const item of configItems.filter((candidate) => candidate.kind === 'function')) {
    for (const match of item.body.matchAll(/\.\s*upgrade_cap\b/g)) {
      const after = item.body.slice(match.index + match[0].length);
      const methodMatch = after.match(/^\s*\.\s*(\w+)\s*(?:<[^<>()]*>)?\s*\(/);
      if (methodMatch) {
        const method = methodMatch[1];
        if (!(method in allowedMethods)) problems.push(`${item.name} calls ${method} on Config's upgrade key; nothing may take it out, swap or destroy it`);
        else if (allowedMethods[method] && !allowedMethods[method].includes(item.name)) problems.push(`${item.name} calls ${method} on Config's upgrade key; only ${allowedMethods[method].join(' and ')} may`);
        continue;
      }
      // Not a method call: allowed only as an immutable reference, `&x.upgrade_cap`.
      const textBeforePath = item.body.slice(0, match.index).replace(/[\w.]+$/, '');
      if (/&\s*$/.test(textBeforePath) && !/\bmut\s*$/.test(textBeforePath)) continue;
      problems.push(`${item.name} uses Config's upgrade key other than through is_some, is_none, borrow or an immutable reference`);
    }
  }
  return problems;
}

/** Rule 4: externally callable functions that take &mut Config check the version first. */
function versionGuardProblems(configItems) {
  const problems = [];
  for (const item of configItems.filter((candidate) => candidate.kind === 'function')) {
    if (!(item.isPublic || item.isPackage || item.isEntry)) continue;
    const mutableConfig = item.signature.match(/(\w+)\s*:\s*&\s*mut\s+Config\b/);
    if (!mutableConfig || item.name in VERSION_GUARD_EXCEPTIONS) continue;
    const firstStatement = item.body.trim();
    const guard = new RegExp(`^assert_current_version\\s*\\(\\s*${mutableConfig[1]}\\s*\\)\\s*;`);
    if (!guard.test(firstStatement)) problems.push(`${item.name} takes &mut Config but does not call assert_current_version(${mutableConfig[1]}) first, so migrate would not lock it out of older versions`);
  }
  return problems;
}

/**
 * Every structural problem with the package in `packageDirectory` (rules 1
 * to 4 and the VERSION declaration); empty when it follows all of them.
 */
export function structuralProblems(packageDirectory = DEFAULT_PACKAGE_DIRECTORY) {
  const files = sourceFiles(packageDirectory);
  const configFile = files.find((file) => file.fileName === 'config.move');
  if (!configFile) return ['sources/config.move is missing'];
  const problems = [...frozenFunctionProblems(files), ...adminProblems(configFile.items), ...upgradeKeyProblems(configFile.items), ...versionGuardProblems(configFile.items)];
  try {
    declaredVersion(packageDirectory);
  } catch (error) {
    problems.push(error.message);
  }
  return problems;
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

/** Problems with VERSION against the last published version, and a line saying what was compared. */
export function versionProblems(packageDirectory = DEFAULT_PACKAGE_DIRECTORY) {
  let version;
  try {
    version = declaredVersion(packageDirectory);
  } catch (error) {
    return { problems: [error.message], summary: '' };
  }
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

// Compared through realpath: a script path under a symbolic link (macOS's
// /var is one) must still count as run directly.
const isMain = Boolean(process.argv[1]) && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  const packageDirectoryIndex = process.argv.indexOf('--package-dir');
  const packageDirectory = packageDirectoryIndex > 0 ? resolve(process.argv[packageDirectoryIndex + 1]) : DEFAULT_PACKAGE_DIRECTORY;
  if (!existsSync(join(packageDirectory, 'sources', 'config.move'))) {
    console.error(`${packageDirectory} is not the robot package`);
    process.exit(1);
  }
  let failed = false;
  const structural = structuralProblems(packageDirectory);
  if (structural.length) {
    failed = true;
    console.log('FAIL  Upgrade rules (frozen functions, admin, upgrade key, version guard):');
    for (const problem of structural) console.log(`  - ${problem}`);
  } else {
    console.log(`pass  Upgrade rules: ${Object.keys(FROZEN_FUNCTIONS).join(', ')} are unchanged; only accept_admin writes the admin; only deposit_upgrade_cap, authorize_upgrade and commit_upgrade touch the upgrade key; every other function that changes Config checks the version first.`);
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
