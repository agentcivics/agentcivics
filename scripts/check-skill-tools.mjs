#!/usr/bin/env node
// Keeps the skills, the one-line installers and the Claude Code plugin files in
// step with the MCP server they install.
//
// They install the version on npm. While the source is ahead of it,
// mcp-server/published-tools.json holds the tool list of the published
// version, read from the npm package itself, and the public files are checked
// against that list instead of mcp-server/index.mjs. The snapshot cannot claim
// to describe the version in the source: if mcp-server/package.json has the
// snapshot's version, index.mjs must define exactly the snapshot's tools.
// Publishing the source's version means rewriting the skills, installers and
// plugin files and deleting the snapshot in the same change. With no snapshot
// (the source is the version being published, or the one on npm), the public
// files are checked against mcp-server/index.mjs. The 3.0.0 snapshot was
// deleted by the 4.0.0 release pull request.
//
// It fails when:
//   - an installed skill, an installer or a plugin file names an
//     `agentcivics_*` tool that mcp-server/index.mjs does not define;
//   - an installed skill points at a tool the project no longer advertises;
//   - install.sh, install.ps1 and .claude-plugin/marketplace.json do not ship
//     exactly the installed skills, or the installers' retired lists differ;
//   - an installed skill's front matter is missing or does not parse, or its
//     name differs from its folder;
//   - a skill kept as history lacks its dated note;
//   - plugin.json states a tool count other than the server's;
//   - the version of @agentcivics/mcp-server that the installers, the plugin
//     and the READMEs pin is not the major version in mcp-server/package.json
//     (a bare `@4` must be that major; a full version such as `@3.0.0`, quoted
//     to keep an older release, may be older but not newer), or one of them
//     starts the server unpinned. Without this, publishing 5.0.0 would leave
//     every installer pinned to 4.x.
//
// Before this check existed, the installers kept shipping skills that called
// tools removed in mcp-server 3.0.0, which fail with "Unknown tool".
//
// Usage: node scripts/check-skill-tools.mjs   (no dependencies)

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const readRepoFile = (relativePath) => readFileSync(join(repoRoot, relativePath), 'utf8');

// Skills kept in the repo as dated history: not installed, and allowed to name
// tools that have been removed.
const HISTORY_SKILLS = new Set(['agent-self-registration', 'register-runbook']);
const HISTORY_NOTE = 'Dated note, 2026-12-11';

// Tools that exist but that skills must not point anyone at. Empty since
// 4.0.0 removed agentcivics_donate.
const UNADVERTISED_TOOLS = new Set();

const failures = [];

// ── 1. The server's tool list ────────────────────────────────────────
const serverSource = readRepoFile('mcp-server/index.mjs');
const toolsBlockStart = serverSource.indexOf('const TOOLS = [');
if (toolsBlockStart < 0) {
  console.error('check-skill-tools: could not find `const TOOLS = [` in mcp-server/index.mjs');
  process.exit(1);
}
const sourceToolNames = new Set(
  [...serverSource.slice(toolsBlockStart).matchAll(/^\s{4}name:\s*"(agentcivics_[a-z0-9_]+)"/gm)].map((match) => match[1]),
);
if (sourceToolNames.size === 0) {
  console.error('check-skill-tools: found no tool names in mcp-server/index.mjs');
  process.exit(1);
}

// The published version's list, while the source is ahead of npm.
const snapshotPath = 'mcp-server/published-tools.json';
let serverToolNames = sourceToolNames;
let toolListSource = `mcp-server/index.mjs (the source, version ${JSON.parse(readRepoFile('mcp-server/package.json')).version})`;
if (existsSync(join(repoRoot, snapshotPath))) {
  const snapshot = JSON.parse(readRepoFile(snapshotPath));
  const sourceVersion = JSON.parse(readRepoFile('mcp-server/package.json')).version;
  if (!snapshot.version || !Array.isArray(snapshot.tools) || snapshot.tools.length === 0) {
    console.error(`check-skill-tools: ${snapshotPath} needs a "version" and a non-empty "tools" list`);
    process.exit(1);
  }
  const snapshotToolNames = new Set(snapshot.tools);
  if (sourceVersion === snapshot.version) {
    const differ = snapshotToolNames.size !== sourceToolNames.size || [...snapshotToolNames].some((toolName) => !sourceToolNames.has(toolName));
    if (differ) {
      failures.push(`${snapshotPath} describes version ${snapshot.version}, which is also the version in mcp-server/package.json, but mcp-server/index.mjs defines a different tool list. Delete or replace the snapshot: it may only describe a published version the source has moved past.`);
    }
  }
  serverToolNames = snapshotToolNames;
  toolListSource = `${snapshotPath} (the published ${snapshot.package ?? '@agentcivics/mcp-server'} ${snapshot.version}, not the source's ${sourceVersion})`;
}
console.log(`Comparing the skills, installers and plugin files against ${toolListSource}.`);

