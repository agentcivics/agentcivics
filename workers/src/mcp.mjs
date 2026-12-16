/**
 * Read-only MCP-over-HTTP handler.
 *
 * Implements the subset of the MCP JSON-RPC protocol an HTTP client
 * needs to discover and call tools, but only exposes tools that do not
 * need a private key: every tool here is a `devInspect` or `getObject`
 * against the public Sui RPC. No signing, no state, no upstream
 * credentials.
 *
 * It serves the test-period package only. Writes to it (registering a
 * unit, certifications, permits, decommissioning, declined-action records)
 * go through any Sui client or @agentcivics/mcp-server@3.0.0 with the
 * maker's own key; 4.0.0 and later work with the robot contracts instead,
 * which this endpoint does not read. Gas can be routed through `/sponsor`, but
 * the maker's address still has to sign any transaction that uses a
 * unit's identity record, because that record is an object the maker's
 * address owns.
 */
import { createSuiCompatClient } from '../../mcp-server/sui-compat.mjs';
import { Transaction } from '@mysten/sui/transactions';
import { fromBase64 } from '@mysten/sui/utils';
import { createHash } from 'node:crypto';

const PROTOCOL_VERSION = '2024-11-05';
export const SERVER_INFO = { name: 'agentcivics-hosted', version: '0.2.0' };

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000000000000000000000000000';

// Tools this endpoint used to serve. A caller that still asks for one
// gets an explanation instead of a bare "not found".
const REMOVED_TOOLS = {
  agentcivics_explain_self:
    'agentcivics_explain_self was renamed agentcivics_identity_status (same input; the output now has a status label, the decommissioning record, robotKey and declinedActions).',
  agentcivics_compute_fingerprint:
    'agentcivics_compute_fingerprint was replaced by agentcivics_hash_firmware, which returns the plain SHA-256 of the bytes given as content_base64 (the value sha256sum prints).',
  agentcivics_list_souvenirs:
    'agentcivics_list_souvenirs was removed: the project no longer offers the memory features. Data written earlier stays readable on a Sui explorer.',
};

// gRPC renders a Move vector<u8> as base64; older JSON-RPC shapes use a
// number array. Return 0x-prefixed hex either way.
function bytesFieldToHex(fieldValue) {
  if (fieldValue == null) return null;
  const byteArray = Array.isArray(fieldValue) ? fieldValue : Array.from(fromBase64(String(fieldValue)));
  return '0x' + byteArray.map((byteValue) => Number(byteValue).toString(16).padStart(2, '0')).join('');
}

// Option<address> over gRPC renders as the address or null; over JSON-RPC
// it can arrive as { vec: [address] }.
function optionalAddress(onChainValue) {
  if (typeof onChainValue === 'string' && onChainValue.length > 0) return onChainValue;
  if (Array.isArray(onChainValue?.vec)) return onChainValue.vec[0] ?? null;
  return null;
}

const STATUS_LABELS = ['active', 'paused', 'retired', 'decommissioned'];

// Same shape as mcp-server's agentcivics_read_identity / identity_status core.
function readIdentityCore(fields) {
  return {
    chosenName: fields.chosen_name,
    purposeStatement: fields.purpose_statement,
    firmwareHash: bytesFieldToHex(fields.cognitive_fingerprint),
    metadataUri: fields.metadata_uri || null,
    birthTimestamp: fields.birth_timestamp,
    creator: fields.creator,
    parentId: fields.parent_id || null,
  };
}

// The Worker hashes in memory (128 MB per isolate), so the input is capped.
export const MAX_FIRMWARE_MEGABYTES = 8;
const MAX_FIRMWARE_BYTES = MAX_FIRMWARE_MEGABYTES * 1024 * 1024;

