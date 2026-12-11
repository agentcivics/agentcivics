#!/usr/bin/env node
/**
 * Checks on the robot package (move-robot/) that hold for every version the
 * council may ever publish. CI runs them, and scripts/deploy-robot.mjs runs
 * the structural ones again before it prepares, signs or executes an
 * upgrade. Each failure fails the job on its own.
 *
 * What this check is. It reads source text, so it cannot be complete: Move
 * offers more ways to reach a field than any list of patterns. The real
 * control is the council's own reading of the diff of config.move before
 * anyone signs an upgrade (docs/runbooks/robot-package-council.md). This
 * check is a net under that reading: it catches the known ways for a new
 * version to hand the admin role or the upgrade key to someone else, and it
 * refuses what it cannot read (a macro, an unknown kind of item, an alias of
 * Config).
 *
 * The checks read the package's sources with comments removed and every
 * `#[test_only]` or `#[test]` item left out, because neither reaches the
 * chain. The rules on `Config`'s fields look only at config.move: Move lets
 * a struct's fields be read or written only inside the module that defines
 * the struct.
 *
 * 0. What can be read. config.move may hold only the module line, `use`
 *    lines that do not name `Config` (no alias of it, no `use fun`), structs,
 *    constants and functions. No source file of the package may define a
 *    `macro fun`: a macro's body is pasted where it is called, so a rule
 *    about function bodies would not see it.
 *    No attribute in the package may hold a string literal: a string can carry
 *    text that looks like another attribute (`#[ext(note = b"] #[test_only")]`).
 *    Attributes are read as the compiler reads them, strings skipped.
 *
 * 0b. The compiler agrees. The package is built (a plain `sui move build`,
 *    no network), and the functions the compiler publishes in `config`
 *    (name, visibility, entry) must be exactly those this check read as
 *    published, and the source bytes the build's debug information gives for
 *    each must be exactly the bytes of the item this check read under that
 *    name. So a trick that makes the check see other functions than the
 *    compiler publishes, or read a function from other bytes than the compiler
 *    compiles, fails, whatever the trick. It fails as well when the debug
 *    information is missing or does not cover every compiled function. What
 *    this does not catch: the rules misjudging what the right bytes of a
 *    function do. That is the council's reading of the diff.
 *
 * 1. Frozen functions. `authorize_upgrade`, `commit_upgrade` and
 *    `deposit_upgrade_cap` skip the version guard, so every published version
 *    keeps them callable for good, and `migrate` cannot shut them off.
 *    `accept_admin`, `propose_admin` and `cancel_admin_handover` are the only
 *    functions that write the admin or the pending admin. They rely on
 *    `assert_admin`, `assert_current_version`, `this_package_address` and
 *    `now`. A mistake in any of these in a later version would be permanent.
 *    The check fails if any of them differs from the text pinned below
 *    (comments and spacing aside), or if a frozen function calls a function
 *    of the package that is not frozen itself. `migrate`, also callable in
 *    every published version, must open with the admin check and the version
 *    comparison, as pinned below. Changing a pin is possible, but only by
 *    changing this file in the same pull request, where a reviewer sees it.
 *
 * 2. Who writes Config's fields that decide control. A write is an
 *    assignment, a mutable reference, or a method call other than a read.
 *    - `admin`: only `accept_admin`;
 *    - `pending_admin`: only `propose_admin`, `cancel_admin_handover` and
 *      `accept_admin`;
 *    - `version`: only `migrate`;
 *    - `upgrade_cap`: only `deposit_upgrade_cap` fills it, only
 *      `authorize_upgrade` and `commit_upgrade` borrow it mutably, and
 *      nothing else but `is_some`, `is_none`, `borrow` or an immutable
 *      reference touches it.
 *    A `Config` value is built only in `new_config`, called only from `init`
 *    (which runs once, at the publish). Nothing else builds or unpacks one.
 *
 * 3. The version guard and the admin check. Every function in config.move
 *    that can be called from outside the module (public, public(package) or
 *    entry) and names `Config` in its parameters other than behind an
 *    immutable reference (`&Config`, in any spelling) opens with
 *    `assert_current_version(<config>);` then `assert_admin(<config>, <ctx>);`,
 *    where <ctx> is its `TxContext` parameter. So migrate locks it out of
 *    older versions, and only the council can call it. The exceptions are
 *    the frozen functions above and `migrate`. A function whose only access
 *    to Config is an immutable reference is a read-only accessor: Move gives
 *    no way to write through `&Config`, so it is not checked.
 *
 * 4. VERSION. config.move declares exactly one `const VERSION: u64` outside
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
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
  deposit_upgrade_cap: '773180f6b88f21793055b00f43e76354a46876fc65b5d77a3eeea3697d464420',
  this_package_address: 'e9d63228f03a07d42e8cd9c7827c571ac71a82f87ed4507340ae372615065f83',
  propose_admin: '1456f57ee5e7e635c76fa90bf9e3a3dbc44b7f7642e0ce2df0619ff555441108',
  cancel_admin_handover: '3596d64611582dac60515c3be15d630dbb082f3b75cd0485ac755630cadb47a5',
};

/**
 * `migrate` may change from version to version, but must open exactly like
 * this (comments and spacing aside): only the admin, and only while Config
 * is behind this version.
 */