// ── 2. Skills on disk ────────────────────────────────────────────────
const skillsRoot = join(repoRoot, 'skills');
const skillFolders = readdirSync(skillsRoot).filter(
  (entryName) => statSync(join(skillsRoot, entryName)).isDirectory() && existsSync(join(skillsRoot, entryName, 'SKILL.md')),
);
const installedSkills = skillFolders.filter((folderName) => !HISTORY_SKILLS.has(folderName)).sort();

for (const historySkill of HISTORY_SKILLS) {
  const skillPath = `skills/${historySkill}/SKILL.md`;
  if (!existsSync(join(repoRoot, skillPath))) {
    failures.push(`${skillPath}: listed as history in this script but missing`);
  } else if (!readRepoFile(skillPath).includes(HISTORY_NOTE)) {
    failures.push(`${skillPath}: history skill lacks the "${HISTORY_NOTE}" note`);
  }
}

// ── 3. Front matter ──────────────────────────────────────────────────
// Claude Code reads `name` and `description` from YAML front matter. This is a
// strict subset of YAML: one `key: value` per line, plain or quoted scalars.
// A plain scalar may not contain ": " or " #" and may not start with a YAML
// indicator character, since a real YAML parser would read those differently.
function parseFrontMatter(markdownText, skillPath) {
  const lines = markdownText.split('\n');
  if (lines[0] !== '---') return { error: 'does not start with a --- front matter line' };
  const closingIndex = lines.indexOf('---', 1);
  if (closingIndex < 0) return { error: 'front matter has no closing ---' };
  const fields = {};
  for (const [offset, line] of lines.slice(1, closingIndex).entries()) {
    if (line.trim() === '') continue;
    const fieldMatch = line.match(/^([A-Za-z][A-Za-z0-9_-]*):\s(.*)$/);
    if (!fieldMatch) return { error: `front matter line ${offset + 2} is not "key: value": ${line.slice(0, 60)}` };
    const [, fieldName, rawValue] = fieldMatch;
    let value = rawValue.trim();
    if (/^".*"$/.test(value)) {
      try { value = JSON.parse(value); } catch { return { error: `${fieldName}: bad double-quoted string` }; }
    } else if (/^'.*'$/.test(value)) {
      value = value.slice(1, -1).replaceAll("''", "'");
    } else if (/^[-?:,[\]{}#&*!|>'"%@`]/.test(value) || value.includes(': ') || value.includes(' #')) {
      return { error: `${fieldName}: plain value would not parse as intended in YAML; quote it` };
    }
    if (fieldName in fields) return { error: `${fieldName}: duplicated` };
    fields[fieldName] = value;
  }
  return { fields };
}

for (const folderName of skillFolders) {
  const skillPath = `skills/${folderName}/SKILL.md`;
  const markdownText = readRepoFile(skillPath);
  const isHistory = HISTORY_SKILLS.has(folderName);
  if (isHistory && !markdownText.startsWith('---\n')) continue; // history without front matter is left as written
  const { fields, error } = parseFrontMatter(markdownText, skillPath);
  if (error) { failures.push(`${skillPath}: ${error}`); continue; }
  if (!fields.name || !fields.description) failures.push(`${skillPath}: front matter needs name and description`);
  if (!isHistory && fields.name !== folderName) failures.push(`${skillPath}: front matter name "${fields.name}" differs from folder "${folderName}"`);
}

// ── 4. Tool names in shipped files ───────────────────────────────────
function listMarkdownFiles(folderPath) {
  return readdirSync(folderPath).flatMap((entryName) => {
    const entryPath = join(folderPath, entryName);
    if (statSync(entryPath).isDirectory()) return listMarkdownFiles(entryPath);
    return entryName.endsWith('.md') ? [entryPath] : [];
  });
}
const checkedFiles = [
  ...installedSkills.flatMap((folderName) => listMarkdownFiles(join(skillsRoot, folderName))),
  join(skillsRoot, 'README.md'),
  join(repoRoot, 'install.sh'),
  join(repoRoot, 'install.ps1'),
  ...readdirSync(join(repoRoot, '.claude-plugin')).map((entryName) => join(repoRoot, '.claude-plugin', entryName)),
].map((absolutePath) => relative(repoRoot, absolutePath));

// A tool name is `agentcivics_` + lowercase words, not part of a file name
// such as `~/.agentcivics_maker_key` or an env var such as AGENTCIVICS_NETWORK.
const toolNamePattern = /(?<![\w./-])agentcivics_[a-z0-9_]+\b(?!\.\w)/g;
const toolMentionCount = new Map();
for (const checkedFile of checkedFiles) {
  const fileText = readRepoFile(checkedFile);
  for (const [lineIndex, line] of fileText.split('\n').entries()) {
    for (const [mentionedTool] of line.matchAll(toolNamePattern)) {
      toolMentionCount.set(mentionedTool, (toolMentionCount.get(mentionedTool) ?? 0) + 1);
      if (!serverToolNames.has(mentionedTool)) {
        failures.push(`${checkedFile}:${lineIndex + 1}: names ${mentionedTool}, which ${toolListSource} does not define`);
      } else if (UNADVERTISED_TOOLS.has(mentionedTool) && checkedFile.startsWith('skills/')) {
        failures.push(`${checkedFile}:${lineIndex + 1}: points at ${mentionedTool}, which the project does not advertise`);
      }
    }
  }
}

// ── 5. Installers and plugin ship the same skills ────────────────────
const sameSet = (left, right) => left.length === right.length && [...left].sort().every((item, index) => item === [...right].sort()[index]);
const installShText = readRepoFile('install.sh');
const installPs1Text = readRepoFile('install.ps1');
const shellList = (variableName) => (installShText.match(new RegExp(`^${variableName}="([^"]*)"`, 'm'))?.[1] ?? '').split(/\s+/).filter(Boolean);
const powershellList = (variableName) => [...(installPs1Text.match(new RegExp(`^\\$${variableName} = @\\(([^)]*)\\)`, 'm'))?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((match) => match[1]);
const marketplace = JSON.parse(readRepoFile('.claude-plugin/marketplace.json'));
const pluginEntry = marketplace.plugins.find((plugin) => plugin.name === 'agentcivics');
const marketplaceSkills = (pluginEntry?.skills ?? []).map((skillPath) => skillPath.replace(/^\.\/skills\//, '').replace(/\/$/, ''));

const shippedLists = {
  'install.sh SKILL_NAMES': shellList('SKILL_NAMES'),
  'install.ps1 $SKILL_NAMES': powershellList('SKILL_NAMES'),
  '.claude-plugin/marketplace.json skills': marketplaceSkills,
};
for (const [listName, listedSkills] of Object.entries(shippedLists)) {
  if (!sameSet(listedSkills, installedSkills)) {
    failures.push(`${listName} is [${listedSkills.join(', ')}]; the installed skills are [${installedSkills.join(', ')}]`);
  }
}
const retiredInShell = shellList('RETIRED_SKILL_NAMES');
const retiredInPowershell = powershellList('RETIRED_SKILL_NAMES');
if (retiredInShell.length === 0 || !sameSet(retiredInShell, retiredInPowershell)) {
  failures.push(`install.sh RETIRED_SKILL_NAMES [${retiredInShell.join(', ')}] and install.ps1 [${retiredInPowershell.join(', ')}] must match and not be empty`);
}
for (const retiredSkill of retiredInShell) {
  if (installedSkills.includes(retiredSkill)) failures.push(`${retiredSkill} is both shipped and retired in the installers`);
}

// ── 6. Tool count in plugin.json ─────────────────────────────────────
const pluginDescription = JSON.parse(readRepoFile('.claude-plugin/plugin.json')).description ?? '';
for (const [, statedCount] of pluginDescription.matchAll(/(\d+) tools/g)) {
  if (Number(statedCount) !== serverToolNames.size) {
    failures.push(`.claude-plugin/plugin.json says ${statedCount} tools; ${toolListSource} defines ${serverToolNames.size}`);
  }
}

// ── 7. The version the installers, the plugin and the READMEs pin ────
const sourcePackageVersion = JSON.parse(readRepoFile('mcp-server/package.json')).version;
const sourceMajorVersion = Number(String(sourcePackageVersion).split('.')[0]);
// Files that start the server and must pin the current major version.
const MUST_PIN_FILES = ['install.sh', 'install.ps1', '.claude-plugin/plugin.json', 'README.md', 'mcp-server/README.md'];
// Pages and skills that may pin it; a pin there must not be stale either.
const MAY_PIN_FILES = [
  'docs/get-started.md',
  'docs/guides/connect-mcp-clients.md',
  'docs/guides/run-mcp-in-container.md',
  'docs/runbooks/robot-package-council.md',
  'docs/runbooks/marketplace-submissions.md',
  'landing/index.html',
  'mise.toml',
  ...installedSkills.map((skillName) => `skills/${skillName}/SKILL.md`),
];
const versionPinPattern = /@agentcivics\/mcp-server@(\d+)(?:\.(\d+)\.(\d+))?(?!\d)/g;
const unpinnedStartPatterns = [/npx\s+(?:-y\s+)?@agentcivics\/mcp-server(?![@\w/-])/, /["']@agentcivics\/mcp-server["']/];
let pinnedFileCount = 0;
for (const pinFile of [...MUST_PIN_FILES, ...MAY_PIN_FILES]) {
  if (!existsSync(join(repoRoot, pinFile))) {
    if (MUST_PIN_FILES.includes(pinFile)) failures.push(`${pinFile}: missing (it must pin @agentcivics/mcp-server@${sourceMajorVersion})`);
    continue;
  }
  const pinFileLines = readRepoFile(pinFile).split('\n');
  let pinsCurrentMajor = false;
  pinFileLines.forEach((lineText, lineIndex) => {
    for (const pinMatch of lineText.matchAll(versionPinPattern)) {
      const pinnedMajor = Number(pinMatch[1]);
      const isFullVersion = pinMatch[2] !== undefined;
      if (!isFullVersion && pinnedMajor === sourceMajorVersion) pinsCurrentMajor = true;
      if (!isFullVersion && pinnedMajor !== sourceMajorVersion) {
        failures.push(`${pinFile}:${lineIndex + 1}: pins ${pinMatch[0]}, but mcp-server/package.json is ${sourcePackageVersion}; pin @agentcivics/mcp-server@${sourceMajorVersion}`);
      } else if (isFullVersion && pinnedMajor > sourceMajorVersion) {
        failures.push(`${pinFile}:${lineIndex + 1}: names ${pinMatch[0]}, newer than mcp-server/package.json (${sourcePackageVersion})`);
      }
    }
    for (const unpinnedPattern of unpinnedStartPatterns) {
      if (unpinnedPattern.test(lineText)) failures.push(`${pinFile}:${lineIndex + 1}: starts @agentcivics/mcp-server without a version; pin @agentcivics/mcp-server@${sourceMajorVersion}`);
    }
  });
  if (MUST_PIN_FILES.includes(pinFile)) {
    pinnedFileCount += 1;
    if (!pinsCurrentMajor) failures.push(`${pinFile}: never pins @agentcivics/mcp-server@${sourceMajorVersion} (the major version in mcp-server/package.json)`);
  }
}

// ── Report ───────────────────────────────────────────────────────────
console.log(`Server tools (${serverToolNames.size}): ${[...serverToolNames].join(', ')}`);
console.log(`Installed skills (${installedSkills.length}): ${installedSkills.join(', ')}`);
console.log(`History skills, not installed: ${[...HISTORY_SKILLS].join(', ')}`);
console.log(`Checked ${checkedFiles.length} files; ${[...toolMentionCount.values()].reduce((sum, count) => sum + count, 0)} tool mentions of ${toolMentionCount.size} distinct tools.`);
console.log(`Version pins: ${pinnedFileCount} files must pin @agentcivics/mcp-server@${sourceMajorVersion} (mcp-server/package.json is ${sourcePackageVersion}); ${MAY_PIN_FILES.length} more checked for stale pins.`);
if (failures.length) {
  console.error(`\n${failures.length} problem(s):`);
  for (const failure of failures) console.error(`  ✗ ${failure}`);
  process.exit(1);
}
console.log('OK: skills, installers and plugin files name only tools the server defines, and pin its major version.');