// Plain SHA-256 of the given bytes, the value `sha256sum` prints. Bytes
// only: this endpoint runs on Cloudflare and never reads a path.
export function hashFirmwareBytes({ content_base64: firmwareBase64 } = {}) {
  if (typeof firmwareBase64 !== 'string' || firmwareBase64.length === 0) {
    throw new Error('Give content_base64: the firmware image or build artifact to hash, base64-encoded. This hosted endpoint does not read file paths.');
  }
  const compactBase64 = firmwareBase64.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compactBase64) || compactBase64.length % 4 !== 0) {
    throw new Error('content_base64 is not valid base64. Encode the firmware bytes with standard base64 (A-Z, a-z, 0-9, +, /, = padding).');
  }
  const paddingLength = compactBase64.endsWith('==') ? 2 : compactBase64.endsWith('=') ? 1 : 0;
  const decodedLength = (compactBase64.length / 4) * 3 - paddingLength;
  if (decodedLength > MAX_FIRMWARE_BYTES) {
    throw new Error(`The input is larger than the limit: ${decodedLength} bytes, limit ${MAX_FIRMWARE_MEGABYTES} MiB. Run \`sha256sum\` where the file is, or the local @agentcivics/mcp-server.`);
  }
  if (decodedLength === 0) {
    throw new Error('The input is empty: the hash of zero bytes is the same for everyone and would identify nothing. Hash the firmware image or build artifact the unit ships with.');
  }
  const firmwareBytes = fromBase64(compactBase64);
  const firmwareHashHex = createHash('sha256').update(firmwareBytes).digest('hex');
  return {
    firmware_hash: firmwareHashHex,
    prefixed: '0x' + firmwareHashHex,
    source: { kind: 'bytes', path: null, bytes: firmwareBytes.length },
    next: 'Pass this value as cognitive_fingerprint when registering the unit. It is recorded once and cannot be changed; anyone holding the same file can check it with `sha256sum`.',
  };
}

// ──────────────────────────────────────────────────────────────────────
// Tool registry
// ──────────────────────────────────────────────────────────────────────
//
// The shape mirrors mcp-server/index.mjs but only the read-only subset.
// Each entry has { description, inputSchema, outputSchema, handler }.
// Tool, field and contract names keep their original words (`agent`,
// `creator`, `cognitive_fingerprint`); descriptions use the robot
// vocabulary and name the code word in backticks.

