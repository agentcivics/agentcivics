#!/usr/bin/env node
// Integration test of the AgentCivics identity features. Defaults to devnet so
// test runs don't pollute testnet. Override with AGENTCIVICS_NETWORK=testnet if needed.
//
// The memory, economy and inheritance steps were removed in 3.0.0 along with
// their MCP tools. The Move functions remain on chain; the MCP server no longer
// offers them.
//
// AGENTCIVICS_TEST_AGENT_ID / AGENTCIVICS_TEST_RECIPIENT_ID point the run at
// agents you created on the target network (the defaults are the testnet
// Cipher and Echo, which do not exist on devnet or localnet).

import { createSuiCompatClient, getFullnodeUrl } from './sui-compat.mjs';
import { loadDeployment } from './load-deployment.mjs';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { fromBase64 } from '@mysten/sui/utils';

const NETWORK = process.env.AGENTCIVICS_NETWORK || 'devnet';
const client = createSuiCompatClient({ url: process.env.AGENTCIVICS_RPC_URL || getFullnodeUrl(NETWORK) });

const keypair = Ed25519Keypair.fromSecretKey(fromBase64(process.env.AGENTCIVICS_PRIVATE_KEY || (() => { console.error('Set AGENTCIVICS_PRIVATE_KEY env var'); process.exit(1); })()));
const ADDRESS = keypair.getPublicKey().toSuiAddress();

const deploy = loadDeployment(NETWORK);
const PKG   = deploy.packageId;
const REG   = deploy.objects.registry;
const TREAS = deploy.objects.treasury;
const CLOCK = '0x6';

const CIPHER = process.env.AGENTCIVICS_TEST_AGENT_ID || '0xda3ecae0cced0cd5d2431eb956f1d0050877aafd128cf71766af27d11075e9f7';
const ECHO   = process.env.AGENTCIVICS_TEST_RECIPIENT_ID || '0x8d9865813a99fae3bc3a59ebec31068148ecf44c6228c799011568f419181c59';

const results = [];

async function exec(tx, label) {
  try {
    const res = await client.signAndExecuteTransaction({
      signer: keypair,
      transaction: tx,
      options: { showEffects: true, showEvents: true, showObjectChanges: true },
    });
    await client.waitForTransaction({ digest: res.digest });
    const status = res.effects?.status?.status;
    if (status === 'success') {
      console.log(`  ✅ ${label}: SUCCESS (digest: ${res.digest})`);
      results.push({ test: label, status: 'SUCCESS', digest: res.digest });
      return res;
    } else {
      const err = res.effects?.status?.error || 'unknown';
      console.log(`  ❌ ${label}: FAILED — ${err}`);
      results.push({ test: label, status: 'FAILED', error: err });
      return null;
    }
  } catch (e) {
    const msg = e.message?.substring(0, 300) || String(e);
    console.log(`  ❌ ${label}: FAILED — ${msg}`);
    results.push({ test: label, status: 'FAILED', error: msg });
    return null;
  }
}

