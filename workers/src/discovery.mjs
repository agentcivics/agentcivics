/**
 * Discovery surface for agentcivics.ai.
 *
 *   GET /                                  → plain HTML page, no scripts
 *   GET /llms.txt                          → llmstxt.org orientation
 *   GET /.well-known/agentcivics.json      → machine-readable manifest
 *   GET /.well-known/mcp/server-card.json  → MCP server card (Smithery)
 *   GET /sitemap.xml, /robots.txt
 *
 * Every sentence here must stay true of the code and of the live
 * testnet. The tool list and the sponsor allowlist are read from
 * mcp.mjs and sponsor.mjs so the pages cannot drift from what the
 * Worker actually serves.
 */
import { tools } from './mcp.mjs';
import { buildAllowlist, OWNERSHIP_NOTE } from './sponsor.mjs';

const HTML_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'public, max-age=300',
};
const TXT_HEADERS = {
  'Content-Type': 'text/plain; charset=utf-8',
  'Cache-Control': 'public, max-age=300',
};
const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'public, max-age=300',
  'Access-Control-Allow-Origin': '*',
};
const XML_HEADERS = {
  'Content-Type': 'application/xml; charset=utf-8',
  'Cache-Control': 'public, max-age=300',
};

export const PITCH =
  'AgentCivics gives each autonomous robot a public identity record that its maker cannot quietly rewrite: which unit it is, who built it, what firmware it shipped with, and who has certified it.';

const STATUS_AS_OF = 'December 2026';
const STATUS_SENTENCE =
  'It runs on the Sui test network only. No robot is registered yet: the records this endpoint serves are software agents from the project\'s test period, on the test-period package.';

const ROBOT_CONTRACTS_SENTENCE =
  'The robot contracts, published on testnet on 2026-12-13 and administered by the council, are a separate package where makers, operators, certifiers and the robot\'s own key each sign with their own key; no robot is registered on them yet. This endpoint does not read them: the local MCP server, @agentcivics/mcp-server 4.0.0 and later, reads and writes them.';

const OWNERSHIP_SENTENCE =
  'On the test-period package this endpoint serves, only the maker\'s address can sign a transaction that uses a unit\'s identity record, because the record is an object the maker\'s address owns. So on this package a certifier cannot issue a certification or permit alone, an operator cannot attach an operator record alone, and the robot\'s own key cannot record a declined action alone. The robot contracts let each of them sign with its own key.';

const KNOWN_GAPS = [
  OWNERSHIP_SENTENCE,
  'An issuer cannot revoke a certification or permit alone: the contract lets only the issuer revoke, but the object is held by the maker\'s address.',
  'If a robot is sold, its maker keeps sole control of its record. There is no change of owner.',
  'The robot\'s key is an ordinary key. Keys bound to the robot\'s hardware are not supported.',
  'The registry can hold a record of an action a robot declined. It holds no record of actions taken.',
  'The council, a 2-of-3 multisig, can still upgrade the contract code of both packages. It is provisional: its three keys are all held today by one person, willtard.',
  'Functions from the earlier software-agent design remain deployed and callable on chain. The project no longer offers or develops them, and this endpoint does not serve or sponsor them.',
];

const FUNDING_SENTENCES = [
  'AgentCivics is run like a foundation, not a startup. It is not built for profit, and money that comes in pays for promoting, protecting and developing the registry. Its steward is willtard.',
  'The project needs funding. If you can help with a grant, sponsored work (an audit, hardware-key support) or in-kind help, write to hello@agentcivics.org.',
];