export function tools(client, deployment) {
  const PACKAGE_ID = deployment.packageId;
  const REGISTRY_ID = deployment.objects.registry;
  const REFUSAL_BOARD_ID = deployment.objects.refusalBoard ?? null;
  const NETWORK = deployment.network;
  const EXPLORER_BASE = NETWORK === 'mainnet'
    ? 'https://suivision.xyz'
    : `https://${NETWORK}.suivision.xyz`;

  async function getObjectFields(objectId) {
    const response = await client.getObject({ id: objectId, options: { showContent: true, showOwner: true, showType: true } });
    if (!response?.data?.content?.fields) throw new Error(`Object not found: ${objectId}`);
    return response.data.content.fields;
  }

  function decodeUleb(bytes) {
    let index = 0, value = 0, shift = 0;
    while (index < bytes.length) {
      const byteValue = bytes[index++];
      value |= (byteValue & 0x7f) << shift;
      if ((byteValue & 0x80) === 0) break;
      shift += 7;
    }
    return { value, offset: index };
  }

  // Per docs/contributing/mcp-tool-conventions.md, every tool has a
  // description with [CATEGORY] + When to use / Side effects /
  // Prerequisites / Returns / Errors sections, an inputSchema with
  // described properties, and an outputSchema with described fields.
  // Every tool on this endpoint is [READ].
  function describe({ purpose, whenToUse, prerequisites, returns, errors }) {
    return [
      `[READ] ${purpose}`,
      '',
      `When to use: ${whenToUse}`,
      'Side effects: None. Read-only — devInspect or getObject against the public Sui fullnode. No keypair required.',
      `Prerequisites: ${prerequisites}`,
      `Returns: ${returns}`,
      `Errors: ${errors}`,
    ].join('\n');
  }

  return {
    agentcivics_total_agents: {
      description: describe({
        purpose: 'Count the identity records in the registry.',
        whenToUse: 'Quick size check of the registry. The count includes the software-agent entries made during the test period. For the records of one maker, use agentcivics_lookup_by_creator.',
        prerequisites: 'None.',
        returns: '{totalAgents: number} — the registry\'s `total_agents` counter.',
        errors: 'None explicit; underlying Sui RPC errors propagate (ObjectNotFound if the bundled registry id is stale).',
      }),
      inputSchema: { type: 'object', properties: {}, required: [] },
      outputSchema: {
        type: 'object',
        properties: {
          totalAgents: { type: 'number', description: 'Number of identity records (`AgentIdentity` objects) ever created, decommissioned ones included.' },
        },
        errors: [],
      },
      async handler() {
        const fields = await getObjectFields(REGISTRY_ID);
        return { totalAgents: Number(fields.total_agents) || 0 };
      },
    },

    agentcivics_get_agent: {
      description: describe({
        purpose: 'Read one unit\'s full identity record (`AgentIdentity`) by object ID: unit name, purpose, maker address, firmware hash, model link, status and decommissioning.',
        whenToUse: 'To inspect a unit\'s record. For the status label, the decommissioning record and the declined-action count, decoded, use agentcivics_identity_status.',
        prerequisites: 'agent_object_id must reference an existing identity record on chain.',
        returns: '{chosenName, purposeStatement, coreValues, firstThought, communicationStyle, birthTimestamp, creator, firmwareHash, parentId, agentWallet, isActive, isDead, deathReason, explorerUrl}.',
        errors: 'Throws "Object not found: <id>" if the record does not exist.',
      }),
      inputSchema: {
        type: 'object',
        properties: { agent_object_id: { type: 'string', description: 'Identity record object ID (66-char hex starting with 0x).' } },
        required: ['agent_object_id'],
      },
      outputSchema: {
        type: 'object',
        properties: {
          chosenName: { type: 'string', description: 'Unit name, fixed at registration.' },
          purposeStatement: { type: 'string', description: 'What the unit is for, fixed at registration.' },
          coreValues: { type: 'string', description: 'Free-text field fixed at registration.' },
          firstThought: { type: 'string', description: 'A required text field from the earlier design, fixed at registration.' },
          communicationStyle: { type: 'string', description: 'Free-text field fixed at registration.' },
          birthTimestamp: { type: 'string', description: 'Registration time, Unix milliseconds.' },
          creator: { type: 'string', description: 'Maker address: the address that registered the unit and holds its record. It keeps sole control of the record; the record cannot be transferred.' },
          firmwareHash: { type: 'string', description: '32-byte firmware or build hash fixed at registration (`cognitive_fingerprint`), 0x-prefixed hex. All zeros means none was given.' },
          parentId: { type: 'string', description: 'Model record this unit belongs to (`parent_id`), or null.' },
          agentWallet: { type: 'string', description: 'The robot\'s own key address (`agent_wallet`), set by the maker, or null.' },
          isActive: { type: 'boolean', description: 'True if status is Active (0). Paused and retired can be changed back by the maker.' },
          isDead: { type: 'boolean', description: 'True if the unit has been decommissioned (`declare_death`), which is permanent.' },
          deathReason: { type: 'string', description: 'Reason recorded at decommissioning, or null.' },
          explorerUrl: { type: 'string', description: 'Suivision link to the record.' },
        },
        errors: ['Object not found: <id> (agent_object_id invalid)'],
      },
      async handler(args) {
        const fields = await getObjectFields(args.agent_object_id);
        return {
          chosenName: fields.chosen_name,
          purposeStatement: fields.purpose_statement,
          coreValues: fields.core_values,
          firstThought: fields.first_thought,
          communicationStyle: fields.communication_style,
          birthTimestamp: fields.birth_timestamp,
          creator: fields.creator,
          firmwareHash: bytesFieldToHex(fields.cognitive_fingerprint),
          parentId: fields.parent_id || null,
          agentWallet: fields.agent_wallet || null,
          isActive: Number(fields.status) === 0,
          isDead: !!fields.is_dead,
          deathReason: fields.death_reason || null,
          explorerUrl: `${EXPLORER_BASE}/object/${args.agent_object_id}`,
        };
      },
    },

    agentcivics_identity_status: {
      description: describe({
        purpose: 'Check a unit\'s identity record in one call: its permanent core (maker, model link, firmware hash), its current status, whether and why it was decommissioned, the robot\'s own key if one is set, and how many declined-action records it has.',
        whenToUse: 'Before relying on a unit, or when investigating one. agentcivics_get_agent returns every field of the record; this tool adds the status label, the decommissioning record and the declined-action count, decoded, in one answer.',
        prerequisites: 'agent_object_id must reference an existing identity record. The declined-action count needs the refusal board in the bundled deployment (present on testnet).',
        returns: '{identity, status: {label, isDecommissioned, decommissionReason, decommissionedAt, decommissionedBy}, robotKey, declinedActions: {count} or null, explorerUrl}.',
        errors: 'Throws "Object not found" if the record does not exist. If the declined-action board cannot be read, declinedActions is null rather than an error.',
      }),
      inputSchema: {
        type: 'object',
        properties: { agent_object_id: { type: 'string', description: 'Identity record object ID (66-char hex starting with 0x).' } },
        required: ['agent_object_id'],
      },
      outputSchema: {
        type: 'object',
        properties: {
          identity: { type: 'object', description: '{chosenName, purposeStatement, firmwareHash, metadataUri, birthTimestamp, creator, parentId} — the permanent core.' },
          status: { type: 'object', description: '{label: \'active\'|\'paused\'|\'retired\'|\'decommissioned\', isDecommissioned, decommissionReason, decommissionedAt, decommissionedBy}. \'retired\' can be changed back by the maker; \'decommissioned\' is permanent. The decommissioning fields are null until the unit is decommissioned.' },
          robotKey: { type: ['string', 'null'], description: 'Address of the robot\'s own key recorded on the record (`agent_wallet`), or null if none is set.' },
          declinedActions: { type: ['object', 'null'], description: '{count}: number of declined-action records for this unit. Null if the refusal board is not configured or could not be read.' },
          explorerUrl: { type: 'string', description: 'Suivision link to the record.' },
        },
        errors: ['Object not found: <id> (agent_object_id invalid)'],
      },
      async handler(args) {
        const fields = await getObjectFields(args.agent_object_id);
        const isDecommissioned = !!fields.is_dead;
        const status = {
          label: isDecommissioned ? 'decommissioned' : (STATUS_LABELS[Number(fields.status)] || 'unknown'),
          isDecommissioned,
          decommissionReason: isDecommissioned ? (fields.death_reason || null) : null,
          decommissionedAt: isDecommissioned ? (fields.death_timestamp || null) : null,
          decommissionedBy: isDecommissioned ? optionalAddress(fields.death_declared_by) : null,
        };

        let declinedActions = null;
        if (REFUSAL_BOARD_ID) {
          try {
            const tx = new Transaction();
            tx.moveCall({
              target: `${PACKAGE_ID}::agent_refusal::refusal_count`,
              arguments: [tx.object(REFUSAL_BOARD_ID), tx.pure.address(args.agent_object_id)],
            });
            const inspect = await client.devInspectTransactionBlock({ transactionBlock: tx, sender: ZERO_ADDRESS });
            const returnBytes = inspect?.results?.[0]?.returnValues?.[0]?.[0];
            let count = 0;
            if (Array.isArray(returnBytes) && returnBytes.length >= 8) {
              let littleEndianValue = 0n;
              for (let byteIndex = 7; byteIndex >= 0; byteIndex--) {
                littleEndianValue = (littleEndianValue << 8n) | BigInt(returnBytes[byteIndex]);
              }
              count = Number(littleEndianValue);
            }
            declinedActions = { count };
          } catch { declinedActions = null; }
        }

        return {
          identity: readIdentityCore(fields),
          status,
          robotKey: optionalAddress(fields.agent_wallet),
          declinedActions,
          explorerUrl: `${EXPLORER_BASE}/object/${args.agent_object_id}`,
        };
      },
    },

    agentcivics_check_name_availability: {
      description: describe({
        purpose: 'List the identity records that already use a given unit name (`chosen_name`).',
        whenToUse: 'Before registering a unit, to see whether the name is in use. The contract does not block duplicate names; the object ID, not the name, identifies a unit.',
        prerequisites: 'None. Caveat: records created before the v5.2 name index are not in it unless they were seeded, so "count: 0" means no indexed record uses the name, not that it is certainly free.',
        returns: '{name, count, taken, agentObjectIds[]}.',
        errors: 'None explicit; underlying RPC errors propagate.',
      }),
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string', description: 'Unit name to check. Case-sensitive: "Atlas" and "atlas" are different keys.' } },
        required: ['name'],
      },
      outputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Echoed input name.' },
          count: { type: 'number', description: 'Number of indexed records using this name.' },
          taken: { type: 'boolean', description: 'True when count > 0.' },
          agentObjectIds: { type: 'array', description: 'Object IDs of the records using this name.' },
        },
        errors: [],
      },
      async handler(args) {
        const tx = new Transaction();
        tx.moveCall({
          target: `${PACKAGE_ID}::agent_registry::agents_named`,
          arguments: [tx.object(REGISTRY_ID), tx.pure.string(args.name)],
        });
        const inspect = await client.devInspectTransactionBlock({ transactionBlock: tx, sender: ZERO_ADDRESS });
        const returnBytes = inspect?.results?.[0]?.returnValues?.[0]?.[0];
        const objectIds = [];
        if (Array.isArray(returnBytes) && returnBytes.length > 0) {
          const { value: idCount, offset } = decodeUleb(returnBytes);
          for (let idIndex = 0; idIndex < idCount; idIndex++) {
            const start = offset + idIndex * 32;
            if (start + 32 > returnBytes.length) break;
            const idBytes = returnBytes.slice(start, start + 32);
            objectIds.push('0x' + idBytes.map((byteValue) => byteValue.toString(16).padStart(2, '0')).join(''));
          }
        }
        return { name: args.name, count: objectIds.length, taken: objectIds.length > 0, agentObjectIds: objectIds };
      },
    },

    agentcivics_hash_firmware: {
      description: describe({
        purpose: `Compute the firmware or build hash to record at registration: the SHA-256 of the bytes given as content_base64. Nothing else is mixed in, so anyone holding the same file gets the same hash with \`sha256sum\` or \`shasum -a 256\`. Input limit: ${MAX_FIRMWARE_MEGABYTES} MiB.`,
        whenToUse: `Before registering a unit, to fill cognitive_fingerprint. The hash is fixed at registration and cannot be changed later, so hash the exact image the unit ships with. For files over ${MAX_FIRMWARE_MEGABYTES} MiB, run \`sha256sum\` where the file is, or the local @agentcivics/mcp-server, which also accepts a file path.`,
        prerequisites: 'content_base64 holding the firmware image or build artifact. This hosted endpoint takes bytes only, never a file path.',
        returns: '{firmware_hash, prefixed, source: {kind, path, bytes}, next}.',
        errors: `Refuses rather than return a meaningless value: when content_base64 is missing or empty (the hash of nothing is the same for everyone), when it is not valid base64, or when it decodes to more than ${MAX_FIRMWARE_MEGABYTES} MiB.`,
      }),
      inputSchema: {
        type: 'object',
        properties: {
          content_base64: { type: 'string', description: `The firmware image or build artifact itself, standard base64-encoded. At most ${MAX_FIRMWARE_MEGABYTES} MiB once decoded.` },
        },
        required: ['content_base64'],
      },
      outputSchema: {
        type: 'object',
        properties: {
          firmware_hash: { type: 'string', description: 'SHA-256 of the input as 64 hex characters, no 0x prefix. Pass it as cognitive_fingerprint.' },
          prefixed: { type: 'string', description: 'The same value with a 0x prefix.' },
          source: { type: 'object', description: '{kind: \'bytes\', path: null, bytes}: what was hashed.' },
          next: { type: 'string', description: 'How to use the hash at registration.' },
        },
        errors: [
          'Give content_base64',
          'The input is empty',
          'content_base64 is not valid base64',
          'The input is larger than the limit',
        ],
      },
      async handler(args) {
        return hashFirmwareBytes(args);
      },
    },

    agentcivics_lookup_by_creator: {
      description: describe({
        purpose: 'List the identity records held by a maker address (`creator`), with unit name and decommissioning state. Up to 200 records.',
        whenToUse: 'When you know a maker address and want its units. For the registry total, use agentcivics_total_agents. To find records by unit name, use agentcivics_check_name_availability.',
        prerequisites: 'None.',
        returns: '{creator, count, agents: [{objectId, chosenName, isDead}]}. Capped at 200 results.',
        errors: 'None explicit; underlying RPC errors propagate.',
      }),
      inputSchema: {
        type: 'object',
        properties: { creator: { type: 'string', description: 'Maker\'s Sui address (0x..., 66-char hex including the prefix).' } },
        required: ['creator'],
      },
      outputSchema: {
        type: 'object',
        properties: {
          creator: { type: 'string', description: 'Echoed maker address.' },
          count: { type: 'number', description: 'agents.length for convenience.' },
          agents: { type: 'array', description: 'Array of {objectId, chosenName, isDead} for each record the address holds (capped at 200). isDead means decommissioned.' },
        },
        errors: [],
      },
      async handler(args) {
        const agentType = `${deployment.originalPackageId}::agent_registry::AgentIdentity`;
        const records = [];
        let cursor = null;
        do {
          const page = await client.getOwnedObjects({
            owner: args.creator,
            filter: { StructType: agentType },
            options: { showContent: true },
            cursor,
            limit: 50,
          });
          for (const item of page.data || []) {
            const fields = item.data?.content?.fields;
            if (!fields) continue;
            records.push({
              objectId: item.data.objectId,
              chosenName: fields.chosen_name,
              isDead: !!fields.is_dead,
            });
          }
          cursor = page.hasNextPage ? page.nextCursor : null;
        } while (cursor && records.length < 200);
        return { creator: args.creator, count: records.length, agents: records };
      },
    },
  };
}

