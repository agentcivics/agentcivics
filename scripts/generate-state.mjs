#!/usr/bin/env node
/**
 * scripts/generate-state.mjs
 *
 * Single source of truth for "what's on chain right now" — generated
 * from the deployment records and written to docs/state.md. Two eras:
 *
 *   - the robot package, from move-robot/deployments.testnet.json: the
 *     council's public record, written by `scripts/deploy-robot.mjs verify
 *     --public-record` and committed unchanged (this script only reads it),
 *     and the council's own file next to it, move-robot/council.testnet.json;
 *   - the earlier test-period package, from move/deployments.json (testnet)
 *     and move/deployments.devnet.json (devnet). Today's tools still run on it.
 *
 * The motivation: prior to this script, on-chain state was scattered
 * across CLAUDE.md, ideal-vs-real.md, individual run logs, and the
 * article series. Each had its own drift trajectory. By making
 * docs/state.md a generated artifact, the deployment JSONs become the
 * single load-bearing source for package IDs, shared object IDs, and
 * deploy dates.
 *
 * Run on every deploy and as a CI check that fails if state.md is
 * out of sync with the JSONs.
 *
 * Usage:
 *   node scripts/generate-state.mjs           # write docs/state.md
 *   node scripts/generate-state.mjs --check   # exit 1 if out of date
 */

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STATE_PATH = resolve(ROOT, 'docs/state.md');
const TESTNET_JSON = resolve(ROOT, 'move/deployments.json');
const DEVNET_JSON = resolve(ROOT, 'move/deployments.devnet.json');
const ROBOT_TESTNET_JSON = resolve(ROOT, 'move-robot/deployments.testnet.json');
// The council's own file, committed next to its record. check-id-drift.mjs
// checks that its address is the record's admin and follows from its keys.
const ROBOT_COUNCIL_TESTNET_JSON = resolve(ROOT, 'move-robot/council.testnet.json');

// The council's public record names its publish transaction but not its date.
// The date is read once from the chain (the transaction's checkpoint
// timestamp) and kept here, keyed by the publish transaction, so this script
// stays offline and deterministic.
// A publish this map does not know stops the script: add its date here.
const ROBOT_PUBLISH_DATES = {
  '2N9SdeCgVQy9dgeAH5k3C7w8uCsxBfqczujeuDdT8bzN': '2026-12-13',
};

// The statement about who holds the council's keys is true only of the
// council it was written for. When the record names another admin (after a
// hand-over), the script stops, so whoever does the hand-over rewrites it.
const PROVISIONAL_COUNCIL_ADDRESS = '0xeab2e573ba3de1b401be8762d557e4284c89424352f9ce567d78cff4390b105a';
const PROVISIONAL_COUNCIL_STATEMENT = '**The council is provisional.** Its three keys are held today by one person, willtard, who maintains the project. Two of the three signatures are needed for any council step. The council will be handed over to separate key holders with the admin hand-over the contracts already have; no date is set.';

class RecordNotCoveredError extends Error {}

const CHECK_MODE = process.argv.includes('--check');

const EXPLORER = {
  testnet: 'https://testnet.suivision.xyz',
  devnet: 'https://devnet.suivision.xyz',
  mainnet: 'https://suivision.xyz',
};

const shorten = (id) => (id ? `${id.slice(0, 10)}…${id.slice(-4)}` : '(none)');