const MIGRATE_OPENING = 'entry fun migrate(config: &mut Config, ctx: &TxContext) { assert_admin(config, ctx); assert!(config.version < VERSION, EAlreadyMigrated);';

/** Fields of Config that decide who controls the package, and the only functions that may write each. */
const CONTROL_FIELDS = {
  admin: { writers: ['accept_admin'], readMethods: [] },
  pending_admin: { writers: ['propose_admin', 'cancel_admin_handover', 'accept_admin'], readMethods: ['is_some', 'is_none', 'borrow', 'contains', 'get_with_default'] },
  version: { writers: ['migrate'], readMethods: [] },
};

/** Item kinds config.move may hold (rule 0). */
const READABLE_ITEM_KINDS = new Set(['module', 'use', 'struct', 'constant', 'function']);

// ── reading Move source ──────────────────────────────────────────────────

/**
 * Removes `//` and `/* *\/` comments, keeping string literals and line
 * breaks. Move block comments do not nest: the first `*\/` ends one.
 */
export function withoutComments(source) {
  return withoutCommentsMapped(source).text;
}

/**
 * The source without comments, and for each character of the result the
 * position in `source` it comes from (a comment's stand-in spaces point at
 * the comment's start).
 */
function withoutCommentsMapped(source) {
  let output = '';
  const positions = [];
  const emit = (text, position) => {
    for (let offset = 0; offset < text.length; offset += 1) positions.push(position + offset);
    output += text;
  };
  const emitAt = (text, position) => {
    for (let offset = 0; offset < text.length; offset += 1) positions.push(position);
    output += text;
  };
  let index = 0;
  while (index < source.length) {
    const twoCharacters = source.slice(index, index + 2);
    if (twoCharacters === '//') {
      const start = index;
      while (index < source.length && source[index] !== '\n') index += 1;
      emitAt(' ', start);
    } else if (twoCharacters === '/*') {
      const end = source.indexOf('*/', index + 2);
      const comment = end === -1 ? source.slice(index) : source.slice(index, end + 2);
      emitAt(` ${comment.replace(/[^\n]/g, '')} `, index);
      index = end === -1 ? source.length : end + 2;
    } else if (source[index] === '"') {
      let end = index + 1;
      while (end < source.length && source[end] !== '"') end += source[end] === '\\' ? 2 : 1;
      emit(source.slice(index, end + 1), index);
      index = end + 1;
    } else {
      emit(source[index], index);
      index += 1;
    }
  }
  return { text: output, positions };
}

