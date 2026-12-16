// Offline tests for the hosted Worker: tool list, sponsor allowlist and
// discovery documents. No network: tools/list and the discovery pages do
// not touch Sui, and no tool handler is called here.
//
// Run: cd workers && npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import worker from '../src/index.mjs';
import deployment from '../src/deployment.mjs';
import { buildAllowlist } from '../src/sponsor.mjs';
import { hashFirmwareBytes, MAX_FIRMWARE_MEGABYTES } from '../src/mcp.mjs';
import { createHash } from 'node:crypto';
import { PITCH } from '../src/discovery.mjs';

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const moveSourcesDirectory = path.join(testDirectory, '..', '..', 'move', 'sources');

const ORIGIN = 'https://agentcivics.ai';
const workerEnv = { AGENTCIVICS_NETWORK: 'testnet', SUI_RPC_URL: 'https://fullnode.testnet.sui.io:443' };

const EXPECTED_TOOLS = [
  'agentcivics_total_agents',
  'agentcivics_get_agent',
  'agentcivics_identity_status',
  'agentcivics_check_name_availability',
  'agentcivics_hash_firmware',
  'agentcivics_lookup_by_creator',
];

const EXPECTED_SPONSOR_FUNCTIONS = [
  'agent_registry::register_agent',
  'agent_registry::register_agent_with_parent',
  'agent_registry::set_agent_wallet',
  'agent_registry::update_mutable_fields',
  'agent_registry::declare_death',
  'agent_registry::issue_attestation_entry',
  'agent_registry::issue_permit_entry',
  'agent_registry::revoke_attestation',
  'agent_refusal::record_refusal',
];

// Words the served text must not use (the old message).
const BANNED_PHRASES = [
  /civil registry/i,
  /memories/i,
  /reputation/i,
  /souvenir/i,
  /birth certificate/i,
  /citizen/i,
  /first thought/i,
  /\bDAO\b/,
  /donat/i,
];

async function callWorker(pathname, init) {
  return worker.fetch(new Request(`${ORIGIN}${pathname}`, init), workerEnv, {});
}