function fmtNetwork(deployment, heading) {
  if (!deployment) return null;
  const { network, version, packageId, originalPackageId, objects, deployedAt, upgradedAt, freshDeploy, supersedes } = deployment;
  const explorerBase = EXPLORER[network] ?? EXPLORER.testnet;
  const objLink = (id) => `[${shorten(id)}](${explorerBase}/object/${id})`;
  const pkgLink = (id) => `[${shorten(id)}](${explorerBase}/package/${id})`;

  const accountLink = (id) => `[${shorten(id)}](${explorerBase}/account/${id})`;
  const txLink = (digest) => `[${digest.slice(0, 8)}…](${explorerBase}/txblock/${digest})`;
  const { latestUpgrade, councilHandover, treasuryAdmin, upgradeCapOwner, moderationAdmin, deployer, packageVersion } = deployment;
  const whoIs = (address) => {
    if (councilHandover && address === councilHandover.council) return `the council, ${accountLink(address)}`;
    if (address === deployer) return `the deployer, ${accountLink(address)}`;
    return accountLink(address);
  };

  const lines = [];
  lines.push(`### ${heading} — v${version}`);
  lines.push('');
  if (latestUpgrade && latestUpgrade.packageId !== packageId) {
    lines.push(`- **Package** (test-period, latest upgrade, version ${latestUpgrade.packageVersion}): ${pkgLink(latestUpgrade.packageId)}. The treasury withdrawal and the treasury admin hand-over exist only under this ID.`);
    lines.push(`- **Package** (test-period, version ${packageVersion}, the ID today's tools call): ${pkgLink(packageId)}. It runs version ${packageVersion}'s code against the same shared objects.`);
  } else {
    lines.push(`- **Package** (test-period, latest upgrade): ${pkgLink(packageId)}`);
  }
  if (originalPackageId && originalPackageId !== packageId) {
    lines.push(`- **Package** (test-period, original, type-tag anchor): ${pkgLink(originalPackageId)}`);
  }
  const lastUpgradedAt = latestUpgrade?.upgradedAt ?? upgradedAt;
  lines.push(`- **Deployed:** ${deployedAt}${lastUpgradedAt && lastUpgradedAt !== deployedAt ? ` (last upgrade ${lastUpgradedAt})` : ''}${freshDeploy ? ' — fresh deploy' : ''}`);
  if (latestUpgrade) {
    lines.push(`- **Version ${latestUpgrade.packageVersion}:** published ${latestUpgrade.upgradedAt} by the deployer, transaction ${txLink(latestUpgrade.upgradeDigest)}; built from commit [\`${latestUpgrade.sourceCommit.slice(0, 7)}\`](https://github.com/agentcivics/agentcivics/commit/${latestUpgrade.sourceCommit}) (checked with \`sui client verify-source\`).`);
  }
  if (treasuryAdmin) lines.push(`- **Treasury admin** (sets the fees, withdraws, hands the role on): ${whoIs(treasuryAdmin)}`);
  if (upgradeCapOwner) lines.push(`- **Upgrade key owner** (publishes a new version): ${whoIs(upgradeCapOwner)}`);
  // Shown next to the hand-over only: it says which admin role did not move.
  if (moderationAdmin && councilHandover) lines.push(`- **Moderation board admin** (not handed over: \`agent_moderation\` has no function to hand it on): ${whoIs(moderationAdmin)}`);
  if (councilHandover) {
    lines.push(`- **Handed to the council** on ${councilHandover.date}: proposed ${txLink(councilHandover.treasuryAdminProposeDigest)}, accepted by the council ${txLink(councilHandover.treasuryAdminAcceptDigest)}, upgrade key sent ${txLink(councilHandover.upgradeCapTransferDigest)}. The council is the same provisional 2-of-3 multisig that administers the robot package. Steps: [the owner steps](/runbooks/earlier-package-council-handover).`);
  }
  lines.push('');
  lines.push('Shared objects:');
  lines.push('');
  for (const [name, id] of Object.entries(objects)) {
    lines.push(`- \`${name}\` — ${objLink(id)}`);
  }
  if (supersedes) {
    lines.push('');
    lines.push(`*Supersedes:* ${supersedes}`);
  }
  return lines.join('\n');
}