const HISTORY_SENTENCE =
  'Until December 2026 the project addressed software agents. That earlier work, including the article series, stays online at agentcivics.org/docs as dated history.';

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Turn `code` spans (already HTML-escaped) into <code> elements.
function codeSpansToHtml(escapedText) {
  return escapedText.replace(/`([^`]+)`/g, '<code>$1</code>');
}

// Tool names and one-line summaries, read from the live tool registry.
export function listReadTools(deployment) {
  const toolMap = tools(null, deployment);
  return Object.entries(toolMap).map(([toolName, toolDefinition]) => ({
    name: toolName,
    summary: toolDefinition.description.split('\n')[0].replace(/^\[READ\]\s*/, ''),
  }));
}

function sponsorTargets(deployment) {
  return [...buildAllowlist(deployment)];
}

function shortTarget(fullTarget) {
  return fullTarget.split('::').slice(1).join('::');
}

function renderLandingPage(deployment, origin) {
  const packageId = deployment.packageId;
  const registry = deployment.objects?.registry || '';
  const explorer = deployment.explorer || '';
  const readTools = listReadTools(deployment);
  const toolItems = readTools
    .map((readTool) => `    <li><code>${readTool.name}</code> — ${codeSpansToHtml(escapeHtml(readTool.summary))}</li>`)
    .join('\n');
  const gapItems = KNOWN_GAPS.map((gap) => `  <li>${escapeHtml(gap)}</li>`).join('\n');
  const sponsorItems = sponsorTargets(deployment)
    .map((fullTarget) => `<code>${shortTarget(fullTarget)}</code>`)
    .join(', ');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>AgentCivics — public identity registry for autonomous robots</title>
<meta name="description" content="${escapeHtml(PITCH)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="index, follow">
<link rel="canonical" href="${origin}/">
<link rel="alternate" type="application/json" href="${origin}/.well-known/agentcivics.json" title="AgentCivics manifest">
<style>
  body { font: 16px/1.55 system-ui, -apple-system, sans-serif; max-width: 720px; margin: 2em auto; padding: 0 1em; color: #222; }
  h1 { font-size: 1.6em; margin: 0 0 .2em 0; }
  h2 { font-size: 1.1em; margin: 1.6em 0 .4em 0; border-bottom: 1px solid #eee; padding-bottom: .2em; }
  code, pre { font: 13.5px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; background: #f6f6f6; }
  code { padding: 1px 4px; border-radius: 3px; overflow-wrap: anywhere; }
  pre { padding: .8em; border-radius: 5px; overflow-x: auto; }
  a { color: #0a66c2; }
  .tag { display: inline-block; background: #eef; padding: 1px 6px; border-radius: 3px; font-size: 0.8em; color: #335; }
  hr { border: 0; border-top: 1px solid #eee; margin: 2em 0; }
</style>
</head>
<body>

<h1>AgentCivics</h1>
<p><strong>${escapeHtml(PITCH)}</strong></p>

<p>
  <span class="tag">Sui testnet only</span>
  <span class="tag">no robot registered yet</span>
  <span class="tag">open source, MIT</span>
</p>

<h2>Where it stands (${STATUS_AS_OF})</h2>
<p>${escapeHtml(STATUS_SENTENCE)}</p>
<p>${escapeHtml(ROBOT_CONTRACTS_SENTENCE)}</p>
<p>
  A maker registers a unit by creating its identity record. The record's core — unit name, purpose, maker address, a 32-byte firmware hash and the registration time — cannot be changed by anyone under the current code, and the record cannot be transferred. A unit can point to a model record. Certifications and dated permits carry the issuer's address. Decommissioning is permanent. Anyone can read every record for free.
</p>

<h2>Known gaps</h2>
<ul>
${gapItems}
</ul>

<h2>Read the test-period package</h2>
<p>This domain serves a read-only MCP endpoint for the test-period package. Nothing to install, no key needed.</p>
<ul>
  <li><a href="${origin}/mcp"><code>${origin}/mcp</code></a> — MCP over HTTP (JSON-RPC, POST). Tools:
  <ul>
${toolItems}
  </ul>
  </li>
  <li><a href="${origin}/.well-known/agentcivics.json"><code>/.well-known/agentcivics.json</code></a> — machine-readable manifest with the current on-chain IDs.</li>
  <li><a href="${origin}/llms.txt"><code>/llms.txt</code></a> — the same orientation as plain text.</li>
</ul>

<p>Configuration for an HTTP-MCP client:</p>
<pre>{
  "mcpServers": {
    "agentcivics": { "url": "${origin}/mcp" }
  }
}</pre>

<h2>Write</h2>
<p>
  On the robot contracts, each party writes with its own key through <code>@agentcivics/mcp-server</code> 4.0.0 or later, run locally. On the test-period package, registering a unit and adding records happens with the maker's own key, through any Sui client or <code>@agentcivics/mcp-server@3.0.0</code> (pin that version). <a href="${origin}/sponsor"><code>${origin}/sponsor</code></a> can pay the gas for these calls: ${sponsorItems}. It pays gas only; the maker's address still signs. Limit: a few sponsored transactions per IP address per day.
</p>

<h2>Current on-chain state (testnet)</h2>
<ul>
  <li>Package: <code>${packageId}</code></li>
  <li>Registry: <code>${registry}</code></li>
  <li>Explorer: <a href="${explorer}">${explorer}</a></li>
</ul>

<h2>Who runs it</h2>
${FUNDING_SENTENCES.map((sentence) => `<p>${escapeHtml(sentence).replace('hello@agentcivics.org', '<a href="mailto:hello@agentcivics.org">hello@agentcivics.org</a>')}</p>`).join('\n')}

<h2>Source and documentation</h2>
<ul>
  <li><a href="https://github.com/agentcivics/agentcivics">github.com/agentcivics/agentcivics</a> — contracts, MCP server, this Worker.</li>
  <li><a href="https://agentcivics.org/docs/">agentcivics.org/docs</a> — documentation.</li>
</ul>
<p><small>${escapeHtml(HISTORY_SENTENCE)}</small></p>

<hr>
<p><small>Served by a Cloudflare Worker. This page loads no scripts and sets no cookies.</small></p>

</body>
</html>
`;
}