async function callMcp(method, params) {
  const response = await callWorker('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  assert.equal(response.status, 200);
  return response.json();
}

function assertNoBannedPhrases(label, text) {
  for (const bannedPattern of BANNED_PHRASES) {
    assert.doesNotMatch(text, bannedPattern, `${label} must not contain ${bannedPattern}`);
  }
}

test('tools/list serves exactly the six read tools', async () => {
  const rpcBody = await callMcp('tools/list');
  const toolNames = rpcBody.result.tools.map((toolEntry) => toolEntry.name);
  assert.deepEqual(toolNames, EXPECTED_TOOLS);
});

test('every tool description follows the convention and the new vocabulary', async () => {
  const rpcBody = await callMcp('tools/list');
  for (const toolEntry of rpcBody.result.tools) {
    assert.match(toolEntry.description, /^\[READ\] /, toolEntry.name);
    for (const sectionLabel of ['When to use:', 'Side effects:', 'Prerequisites:', 'Returns:', 'Errors:']) {
      assert.ok(toolEntry.description.includes(sectionLabel), `${toolEntry.name} lacks ${sectionLabel}`);
    }
    assertNoBannedPhrases(toolEntry.name, toolEntry.description);
  }
});

test('initialize states testnet and the ownership limit', async () => {
  const rpcBody = await callMcp('initialize');
  const instructions = rpcBody.result.instructions;
  assert.match(instructions, /testnet/);
  assert.match(instructions, /No robot is registered yet/);
  assert.match(instructions, /only the maker's address can sign/);
  assert.match(instructions, new RegExp(`${ORIGIN}/sponsor`));
  assertNoBannedPhrases('initialize instructions', instructions);
});

test('a removed tool returns an error that explains the removal', async () => {
  const rpcBody = await callMcp('tools/call', { name: 'agentcivics_list_souvenirs', arguments: {} });
  assert.equal(rpcBody.error.code, -32601);
  assert.match(rpcBody.error.message, /was removed/);
});

test('sponsor allowlist is the expected set, in the current package', () => {
  const allowlistTargets = [...buildAllowlist(deployment)];
  const expectedTargets = EXPECTED_SPONSOR_FUNCTIONS.map((functionPath) => `${deployment.packageId}::${functionPath}`);
  assert.deepEqual(allowlistTargets.sort(), expectedTargets.sort());
});

test('every sponsor allowlist entry is an entry function in move/sources', () => {
  const moveSourceByModule = {};
  for (const fileName of readdirSync(moveSourcesDirectory)) {
    if (fileName.endsWith('.move')) {
      moveSourceByModule[fileName.replace(/\.move$/, '')] = readFileSync(path.join(moveSourcesDirectory, fileName), 'utf8');
    }
  }
  for (const functionPath of EXPECTED_SPONSOR_FUNCTIONS) {
    const [moduleName, functionName] = functionPath.split('::');
    const moduleSource = moveSourceByModule[moduleName];
    assert.ok(moduleSource, `module ${moduleName} not found in move/sources`);
    assert.match(moduleSource, new RegExp(`public entry fun ${functionName}\\(`), `${functionPath} is not a public entry function`);
  }
});

const DISCOVERY_DOCUMENTS = [
  { pathname: '/', contentType: /text\/html/ },
  { pathname: '/llms.txt', contentType: /text\/plain/ },
  { pathname: '/.well-known/agentcivics.json', contentType: /application\/json/ },
  { pathname: '/.well-known/mcp/server-card.json', contentType: /application\/json/ },
];

for (const discoveryDocument of DISCOVERY_DOCUMENTS) {
  test(`${discoveryDocument.pathname} carries the pitch, testnet and no-robot status`, async () => {
    const response = await callWorker(discoveryDocument.pathname);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('Content-Type'), discoveryDocument.contentType);
    const bodyText = await response.text();
    assert.ok(bodyText.includes(PITCH) || bodyText.includes(PITCH.replace(/'/g, '&#39;')), 'pitch missing');
    assert.match(bodyText, /test ?net/i);
    assert.match(bodyText, /No robot is registered yet/);
    assert.doesNotMatch(bodyText, /list_souvenirs/);
  });
}

for (const pathname of ['/', '/llms.txt', '/.well-known/mcp/server-card.json']) {
  test(`${pathname} does not use the old vocabulary`, async () => {
    const bodyText = await (await callWorker(pathname)).text();
    assertNoBannedPhrases(pathname, bodyText);
  });
}

test('manifest and server card list the same tools as tools/list', async () => {
  const manifest = await (await callWorker('/.well-known/agentcivics.json')).json();
  const serverCard = await (await callWorker('/.well-known/mcp/server-card.json')).json();
  assert.deepEqual(manifest.mcp_tools_read_only, EXPECTED_TOOLS);
  assert.deepEqual(serverCard.tools.map((toolEntry) => toolEntry.name), EXPECTED_TOOLS);
  assert.equal(manifest.sponsor.allowlist.length, EXPECTED_SPONSOR_FUNCTIONS.length);
  assert.match(manifest.sponsor.note, /signed by the maker's address/);
  assert.doesNotMatch(JSON.stringify(manifest), /civil registry|memories/i);
});

test('root page and llms.txt state the ownership limit', async () => {
  for (const pathname of ['/', '/llms.txt']) {
    const bodyText = await (await callWorker(pathname)).text();
    assert.match(bodyText, /a certifier cannot issue a certification or permit alone/, pathname);
    assert.match(bodyText, /This endpoint does not read them/, pathname);
    assert.match(bodyText, /council, a 2-of-3 multisig, can still upgrade/, pathname);
    assert.doesNotMatch(bodyText, /deployer can still upgrade/, pathname);
  }
});

for (const [oldToolName, newToolName] of [
  ['agentcivics_explain_self', 'agentcivics_identity_status'],
  ['agentcivics_compute_fingerprint', 'agentcivics_hash_firmware'],
]) {
  test(`${oldToolName} answers with an error naming ${newToolName}`, async () => {
    const rpcBody = await callMcp('tools/call', { name: oldToolName, arguments: {} });
    assert.equal(rpcBody.error.code, -32601);
    assert.ok(rpcBody.error.message.includes(newToolName), rpcBody.error.message);
  });
}

test('hash_firmware returns the plain SHA-256 of the bytes', async () => {
  const firmwareBytes = Buffer.from('firmware image v1.2.3\n');
  const expectedHash = createHash('sha256').update(firmwareBytes).digest('hex');
  const rpcBody = await callMcp('tools/call', { name: 'agentcivics_hash_firmware', arguments: { content_base64: firmwareBytes.toString('base64') } });
  const hashResult = JSON.parse(rpcBody.result.content[0].text);
  assert.equal(hashResult.firmware_hash, expectedHash);
  assert.equal(hashResult.prefixed, '0x' + expectedHash);
  assert.deepEqual(hashResult.source, { kind: 'bytes', path: null, bytes: firmwareBytes.length });
});

test('hash_firmware refuses missing, empty, invalid and oversized input, and takes no file path', async () => {
  assert.throws(() => hashFirmwareBytes({}), /Give content_base64/);
  assert.throws(() => hashFirmwareBytes({ content_base64: '' }), /Give content_base64/);
  assert.throws(() => hashFirmwareBytes({ content_base64: '   ' }), /The input is empty/);
  assert.throws(() => hashFirmwareBytes({ content_base64: 'not base64!' }), /not valid base64/);
  assert.throws(() => hashFirmwareBytes({ content_base64: 'abc' }), /not valid base64/);
  const oversizedBase64 = Buffer.alloc(MAX_FIRMWARE_MEGABYTES * 1024 * 1024 + 1).toString('base64');
  assert.throws(() => hashFirmwareBytes({ content_base64: oversizedBase64 }), /larger than the limit/);
  assert.throws(() => hashFirmwareBytes({ file_path: '/etc/passwd' }), /Give content_base64/);
  const rpcBody = await callMcp('tools/list');
  const hashTool = rpcBody.result.tools.find((toolEntry) => toolEntry.name === 'agentcivics_hash_firmware');
  assert.deepEqual(Object.keys(hashTool.inputSchema.properties), ['content_base64']);
  assert.match(hashTool.description, new RegExp(`${MAX_FIRMWARE_MEGABYTES} MiB`));
});