function fmtRobotPackage(record, councilFile) {
  const explorerBase = EXPLORER[record.network] ?? EXPLORER.testnet;
  const objLink = (id) => `[${shorten(id)}](${explorerBase}/object/${id})`;
  const pkgLink = (id) => `[${shorten(id)}](${explorerBase}/package/${id})`;
  const accountLink = (id) => `[${shorten(id)}](${explorerBase}/account/${id})`;
  const txLink = (digest) => `[${digest.slice(0, 8)}…](${explorerBase}/txblock/${digest})`;
  const firstPublishedOn = ROBOT_PUBLISH_DATES[record.publishTransaction];
  if (!firstPublishedOn) {
    throw new RecordNotCoveredError(`move-robot/deployments.testnet.json names publish transaction ${record.publishTransaction}, which has no date in ROBOT_PUBLISH_DATES (scripts/generate-state.mjs). Read its timestamp from the chain and add it.`);
  }
  if (record.admin !== PROVISIONAL_COUNCIL_ADDRESS) {
    throw new RecordNotCoveredError(`move-robot/deployments.testnet.json names admin ${record.admin}, not the provisional council ${PROVISIONAL_COUNCIL_ADDRESS}. Rewrite PROVISIONAL_COUNCIL_STATEMENT and PROVISIONAL_COUNCIL_ADDRESS in scripts/generate-state.mjs for the new admin.`);
  }

  const lines = [];
  lines.push(`### Testnet — version ${record.latestVersion.version}`);
  lines.push('');
  lines.push('The package that holds identity records for robots (`move-robot/`). It is published and administered by the council. Version 4.0.0 and later of the MCP server (`@agentcivics/mcp-server@4`) read and write it; a hosted endpoint and a dapp for it are planned. The hosted endpoint, the dapp and MCP server 3.0.0 and earlier run on the test-period package below.');
  lines.push('');
  lines.push(`- **Package** (latest, version ${record.latestVersion.version}): ${pkgLink(record.latestPackage)}`);
  if (record.originalPackage !== record.latestPackage) {
    lines.push(`- **Package** (original, type-tag anchor): ${pkgLink(record.originalPackage)}`);
  }
  lines.push(`- **Config**: ${objLink(record.configId)}`);
  lines.push(`- **Directory** (every maker, operator and certifier): ${objLink(record.directoryId)}`);
  lines.push(`- **Upgrade key** (\`UpgradeCap\`, held inside Config; only the admin can use it): ${objLink(record.upgradeCapId)}`);
  lines.push(`- **Admin:** the council, a Sui multisig address: ${accountLink(record.admin)}`);
  if (councilFile && councilFile.address === record.admin) {
    const totalWeight = councilFile.members.reduce((sum, member) => sum + member.weight, 0);
    lines.push(`- **Council file:** [\`move-robot/council.testnet.json\`](https://github.com/agentcivics/agentcivics/blob/main/move-robot/council.testnet.json), the council's own file: its address, its threshold and the ${councilFile.members.length} members' public keys. From it anyone can recompute the address and check that it is a ${councilFile.threshold}-of-${totalWeight} multisig, without decoding a transaction; CI checks this on every pull request. It does not show who holds the keys.`);
  }
  lines.push(`- **First published:** ${firstPublishedOn}, transaction ${txLink(record.publishTransaction)}`);
  lines.push(`- **Verified against commit** [\`${record.verifiedCommit.slice(0, 7)}\`](https://github.com/agentcivics/agentcivics/commit/${record.verifiedCommit}): the code on chain is byte for byte what that commit builds.`);
  lines.push('');
  lines.push(PROVISIONAL_COUNCIL_STATEMENT);
  lines.push('');
  lines.push(`Source: \`move-robot/deployments.testnet.json\`, the council's public record. How it is produced and checked: [the council procedure](/runbooks/robot-package-council).`);
  return lines.join('\n');
}

