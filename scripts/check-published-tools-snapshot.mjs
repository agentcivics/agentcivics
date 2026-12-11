#!/usr/bin/env node
/**
 * Checks mcp-server/published-tools.json against the package on npm.
 *
 * scripts/check-skill-tools.mjs checks the skills, installers and plugin files
 * against that snapshot while the source is ahead of npm. A snapshot edited by
 * hand would make that check pass for a tool npm users do not have. This
 * script downloads the version the snapshot names (`npm pack`, read-only: it
 * publishes nothing and runs no package script), reads the TOOLS array of its
 * index.mjs with the same pattern check-skill-tools uses, and fails unless the
 * names match exactly, in order. The snapshot's version must also be npm's
 * current `latest`, the version `npx` installs: an older published version
 * would match its own names and still describe the wrong tools.
 *
 * Any error fails the check, including an unreachable registry: a check that
 * passes when it cannot look proves nothing. With no snapshot (the source
 * version is the published one), there is nothing to compare and it passes.
 *
 * Usage: node scripts/check-published-tools-snapshot.mjs
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const snapshotPath = join(repoRoot, 'mcp-server', 'published-tools.json');
const EXPECTED_PACKAGE = '@agentcivics/mcp-server';

function fail(sentence) {
  console.error(`check-published-tools-snapshot: FAIL. ${sentence}`);
  process.exit(1);
}

if (!existsSync(snapshotPath)) {
  console.log('check-published-tools-snapshot: no mcp-server/published-tools.json, so the skills are checked against the source; nothing to compare.');
  process.exit(0);
}

let snapshot;
try {
  snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
} catch (parseError) {
  fail(`mcp-server/published-tools.json is not valid JSON (${parseError.message}).`);
}
if (snapshot.package !== EXPECTED_PACKAGE) fail(`the snapshot names package ${JSON.stringify(snapshot.package)}, not ${EXPECTED_PACKAGE}.`);
if (typeof snapshot.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(snapshot.version)) fail(`the snapshot's version ${JSON.stringify(snapshot.version)} is not an exact version.`);
if (!Array.isArray(snapshot.tools) || snapshot.tools.length === 0) fail('the snapshot lists no tools.');

// The snapshot must describe what `npx @agentcivics/mcp-server` installs
// today: npm's `latest`. An older published version would pass the name
// comparison below while describing tools nobody installing now gets.
let latestVersion;
try {
  latestVersion = JSON.parse(execFileSync('npm', ['view', EXPECTED_PACKAGE, 'dist-tags.latest', '--json', '--prefer-online'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000,
  }));
} catch (viewError) {
  const detail = String(viewError.stderr || viewError.message).trim().split('\n').slice(-3).join(' ');
  fail(`could not read the latest version of ${EXPECTED_PACKAGE} from the npm registry (${detail}). The snapshot cannot be checked, so this step does not pass.`);
}
if (latestVersion !== snapshot.version) {
  fail(`the snapshot names ${snapshot.version}, but npm's latest version of ${EXPECTED_PACKAGE}, the one npx installs, is ${latestVersion}. The snapshot must describe the latest version.`);
}

const workDirectory = mkdtempSync(join(tmpdir(), 'agentcivics-published-tools-'));
try {
  const packageSpec = `${EXPECTED_PACKAGE}@${snapshot.version}`;
  let packOutput;
  try {
    packOutput = execFileSync('npm', ['pack', packageSpec, '--json', '--ignore-scripts', '--prefer-online', '--pack-destination', workDirectory], {
      cwd: workDirectory,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 120_000,
    });
  } catch (packError) {
    const detail = String(packError.stderr || packError.message).trim().split('\n').slice(-3).join(' ');
    fail(`could not download ${packageSpec} from the npm registry (${detail}). The snapshot cannot be checked, so this step does not pass.`);
  }
  let tarballName;
  try {
    tarballName = JSON.parse(packOutput)[0].filename;
  } catch {
    fail(`npm pack ${packageSpec} gave no file name.`);
  }
  try {
    execFileSync('tar', ['-xzf', join(workDirectory, tarballName), '-C', workDirectory], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (tarError) {
    fail(`could not unpack ${tarballName} (${String(tarError.stderr || tarError.message).trim()}).`);
  }

  const publishedManifest = JSON.parse(readFileSync(join(workDirectory, 'package', 'package.json'), 'utf8'));
  if (publishedManifest.name !== EXPECTED_PACKAGE || publishedManifest.version !== snapshot.version) {
    fail(`the downloaded package is ${publishedManifest.name}@${publishedManifest.version}, not ${packageSpec}.`);
  }
  const publishedSource = readFileSync(join(workDirectory, 'package', 'index.mjs'), 'utf8');
  const toolsBlockStart = publishedSource.indexOf('const TOOLS = [');
  if (toolsBlockStart < 0) fail(`${packageSpec}'s index.mjs has no \`const TOOLS = [\`.`);
  const publishedToolNames = [...publishedSource.slice(toolsBlockStart).matchAll(/^\s{4}name:\s*"(agentcivics_[a-z0-9_]+)"/gm)].map((match) => match[1]);
  if (publishedToolNames.length === 0) fail(`found no tool names in ${packageSpec}'s index.mjs.`);

  const snapshotList = JSON.stringify(snapshot.tools);
  const publishedList = JSON.stringify(publishedToolNames);
  if (snapshotList !== publishedList) {
    const onlyInSnapshot = snapshot.tools.filter((toolName) => !publishedToolNames.includes(toolName));
    const onlyOnNpm = publishedToolNames.filter((toolName) => !snapshot.tools.includes(toolName));
    fail(`mcp-server/published-tools.json does not match ${packageSpec} on npm. Only in the snapshot: [${onlyInSnapshot.join(', ')}]. Only on npm: [${onlyOnNpm.join(', ')}].${onlyInSnapshot.length + onlyOnNpm.length === 0 ? ' Same names, different order.' : ''}`);
  }
  console.log(`check-published-tools-snapshot: OK. mcp-server/published-tools.json lists the ${publishedToolNames.length} tools of ${packageSpec} as published on npm, which is npm's latest.`);
} finally {
  rmSync(workDirectory, { recursive: true, force: true });
}
