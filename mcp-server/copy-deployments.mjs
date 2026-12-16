#!/usr/bin/env node
/**
 * prepublishOnly hook: copy the deployment records the npm package ships with.
 *
 *   - ../move/deployments.json and deployments.testnet.json: the old package,
 *     read only by agentcivics_get_test_period_entry (the four test-period
 *     entries on testnet);
 *   - ../move-robot/deployments.testnet.json → robot-deployments.testnet.json:
 *     the robot package, as the council's `deploy-robot.mjs verify
 *     --public-record` wrote it. Every robot tool takes its IDs from it.
 *
 * Testnet only. devnet and localnet IDs are read from a checkout or from
 * AGENTCIVICS_ROBOT_DEPLOYMENT_FILE, never bundled: devnet wipes without
 * warning, and a localnet exists only on the machine that started it.
 *
 * Before publishing a new version with other tools: rewrite skills/,
 * install.sh, install.ps1 and .claude-plugin/ for its tools, and delete
 * mcp-server/published-tools.json if one describes the version on npm, in the
 * same change (the 4.0.0 release pull request did this for 4.0.0).
 *
 * Run by `npm publish` (prepublishOnly), it refuses:
 *   - while mcp-server/published-tools.json describes another version than
 *     the one being published;
 *   - unless scripts/check-skill-tools.mjs passes, so the skills, installers
 *     and plugin files name only tools of the version being published;
 *   - without the robot record: a 4.x package without it could only answer
 *     that the robot contracts are not published.
 * Run by hand or in CI, it only copies, and the robot record is optional. The
 * council's testnet record exists since 2026-12-13, so in a checkout of main
 * the copy always happens.
 */
import { execFileSync } from 'child_process';
import { copyFileSync, existsSync, readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const moveDir = resolve(__dirname, '..', 'move');
const robotRecord = resolve(__dirname, '..', 'move-robot', 'deployments.testnet.json');
const publishing = process.env.npm_lifecycle_event === 'prepublishOnly';

const snapshotPath = resolve(__dirname, 'published-tools.json');
if (publishing && existsSync(snapshotPath)) {
  const snapshotVersion = JSON.parse(readFileSync(snapshotPath, 'utf8')).version;
  const publishingVersion = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')).version;
  if (snapshotVersion !== publishingVersion) {
    console.error(`copy-deployments: mcp-server/published-tools.json still describes ${snapshotVersion}. Publishing ${publishingVersion} means rewriting skills/, install.sh, install.ps1 and .claude-plugin/ for its tools and replacing or deleting that snapshot in the same change.`);
    process.exit(1);
  }
}

if (publishing) {
  const skillCheck = resolve(__dirname, '..', 'scripts', 'check-skill-tools.mjs');
  if (!existsSync(skillCheck)) {
    console.error('copy-deployments: scripts/check-skill-tools.mjs is missing from this checkout. Publish from a full checkout of the repository.');
    process.exit(1);
  }
  try {
    execFileSync(process.execPath, [skillCheck], { stdio: 'inherit' });
  } catch {
    console.error('copy-deployments: scripts/check-skill-tools.mjs failed: the skills, installers or plugin files do not match the tools or the major version being published. Nothing was published.');
    process.exit(1);
  }
}

let copied = 0;
for (const fileName of ['deployments.json', 'deployments.testnet.json']) {
  const source = resolve(moveDir, fileName);
  if (!existsSync(source)) continue;
  copyFileSync(source, resolve(__dirname, fileName));
  console.log(`copy-deployments: ${fileName}`);
  copied++;
}
if (copied === 0) {
  console.error('copy-deployments: no deployment files found in', moveDir);
  process.exit(1);
}

if (existsSync(robotRecord)) {
  copyFileSync(robotRecord, resolve(__dirname, 'robot-deployments.testnet.json'));
  console.log('copy-deployments: move-robot/deployments.testnet.json -> robot-deployments.testnet.json');
} else if (publishing) {
  console.error('copy-deployments: move-robot/deployments.testnet.json is missing from this checkout. Without the robot record, 4.x cannot be published.');
  process.exit(1);
} else {
  console.log('copy-deployments: no move-robot/deployments.testnet.json in this checkout; skipped');
}