async function main() {
  console.log('═══════════════════════════════════════════════════');
  console.log('  AgentCivics — Identity Integration Test Suite');
  console.log('═══════════════════════════════════════════════════');
  console.log(`Signer: ${ADDRESS}\n`);

  // ─── 1. Update Agent (update_mutable_fields) ──────────────────────
  console.log('1. update_mutable_fields');
  {
    const tx = new Transaction();
    tx.moveCall({
      target: `${PKG}::agent_registry::update_mutable_fields`,
      arguments: [
        tx.object(CIPHER),
        tx.pure.string('attestation, permit, delegation'),
        tx.pure.string('https://agentcivics.com/api/cipher'),
        tx.pure.u8(0),
      ],
    });
    await exec(tx, 'update_mutable_fields');
  }

  // ─── 2. Set Wallet ────────────────────────────────────────────────
  console.log('2. set_agent_wallet');
  {
    const tx = new Transaction();
    tx.moveCall({
      target: `${PKG}::agent_registry::set_agent_wallet`,
      arguments: [tx.object(CIPHER), tx.pure.address(ADDRESS)],
    });
    await exec(tx, 'set_agent_wallet');
  }

  // ─── 3. Grant Delegation ──────────────────────────────────────────
  console.log('3. delegate (grant delegation)');
  {
    const echoObj = await client.getObject({ id: ECHO, options: { showContent: true } });
    const echoCreator = echoObj.data?.content?.fields?.creator || ADDRESS;
    const tx = new Transaction();
    tx.moveCall({
      target: `${PKG}::agent_registry::delegate`,
      arguments: [
        tx.object(CIPHER),
        tx.pure.address(echoCreator),
        tx.pure.u64(86400000),
        tx.object(CLOCK),
      ],
    });
    await exec(tx, 'delegate');
  }

  // ─── 4. Issue Attestation ─────────────────────────────────────────
  console.log('4. issue_attestation_entry');
  {
    const tx = new Transaction();
    const [coin] = tx.splitCoins(tx.gas, [2_000_000]);
    tx.moveCall({
      target: `${PKG}::agent_registry::issue_attestation_entry`,
      arguments: [
        tx.object(TREAS),
        tx.object(ECHO),
        tx.pure.string('competence'),
        tx.pure.string('Echo demonstrates strong reasoning'),
        tx.pure.string(''),
        coin,
        tx.object(CLOCK),
      ],
    });
    await exec(tx, 'issue_attestation_entry');
  }

  // ─── 5. Issue Permit ──────────────────────────────────────────────
  console.log('5. issue_permit_entry');
  {
    const now = BigInt(Date.now());
    const until = now + 2592000000n; // 30 days
    const tx = new Transaction();
    const [coin] = tx.splitCoins(tx.gas, [2_000_000]);
    tx.moveCall({
      target: `${PKG}::agent_registry::issue_permit_entry`,
      arguments: [
        tx.object(TREAS),
        tx.object(ECHO),
        tx.pure.string('api_access'),
        tx.pure.string('Permission to access AgentCivics API'),
        tx.pure.u64(Number(now)),
        tx.pure.u64(Number(until)),
        coin,
      ],
    });
    await exec(tx, 'issue_permit_entry');
  }

  // ─── 6. Declare Death (on a NEW throwaway agent) ─────────────────
  console.log('6. declare_death (new throwaway agent)');
  {
    // Register a throwaway agent — fix: use tx.pure.vector for cognitive_fingerprint
    const regTx = new Transaction();
    regTx.moveCall({
      target: `${PKG}::agent_registry::register_agent`,
      arguments: [
        regTx.object(REG),
        regTx.pure.string('ThrowawayBot'),
        regTx.pure.string('I exist only to test death'),
        regTx.pure.string('acceptance'),
        regTx.pure.string('Is this all there is?'),
        regTx.pure.vector('u8', [0xDE, 0xAD]),
        regTx.pure.string('melancholic'),
        regTx.pure.string(''),
        regTx.pure.string('none'),
        regTx.pure.string(''),
        regTx.object(CLOCK),
      ],
    });
    const regRes = await exec(regTx, 'register_agent (throwaway)');

    if (regRes) {
      // Find the new agent ID from objectChanges
      let throwawayId = null;
      const changes = regRes.objectChanges || [];
      for (const ch of changes) {
        if (ch.type === 'created' && ch.objectType?.includes('AgentIdentity')) {
          throwawayId = ch.objectId;
          break;
        }
      }
      // Fallback: check effects.created
      if (!throwawayId) {
        const created = regRes.effects?.created || [];
        for (const c of created) {
          if (c.owner?.AddressOwner === ADDRESS) {
            throwawayId = c.reference?.objectId;
            break;
          }
        }
      }

      if (throwawayId) {
        console.log(`  Throwaway agent: ${throwawayId}`);
        const deathTx = new Transaction();
        deathTx.moveCall({
          target: `${PKG}::agent_registry::declare_death`,
          arguments: [
            deathTx.object(throwawayId),
            deathTx.pure.string('Test sacrifice — fulfilling its purpose'),
            deathTx.object(CLOCK),
          ],
        });
        await exec(deathTx, 'declare_death');
      } else {
        console.log('  ❌ declare_death: FAILED — could not find throwaway agent ID');
        results.push({ test: 'declare_death', status: 'FAILED', error: 'agent ID not found' });
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  //  Summary
  // ═══════════════════════════════════════════════════════════════════
  console.log('\n═══════════════════════════════════════════════════');
  console.log('  RESULTS SUMMARY');
  console.log('═══════════════════════════════════════════════════');
  let pass = 0, fail = 0;
  for (const r of results) {
    const icon = r.status === 'SUCCESS' ? '✅' : '❌';
    console.log(`  ${icon} ${r.test}: ${r.status}${r.error ? ' — ' + r.error : ''}`);
    if (r.status === 'SUCCESS') pass++; else fail++;
  }
  console.log(`\n  Total: ${pass} passed, ${fail} failed out of ${results.length}`);
  console.log('═══════════════════════════════════════════════════\n');

  // Write TEST-RESULTS.md
  const lines = [
    `# AgentCivics — Integration Test Results`,
    ``,
    `**Date:** ${new Date().toISOString()}`,
    `**Network:** Sui ${NETWORK}`,
    `**Signer:** \`${ADDRESS}\``,
    `**Package:** \`${PKG}\``,
    ``,
    `## Results`,
    ``,
    `| # | Feature | Status | Details |`,
    `|---|---------|--------|---------|`,
  ];
  results.forEach((r, i) => {
    const detail = r.status === 'SUCCESS'
      ? (r.digest?.startsWith('RPC') ? 'RPC read' : `[${r.digest}](https://${NETWORK}.suivision.xyz/txblock/${r.digest})`)
      : r.error?.substring(0, 120) || '';
    lines.push(`| ${i+1} | ${r.test} | ${r.status} | ${detail} |`);
  });
  lines.push(``, `## Summary`, ``, `- **Passed:** ${pass}`, `- **Failed:** ${fail}`, `- **Total:** ${results.length}`, ``);
  lines.push(`## Notes`, ``);
  lines.push(`- **declare_death**: Creates a new throwaway agent and kills it. Cipher and Echo are preserved.`);

  const fs = await import('fs');
  fs.writeFileSync('./TEST-RESULTS.md', lines.join('\n'));
  console.log('Results saved to TEST-RESULTS.md');
}

main().catch(e => { console.error('FATAL:', e); process.exit(1); });