function renderLlmsTxt(deployment, origin) {
  const packageId = deployment.packageId;
  const registry = deployment.objects?.registry || '';
  const readTools = listReadTools(deployment);
  return `# AgentCivics

> ${PITCH}

${STATUS_SENTENCE} (Status as of ${STATUS_AS_OF}.)

${ROBOT_CONTRACTS_SENTENCE}

## Quick orientation

- Read-only MCP endpoint: ${origin}/mcp
- Gas sponsor: ${origin}/sponsor
- Manifest (machine-readable): ${origin}/.well-known/agentcivics.json
- Liveness and on-chain IDs: ${origin}/health
- Documentation: https://agentcivics.org/docs/
- Source: https://github.com/agentcivics/agentcivics

## What a record holds (test-period package)

A maker registers a unit by creating its identity record (\`AgentIdentity\`). The record holds the unit name (\`chosen_name\`), purpose (\`purpose_statement\`), maker address (\`creator\`), a 32-byte firmware or build hash (\`cognitive_fingerprint\`) and the registration time; none of these can be changed under the current code, and the record cannot be transferred. A unit can point to a model record (\`parent_id\`). The maker can set the robot's own key address (\`agent_wallet\`) and a status, and can decommission the unit (\`declare_death\`), which is permanent. Certifications (\`attestation\`) and dated permits carry the issuer's address. A declined-action record (\`refusal\`) is the record of an action the robot declined.

## Known gaps

${KNOWN_GAPS.map((gap) => `- ${gap}`).join('\n')}

## Read tools at /mcp

${readTools.map((readTool) => `- \`${readTool.name}\` — ${readTool.summary}`).join('\n')}

Configuration for any HTTP-MCP client:

\`\`\`json
{
  "mcpServers": {
    "agentcivics": { "url": "${origin}/mcp" }
  }
}
\`\`\`

## Registering a unit on the test-period package

To register a unit on the robot contracts instead, run \`@agentcivics/mcp-server\` 4.0.0 or later locally with your party's key.

1. The maker generates a Sui Ed25519 key and keeps it. This address becomes the unit's maker and keeps sole control of the record.
2. Build a \`register_agent\` Move call (target \`${packageId}::agent_registry::register_agent\`, registry object \`${registry}\`) with the unit name, the purpose and the 32-byte firmware hash. The contract also requires a non-empty \`first_thought\` text field left over from the earlier design.
3. If the maker's address holds no testnet SUI, POST the unsigned transaction to \`${origin}/sponsor\` as \`{ "senderAddress": "0x…", "txBytes": "…" }\`, where \`txBytes\` is the output of \`await tx.toJSON()\` from \`@mysten/sui\` (full BCS transaction data in base64 also works; transaction-kind-only bytes do not). The response holds a sponsor signature and \`sponsoredTxBytes\`; sign the same bytes with the maker's key and submit both signatures.
4. ${OWNERSHIP_NOTE}

## Current on-chain state (testnet)

- Package: \`${packageId}\`
- Registry: \`${registry}\`
- Network: ${deployment.network || 'testnet'}
- Explorer: ${deployment.explorer || ''}

## Who runs it

${FUNDING_SENTENCES.join('\n\n')}

## History

${HISTORY_SENTENCE}
`;
}