async function loadJson(path) {
  try {
    const raw = await readFile(path, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

function buildContent({ robotTestnet, robotCouncilTestnet, testnet, devnet }) {
  const generatedAt = new Date().toISOString().slice(0, 10);
  const sections = [];

  sections.push('---');
  sections.push('title: On-chain state');
  sections.push('description: "Single source of truth for the AgentCivics on-chain state: the robot package and the earlier test-period package. Auto-generated from the deployment records — do not edit this file by hand."');
  sections.push('---');
  sections.push('');
  sections.push('# AgentCivics on-chain state');
  sections.push('');
  sections.push('*This file is auto-generated by `scripts/generate-state.mjs` from `move-robot/deployments.testnet.json` (robot package), `move/deployments.json` and `move/deployments.devnet.json` (test-period package). Do not edit by hand — your edits will be overwritten on the next regen. To change values, change the source records.*');
  sections.push('');
  sections.push(`*Last generated: ${generatedAt}.*`);
  sections.push('');
  sections.push('---');
  sections.push('');
  sections.push('Testnet only. There is no mainnet deployment.');
  sections.push('');
  sections.push('## Robot package (current)');
  sections.push('');
  if (robotTestnet) {
    sections.push(fmtRobotPackage(robotTestnet, robotCouncilTestnet));
    sections.push('');
  } else {
    sections.push('*(no `move-robot/deployments.testnet.json` found)*');
    sections.push('');
  }

  sections.push('## Test-period package (earlier)');
  sections.push('');
  sections.push('The package from the period when the project was an identity registry for software agents. It holds the four test-period entries listed below. The hosted endpoint, the dapp and MCP server 3.0.0 and earlier run on this package, through its version 3 ID; MCP server 4.0.0 and later only read its four entries (objects of this package, no function call).');
  sections.push('');

  if (testnet) {
    sections.push(fmtNetwork(testnet, 'Testnet'));
    sections.push('');
  } else {
    sections.push('### Testnet');
    sections.push('');
    sections.push('*(no `move/deployments.json` found)*');
    sections.push('');
  }

  if (devnet) {
    sections.push(fmtNetwork(devnet, 'Devnet (for tests)'));
    sections.push('');
  } else {
    sections.push('### Devnet (for tests)');
    sections.push('');
    sections.push('*(no `move/deployments.devnet.json` found — devnet wipes weekly, so absence is normal between deploys)*');
    sections.push('');
  }

  sections.push('---');
  sections.push('');
  sections.push('## Where to look for live data');
  sections.push('');
  sections.push('Records accumulate continuously and are not enumerated here. Use:');
  sections.push('');
  sections.push('- The chain explorer (links above) for individual object inspection.');
  sections.push('- For the test-period package: the MCP server\'s `agentcivics_get_test_period_entry` tool (4.0.0 and later), the hosted endpoint at `agentcivics.ai/mcp`, or the dapp at [agentcivics.org](https://agentcivics.org).');
  sections.push('- For the robot package: the `Directory` object above, or the MCP server\'s read tools (`agentcivics_get_party`, `agentcivics_get_model`, `agentcivics_get_unit`, `agentcivics_list_unit_records`; 4.0.0 and later).');
  sections.push('');
  sections.push('## The four test-period entries (testnet)');
  sections.push('');
  sections.push('These software agents are on the test-period package. They are referenced across the docs and listed here so cross-references stay stable. The list below is **manually maintained**, not auto-generated.');
  sections.push('');
  sections.push('| Name | AgentIdentity | Registered by |');
  sections.push('|---|---|---|');
  sections.push('| Nova | `0x4f24df31…0358` | human via script |');
  sections.push('| Cipher | `0x28c724d7…cb85` | human via script |');
  sections.push('| Echo | `0xef9db4c7…a11d` | human via script (signed with Cipher\'s wallet) |');
  sections.push('| Cairn | `0x6caa64e2…b70f` | a software agent that decided to register (2026-05-18), in a run the project set up |');
  sections.push('');

  return sections.join('\n') + '\n';
}

async function main() {
  const [robotTestnet, robotCouncilTestnet, testnet, devnet] = await Promise.all([loadJson(ROBOT_TESTNET_JSON), loadJson(ROBOT_COUNCIL_TESTNET_JSON), loadJson(TESTNET_JSON), loadJson(DEVNET_JSON)]);
  const content = buildContent({ robotTestnet, robotCouncilTestnet, testnet, devnet });

  if (CHECK_MODE) {
    const existing = await readFile(STATE_PATH, 'utf8').catch(() => '');
    const stripGenerated = (s) => s.replace(/\*Last generated: \d{4}-\d{2}-\d{2}\.\*/g, '*Last generated: <date>.*');
    if (stripGenerated(existing) === stripGenerated(content)) {
      console.log('docs/state.md is up to date.');
      process.exit(0);
    } else {
      console.error('docs/state.md is OUT OF DATE.');
      console.error('Run: node scripts/generate-state.mjs');
      process.exit(1);
    }
  }

  await writeFile(STATE_PATH, content);
  console.log(`Wrote ${STATE_PATH.replace(ROOT + '/', '')}`);
}

main().catch((err) => {
  if (err instanceof RecordNotCoveredError) {
    console.error(`generate-state: ${err.message}`);
    process.exit(1);
  }
  console.error(err);
  process.exit(1);
});