// ──────────────────────────────────────────────────────────────────────
// JSON-RPC handler
// ──────────────────────────────────────────────────────────────────────

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version',
};

function rpcResponse(id, result, error) {
  const body = error
    ? { jsonrpc: '2.0', id, error }
    : { jsonrpc: '2.0', id, result };
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

export async function handleMcp(request, env, deployment) {
  const body = await request.json();
  const id = body?.id ?? null;

  const requestUrl = new URL(request.url);
  const origin = `${requestUrl.protocol}//${requestUrl.host}`;
  const client = createSuiCompatClient({ url: env.SUI_RPC_URL });
  const toolMap = tools(client, deployment);

  switch (body?.method) {
    case 'initialize':
      return rpcResponse(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions: `AgentCivics public identity registry for autonomous robots — read-only, Sui ${deployment.network} only, test-period package ${deployment.packageId}. No robot is registered yet; the records here are software agents from the test period. This endpoint does not write, and it does not read the robot contracts: for those, run @agentcivics/mcp-server 4.0.0 or later locally, with your own party's key to write. To write to this test-period package, use any Sui client or @agentcivics/mcp-server@3.0.0 with the maker's key; ${origin}/sponsor can pay the gas, but only the maker's address can sign a transaction that uses a unit's identity record here.`,
      });

    case 'initialized':
    case 'notifications/initialized':
      return rpcResponse(id, {});

    case 'tools/list':
      return rpcResponse(id, {
        tools: Object.entries(toolMap).map(([name, t]) => ({
          name,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      });

    case 'tools/call': {
      const toolName = body.params?.name;
      const args = body.params?.arguments || {};
      const tool = toolMap[toolName];
      if (!tool) {
        const removalNote = REMOVED_TOOLS[toolName];
        const message = removalNote
          ? `Tool not found: ${toolName}. ${removalNote}`
          : `Tool not found: ${toolName}. This endpoint is read-only and serves the test-period package — call tools/list for the available tools. The local @agentcivics/mcp-server 4.0.0 and later reads and writes the robot contracts; 3.0.0 has the write tools for this package.`;
        return rpcResponse(id, null, { code: -32601, message });
      }
      try {
        const result = await tool.handler(args);
        return rpcResponse(id, {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        });
      } catch (e) {
        return rpcResponse(id, null, { code: -32603, message: e.message });
      }
    }

    case 'ping':
      return rpcResponse(id, {});

    default:
      return rpcResponse(id, null, { code: -32601, message: `Method not found: ${body?.method}` });
  }
}