/** Collapses runs of white space to one space. */
const collapsed = (text) => text.replace(/\s+/g, ' ').trim();

/**
 * The top-level items of a module (after `module a::b;`): each with its
 * attributes, its text without them, and, for a function, its name,
 * visibility and body. Test-only items are marked.
 */
/**
 * The attributes at the start of an item's text, each without its `#[` and
 * `]`, and the rest of the text. A `]` inside a string literal does not end
 * an attribute: `#[ext(note = b"] #[test_only")]` is one attribute, as the
 * compiler reads it, not two.
 */
function leadingAttributes(text) {
  const attributes = [];
  let rest = text;
  let hasStringLiteral = false;
  while (rest.startsWith('#[')) {
    let depth = 0;
    let index = 1;
    for (; index < rest.length; index += 1) {
      const character = rest[index];
      if (character === '"') {
        hasStringLiteral = true;
        index += 1;
        while (index < rest.length && rest[index] !== '"') index += rest[index] === '\\' ? 2 : 1;
        continue;
      }
      if (character === '[') depth += 1;
      if (character === ']') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    attributes.push(rest.slice(2, index).trim());
    rest = rest.slice(index + 1).trimStart();
  }
  return { attributes, rest, hasStringLiteral };
}

/** The names an attribute's top level lists: `test, expected_failure(abort_code = 1)` gives test and expected_failure. */
function attributeNames(attribute) {
  const names = [];
  let depth = 0;
  let entry = '';
  let inString = false;
  let escaped = false;
  for (const character of `${attribute},`) {
    // Characters inside a string literal (`b"..."`) are text, not syntax.
    if (inString) {
      entry += character;
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
      entry += character;
      continue;
    }
    if (character === '(') depth += 1;
    if (character === ')') depth -= 1;
    if (character === ',' && depth === 0) {
      names.push(entry.trim().match(/^\w*/)[0]);
      entry = '';
    } else entry += character;
  }
  return names;
}

export function moduleItems(sourceWithoutComments) {
  const items = [];
  let depth = 0;
  let current = '';
  let currentStart = 0;
  let nextIndex = 0;
  const finishItem = () => {
    const text = current.trim();
    const textStart = currentStart + (current.length - current.trimStart().length);
    current = '';
    currentStart = nextIndex;
    if (!text) return;
    const { attributes, rest, hasStringLiteral } = leadingAttributes(text);
    // Test-only when one attribute is itself named test_only, test or
    // random_test (`#[test, expected_failure(...)]` included). A name merely
    // mentioned inside another attribute, as in `#[ext(test_only)]`, does not
    // count: that item is published.
    const isTestOnly = attributes.some((attribute) => attributeNames(attribute).some((name) => ['test_only', 'test', 'random_test'].includes(name)));
    const functionMatch = rest.match(/^((?:public(?:\s*\(\s*\w+\s*\))?\s+|entry\s+|native\s+|macro\s+)*)fun\s+(\w+)/);
    const constantMatch = rest.match(/^const\s+(\w+)\s*:\s*(\w+)\s*=\s*([^;]+);$/);
    // Where the item's code (after its attributes) starts and ends in the input, end excluded.
    const codeStart = textStart + text.length - rest.length;
    const item = { attributes, attributeHasStringLiteral: hasStringLiteral, isTestOnly, text: rest, kind: 'other', codeStart, codeEnd: textStart + text.length };
    if (functionMatch) {
      const modifiers = functionMatch[1];
      item.kind = 'function';
      item.name = functionMatch[2];
      item.isPublic = /\bpublic\b(?!\s*\()/.test(modifiers);
      item.isPackage = /\bpublic\s*\(\s*(package|friend)\s*\)/.test(modifiers);
      item.isEntry = /\bentry\b/.test(modifiers);
      item.isMacro = /\bmacro\b/.test(modifiers);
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
    } else if (/^use\s/.test(rest)) {
      item.kind = 'use';
    } else if (/^(?:public\s+)?struct\s/.test(rest)) {
      item.kind = 'struct';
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
      nextIndex = index + 1;
      continue;
    }
    current += character;
    nextIndex = index + 1;
    if (character === '{') depth += 1;
    if (character === '}') {
      depth -= 1;
      // A `use a::b::{X, Y};` line ends at its semicolon, not at its closing brace.
      if (depth === 0 && !/^\s*(?:#\[[^\]]*\]\s*)*use\s/.test(current)) finishItem();
    }
    if (character === ';' && depth === 0) finishItem();
  }
  finishItem();
  return items;
}

/** Every item of one source file, test-only ones included. */
function allItems(path) {
  return moduleItems(withoutComments(readFileSync(path, 'utf8').replace(/\r\n/g, '\n')));
}

/** The items of one source file that reach the chain (test-only items left out). */
function publishedItems(path) {
  return allItems(path).filter((item) => !item.isTestOnly);
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

function sourceFiles(packageDirectory) {
  const sourcesDirectory = join(packageDirectory, 'sources');
  return readdirSync(sourcesDirectory).filter((fileName) => fileName.endsWith('.move')).sort()
    .map((fileName) => {
      const everyItem = allItems(join(sourcesDirectory, fileName));
      return { fileName, items: everyItem.filter((item) => !item.isTestOnly), itemsWithStringAttributes: everyItem.filter((item) => item.attributeHasStringLiteral) };
    });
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

/** Rule 0: everything in config.move is something the rules can read; no macro anywhere in the package. */
function readabilityProblems(files, configItems) {
  const problems = [];
  for (const { fileName, items, itemsWithStringAttributes } of files) {
    for (const item of items.filter((candidate) => candidate.isMacro)) problems.push(`${fileName} defines macro fun ${item.name}; macros are refused, because the rules cannot see what a macro does where it is used`);
    // Nothing in the package needs one, and a string can carry text that
    // looks like another attribute (`#[ext(note = b"] #[test_only")]`).
    for (const item of itemsWithStringAttributes) problems.push(`${fileName}: an attribute holds a string literal, before ${collapsed(item.text).slice(0, 60)}; refused, because a string in an attribute can make code look like test code`);
  }
  for (const item of configItems) {
    if (!READABLE_ITEM_KINDS.has(item.kind)) problems.push(`config.move holds an item the rules cannot read: ${collapsed(item.text).slice(0, 80)}`);
    if (item.kind === 'use' && (/\bConfig\b/.test(item.text) || /^use\s+fun\b/.test(item.text))) problems.push(`config.move has \`${collapsed(item.text)}\`; an alias of Config or a \`use fun\` would let code reach Config under another name`);
  }
  return problems;
}

/** Rule 1: the frozen functions, the functions they call, and migrate's opening. */
function frozenFunctionProblems(files, configItems) {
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
    if (sha256(normalized) !== pinnedHash) problems.push(`${functionName} changed. It stays callable in every published version, or writes who controls the package, or a frozen function relies on it, so a change is permanent. Now:\n    ${normalized}`);
    for (const calledName of calledNames(item)) {
      if (calledName !== functionName && definedFunctions.has(calledName) && !(calledName in FROZEN_FUNCTIONS)) {
        problems.push(`${functionName} calls ${calledName}, which is not frozen: a later version could change what ${functionName} does through it`);
      }
    }
  }
  const migrateItems = configItems.filter((item) => item.kind === 'function' && item.name === 'migrate');
  if (migrateItems.length !== 1) problems.push(`migrate: found ${migrateItems.length} definitions in config.move (expected exactly one)`);
  else if (!collapsed(migrateItems[0].text).startsWith(MIGRATE_OPENING)) {
    problems.push(`migrate stays callable in every published version, so it must open with: ${MIGRATE_OPENING} … Now: ${collapsed(migrateItems[0].text).slice(0, 160)}`);
  }
  return problems;
}

/** One trailing piece of a field path: a space, a dot, a parenthesis, a `*`, or a name other than `mut`. */
const EXPRESSION_TAIL = /(?:\s+|\.|\(|\)|\*|\b(?!mut\b)\w+)$/;

/**
 * Every place a body touches `.<field>` as a field (not as a method named
 * like it), with how: 'assign', 'mutable reference', 'method <name>', or
 * 'read'.
 */
function fieldUses(body, field) {
  const uses = [];
  for (const match of body.matchAll(new RegExp(`\\.\\s*${field}\\b`, 'g'))) {
    const after = body.slice(match.index + match[0].length);
    if (/^\s*(?:<[^<>()]*>)?\s*\(/.test(after)) continue; // a method named like the field, on something else
    const methodMatch = after.match(/^\s*\.\s*(\w+)\s*(?:<[^<>()]*>)?\s*\(/);
    // Walk back over the expression the field hangs off (names, dots, parentheses,
    // dereferences, spaces), but stop at the keyword `mut`, so `&mut (config).x`
    // and `*(&mut config.x)` both end in `&mut`.
    let textBeforePath = body.slice(0, match.index);
    for (let shorter = textBeforePath.replace(EXPRESSION_TAIL, ''); shorter !== textBeforePath; shorter = textBeforePath.replace(EXPRESSION_TAIL, '')) textBeforePath = shorter;
    if (/&\s*mut\s*$/.test(textBeforePath)) uses.push('mutable reference');
    else if (/^\s*=(?!=)/.test(after)) uses.push('assign');
    else if (methodMatch) uses.push(`method ${methodMatch[1]}`);
    else if (/&\s*$/.test(textBeforePath)) uses.push('immutable reference');
    else uses.push('read');
  }
  return uses;
}

/** Rule 2: who writes admin, pending_admin, version and the upgrade key; Config built only by new_config from init. */
function controlFieldProblems(configItems) {
  const problems = [];
  for (const item of configItems.filter((candidate) => candidate.kind === 'function')) {
    for (const [field, { writers, readMethods }] of Object.entries(CONTROL_FIELDS)) {
      if (writers.includes(item.name)) continue;
      for (const use of fieldUses(item.body, field)) {
        const isRead = use === 'read' || use === 'immutable reference' || (use.startsWith('method ') && readMethods.includes(use.slice(7)));
        if (!isRead) problems.push(`${item.name} writes Config's ${field} (${use}); only ${writers.join(', ')} may`);
      }
    }
    const capRules = { is_some: null, is_none: null, borrow: null, borrow_mut: ['authorize_upgrade', 'commit_upgrade'], fill: ['deposit_upgrade_cap'] };
    for (const use of fieldUses(item.body, 'upgrade_cap')) {
      if (use === 'immutable reference') continue;
      const method = use.startsWith('method ') ? use.slice(7) : null;
      if (method && method in capRules) {
        if (capRules[method] && !capRules[method].includes(item.name)) problems.push(`${item.name} calls ${method} on Config's upgrade key; only ${capRules[method].join(' and ')} may`);
        continue;
      }
      problems.push(method
        ? `${item.name} calls ${method} on Config's upgrade key; nothing may take it out, swap or destroy it`
        : `${item.name} uses Config's upgrade key other than through is_some, is_none, borrow or an immutable reference (${use})`);
    }
    if (item.name !== 'new_config' && /\bConfig\s*\{/.test(item.body)) problems.push(`${item.name} builds or unpacks a Config; only new_config may build one`);
    if (item.name !== 'init' && /\bnew_config\s*\(/.test(item.body)) problems.push(`${item.name} calls new_config; only init may`);
  }
  return problems;
}

/** Functions that keep their own pinned text or opening, instead of rule 3. */
const GUARD_RULE_EXCEPTIONS = new Set([...Object.keys(FROZEN_FUNCTIONS), 'migrate']);

/** Rule 3: callable functions that can reach Config other than read-only open with the version guard and the admin check. */
function guardProblems(configItems) {
  const problems = [];
  for (const item of configItems.filter((candidate) => candidate.kind === 'function')) {
    if (!(item.isPublic || item.isPackage || item.isEntry) || GUARD_RULE_EXCEPTIONS.has(item.name)) continue;
    const parameters = item.signature.slice(item.signature.indexOf('('));
    // Every mention of Config in any spelling (Config, Self::Config, a::b::Config).
    const mentions = [...parameters.matchAll(/(?:\w+\s*::\s*)*\bConfig\b/g)];
    if (mentions.length === 0) continue;
    const onlyImmutable = mentions.every((mention) => /&\s*$/.test(parameters.slice(0, mention.index)) && !/&\s*mut\s*$/.test(parameters.slice(0, mention.index)));
    if (onlyImmutable) continue; // a read-only accessor: nothing can be written through &Config
    const configParameter = parameters.match(/(\w+)\s*:\s*(?:&\s*mut\s+)?(?:\w+\s*::\s*)*Config\b/);
    const contextParameter = parameters.match(/(\w+)\s*:\s*&\s*(?:mut\s+)?(?:\w+\s*::\s*)*TxContext\b/);
    const withoutSpaces = (text) => text.replace(/\s+/g, '');
    const expected = configParameter && contextParameter
      ? `assert_current_version(${configParameter[1]});assert_admin(${configParameter[1]},${contextParameter[1]});`
      : null;
    if (!expected || !withoutSpaces(item.body).startsWith(expected)) {
      problems.push(`${item.name} can change Config but does not open with \`assert_current_version(<config>); assert_admin(<config>, <ctx>);\`${contextParameter ? '' : ' (it takes no TxContext, so it cannot check the admin)'}: migrate would not lock it out of older versions, or someone other than the council could call it. If a new feature really needs such a function, change this rule in scripts/check-robot-upgrade-rules.mjs in the same pull request, where reviewers see it`);
    }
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
  const problems = [...readabilityProblems(files, configFile.items), ...frozenFunctionProblems(files, configFile.items), ...controlFieldProblems(configFile.items), ...guardProblems(configFile.items)];
  try {
    declaredVersion(packageDirectory);
  } catch (error) {
    problems.push(error.message);
  }
  return problems;
}

// ── the compiler's view ──────────────────────────────────────────────────

/**
 * Builds the package in a scratch copy (a plain build, which needs no
 * network) and returns what the compiler made of config.move: the compiled
 * module (base64), its debug information (where each function's code comes
 * from in the source), and the source bytes those positions refer to.
 */
function buildConfigModule(packageDirectory) {
  const scratchDirectory = mkdtempSync(join(tmpdir(), 'agentcivics-robot-rules-'));
  try {
    const copiedPackage = join(scratchDirectory, 'package');
    cpSync(packageDirectory, copiedPackage, { recursive: true, filter: (sourcePath) => sourcePath !== join(packageDirectory, 'build') });
    const configDirectory = join(scratchDirectory, 'sui-config');
    mkdirSync(configDirectory);
    writeFileSync(join(configDirectory, 'sui.keystore'), '[]');
    writeFileSync(join(configDirectory, 'client.yaml'), [
      '---', 'keystore:', `  File: ${join(configDirectory, 'sui.keystore')}`, 'envs:', '  - alias: build',
      '    rpc: "http://127.0.0.1:9"', '    ws: ~', '    basic_auth: ~', 'active_env: build', 'active_address: ~', '',
    ].join('\n'));
    try {
      execFileSync('sui', ['move', 'build', '--build-env', 'testnet', '--path', copiedPackage], {
        encoding: 'utf8', env: { ...process.env, SUI_CONFIG_DIR: configDirectory }, stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      throw new Error(`the package does not build: ${`${error.stdout ?? ''}${error.stderr ?? error.message}`.trim().split('\n').filter((line) => !/^(INCLUDING DEPENDENCY|BUILDING) /.test(line)).slice(-6).join(' ')}`);
    }
    const buildDirectory = join(copiedPackage, 'build');
    const [packageName] = readdirSync(buildDirectory).filter((name) => existsSync(join(buildDirectory, name, 'bytecode_modules', 'config.mv')));
    if (!packageName) throw new Error('the build has no config module');
    return {
      moduleBase64: readFileSync(join(buildDirectory, packageName, 'bytecode_modules', 'config.mv')).toString('base64'),
      debugInfo: readDebugInfo(join(buildDirectory, packageName, 'debug_info', 'config.json')),
      sourceBytes: readFileSync(join(copiedPackage, 'sources', 'config.move')),
    };
  } finally {
    rmSync(scratchDirectory, { recursive: true, force: true });
  }
}

/** The build's debug information for config, or a plain error saying why it cannot be read. */
function readDebugInfo(path) {
  if (!existsSync(path)) throw new Error('the build wrote no debug information for config (debug_info/config.json), so the check cannot tell which source code each compiled function comes from; refused');
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`the build's debug information for config is not readable JSON (${error.message}); refused`);
  }
}

/**
 * The functions of a compiled module, read with `sui move disassemble`:
 * name, visibility ('public', 'package' or 'private') and whether it is entry.
 */
function compiledFunctions(moduleBase64) {
  const scratchDirectory = mkdtempSync(join(tmpdir(), 'agentcivics-robot-disassembly-'));
  try {
    const modulePath = join(scratchDirectory, 'config.mv');
    writeFileSync(modulePath, Buffer.from(moduleBase64, 'base64'));
    const disassembly = execFileSync('sui', ['move', 'disassemble', modulePath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
    const functions = [];
    for (const line of disassembly.split('\n')) {
      const header = line.match(/^((?:entry |public(?:\(\w+\))? |native )*)([A-Za-z_]\w*)\(.*\{$/);
      if (!header) continue;
      const modifiers = header[1];
      functions.push({
        name: header[2],
        visibility: /public\(/.test(modifiers) ? 'package' : /public /.test(modifiers) ? 'public' : 'private',
        isEntry: /\bentry\b/.test(modifiers),
      });
    }
    if (functions.length === 0) throw new Error('sui move disassemble printed no function');
    return functions;
  } finally {
    rmSync(scratchDirectory, { recursive: true, force: true });
  }
}

/**
 * Compares what the compiler publishes in config with what this check read
 * as published: the same functions (name, visibility, entry), and for each
 * one the same code (the source span the compiler's debug information gives
 * must be the text this check read under that name). A difference means the
 * source text misled the check (an attribute, a string, a construct it does
 * not model), so its other rules looked at the wrong code. Builds the package.
 */
export function compilerProblems(packageDirectory = DEFAULT_PACKAGE_DIRECTORY) {
  let built;
  let compiled;
  try {
    built = buildConfigModule(packageDirectory);
    compiled = compiledFunctions(built.moduleBase64);
  } catch (error) {
    return [error.message];
  }
  const describe = ({ name, visibility, isEntry }) => `${isEntry ? 'entry ' : ''}${visibility} ${name}`;
  const readItems = (sourceFiles(packageDirectory).find((file) => file.fileName === 'config.move')?.items ?? [])
    .filter((item) => item.kind === 'function' && !item.isMacro);
  const readFunctions = readItems.map((item) => describe({ name: item.name, visibility: item.isPublic ? 'public' : item.isPackage ? 'package' : 'private', isEntry: item.isEntry }));
  const problems = [];
  const remaining = [...readFunctions];
  for (const compiledFunction of compiled.map(describe)) {
    const index = remaining.indexOf(compiledFunction);
    if (index === -1) problems.push(`the compiler publishes \`${compiledFunction}\` in config, which this check did not read as published code: the source text misleads the check; refused`);
    else remaining.splice(index, 1);
  }
  for (const readFunction of remaining) problems.push(`this check read \`${readFunction}\` as published code in config, but the compiler does not publish it so: the source text misleads the check; refused`);
  // The code behind each name: the source bytes the compiler says each
  // function comes from must be exactly the bytes of the item this check
  // read under that name (from its first keyword to its closing brace).
  const functionMap = built.debugInfo.function_map;
  if (!functionMap || typeof functionMap !== 'object') {
    problems.push("the build's debug information for config has no function_map, so the check cannot tell which source code each compiled function comes from; refused");
    return problems;
  }
  const mappedFunctions = Object.values(functionMap);
  if (mappedFunctions.length !== compiled.length) {
    problems.push(`the build's debug information for config lists ${mappedFunctions.length} functions, but the compiled module has ${compiled.length}; refused`);
  }
  const sourceText = built.sourceBytes.toString('utf8');
  const { text: strippedSource, positions } = withoutCommentsMapped(sourceText);
  const byteOffset = (characterIndex) => Buffer.byteLength(sourceText.slice(0, characterIndex), 'utf8');
  const readRanges = new Map();
  for (const item of moduleItems(strippedSource).filter((candidate) => !candidate.isTestOnly && candidate.kind === 'function' && !candidate.isMacro)) {
    const range = { start: byteOffset(positions[item.codeStart]), end: byteOffset(positions[item.codeEnd - 1] + 1) };
    readRanges.set(item.name, [...(readRanges.get(item.name) ?? []), range]);
  }
  for (const compiledFunction of mappedFunctions) {
    const { start, end } = compiledFunction.definition_location ?? {};
    const name = built.sourceBytes.subarray(start, end).toString('utf8');
    const ranges = readRanges.get(name) ?? [];
    const span = compiledFunction.location ?? {};
    if (ranges.length !== 1 || ranges[0].start !== span.start || ranges[0].end !== span.end) {
      problems.push(`the compiler publishes ${name || 'a function'} from bytes ${span.start}–${span.end} of config.move, but this check read ${ranges.length === 1 ? `bytes ${ranges[0].start}–${ranges[0].end}` : `${ranges.length} definitions`} under that name: the source text misleads the check; refused`);
    }
  }
  return problems;
}

/** The last version recorded as published on any public network, with its commit. */
function lastPublished(packageDirectory) {
  const records = readdirSync(packageDirectory).filter((fileName) => /^deployments\.[a-z]+\.json$/.test(fileName));
  let latest = null;
  for (const fileName of records) {
    const record = JSON.parse(readFileSync(join(packageDirectory, fileName), 'utf8'));
    // A public record names its latest version (latestVersion); older
    // records listed every version (publishedVersions).
    for (const entry of record.latestVersion ? [record.latestVersion] : record.publishedVersions ?? []) {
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
    console.log('FAIL  Upgrade rules (readable source, frozen functions, control fields, guards):');
    for (const problem of structural) console.log(`  - ${problem}`);
  } else {
    console.log(`pass  Upgrade rules (a net under the council's own reading of the diff, not a proof): ${Object.keys(FROZEN_FUNCTIONS).join(', ')} are unchanged and migrate opens as pinned; no macro, no string in an attribute, and nothing the check cannot classify; the admin, pending admin, version and upgrade key are written only where allowed; every other callable function that can change Config opens with the version guard and the admin check.`);
  }
  let compiledProblems;
  try {
    compiledProblems = compilerProblems(packageDirectory);
  } catch (error) {
    compiledProblems = [error.message];
  }
  if (compiledProblems.length) {
    failed = true;
    console.log("FAIL  The compiler's functions of config match the ones the check read:");
    for (const problem of compiledProblems) console.log(`  - ${problem}`);
  } else {
    console.log("pass  The compiler's functions of config match the ones the check read (name, visibility, entry and source code).");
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