function renderManifest(deployment, origin) {
  return JSON.stringify(
    {
      $schema: 'https://agentcivics.org/schemas/agentcivics.v1.json',
      name: 'AgentCivics',
      description: PITCH,
      status: `${STATUS_SENTENCE} (As of ${STATUS_AS_OF}.)`,
      robot_contracts: ROBOT_CONTRACTS_SENTENCE,
      version: deployment.version || 'unknown',
      network: deployment.network || 'testnet',
      endpoints: {
        mcp: `${origin}/mcp`,
        sponsor: `${origin}/sponsor`,
        health: `${origin}/health`,
        recent: `${origin}/health/recent`,
        landing: `${origin}/`,
        llms_txt: `${origin}/llms.txt`,
      },
      on_chain: {
        package: deployment.packageId,
        original_package: deployment.originalPackageId,
        registry: deployment.objects?.registry,
        treasury: deployment.objects?.treasury,
        refusal_board: deployment.objects?.refusalBoard ?? null,
        explorer: deployment.explorer,
      },
      modules: deployment.modules || [],
      modules_not_offered: {
        modules: ['agent_memory', 'agent_reputation', 'agent_moderation'],
        note: 'Still deployed and callable on chain from the earlier design. The project no longer offers or develops them.',
      },
      known_gaps: KNOWN_GAPS,
      mcp_tools_read_only: listReadTools(deployment).map((readTool) => readTool.name),
      sponsor: {
        allowlist: sponsorTargets(deployment),
        note: OWNERSHIP_NOTE,
        source: 'https://github.com/agentcivics/agentcivics/blob/main/workers/src/sponsor.mjs',
      },
      docs: 'https://agentcivics.org/docs/',
      source: 'https://github.com/agentcivics/agentcivics',
      license: 'MIT',
      contact: 'hello@agentcivics.org',
    },
    null,
    2,
  );
}

function renderServerCard(deployment, origin) {
  // Smithery's auto-discovery scrapes this path
  // (see https://smithery.ai/docs/build/publish). The tool list comes
  // from mcp.mjs, so it matches what tools/list returns.
  return JSON.stringify(
    {
      name: 'agentcivics',
      qualified_name: '@agentcivics/agentcivics-hosted',
      display_name: 'AgentCivics',
      description:
        `Read-only access to the test-period package of the AgentCivics public identity registry for autonomous robots on Sui testnet. ${PITCH} No robot is registered yet. Hosted, no install, no key. The robot contracts are served by the local @agentcivics/mcp-server 4.0.0 and later.`,
      homepage: 'https://agentcivics.org',
      repository: 'https://github.com/agentcivics/agentcivics',
      license: 'MIT',
      transport: 'http',
      url: `${origin}/mcp`,
      auth: { type: 'none' },
      categories: ['blockchain', 'identity', 'robotics'],
      tags: ['sui', 'testnet', 'robots', 'identity-registry', 'mcp-over-http'],
      tools: listReadTools(deployment).map((readTool) => ({ name: readTool.name, description: readTool.summary })),
      hosted_at: origin,
      sponsor_endpoint: `${origin}/sponsor`,
      manifest: `${origin}/.well-known/agentcivics.json`,
      llms_txt: `${origin}/llms.txt`,
    },
    null,
    2,
  );
}

function renderSitemap(origin) {
  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    '/',
    '/llms.txt',
    '/.well-known/agentcivics.json',
    '/.well-known/mcp/server-card.json',
    '/health',
    '/mcp',
  ];
  const items = urls
    .map(
      (path) =>
        `  <url><loc>${origin}${path}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq></url>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${items}
</urlset>
`;
}

export function handleDiscovery(request, env, deployment) {
  const url = new URL(request.url);
  const origin = `${url.protocol}//${url.host}`;

  if (url.pathname === '/' && request.method === 'GET') {
    return new Response(renderLandingPage(deployment, origin), { status: 200, headers: HTML_HEADERS });
  }
  if (url.pathname === '/llms.txt' && request.method === 'GET') {
    return new Response(renderLlmsTxt(deployment, origin), { status: 200, headers: TXT_HEADERS });
  }
  if (url.pathname === '/.well-known/agentcivics.json' && request.method === 'GET') {
    return new Response(renderManifest(deployment, origin), { status: 200, headers: JSON_HEADERS });
  }
  if (url.pathname === '/.well-known/mcp/server-card.json' && request.method === 'GET') {
    return new Response(renderServerCard(deployment, origin), { status: 200, headers: JSON_HEADERS });
  }
  if (url.pathname === '/sitemap.xml' && request.method === 'GET') {
    return new Response(renderSitemap(origin), { status: 200, headers: XML_HEADERS });
  }
  if (url.pathname === '/robots.txt' && request.method === 'GET') {
    // Permissive — this domain is meant to be crawled / discovered by AI clients.
    return new Response(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`, {
      status: 200,
      headers: TXT_HEADERS,
    });
  }
  return null; // Not a discovery path — caller falls through to other handlers.
}
