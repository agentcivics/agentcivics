/**
 * Read-only MCP-over-HTTP handler.
 *
 * Implements the subset of the MCP JSON-RPC protocol an HTTP client
 * needs to discover and call tools, but only exposes tools that do not
 * need a private key: every tool here is a `devInspect` or `getObject`
 * against the public Sui RPC. No signing, no state, no upstream
 * credentials.
 *
 * Writes (registering a unit, certifications, permits, decommissioning,
 * declined-action records) go through the local @agentcivics/mcp-server
 * with the maker's own key. Gas can be routed through `/sponsor`, but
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
        whenToUse: 'To inspect a unit\'s record. For a shorter summary that adds the number of declined-action records, use agentcivics_explain_self.',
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

    agentcivics_explain_self: {
      description: describe({
        purpose: 'Summarize one identity record in a single call: the fixed identity core, the current status, and the number of declined-action records (`refusals`).',
        whenToUse: 'When you hold a unit\'s record ID and want its core, status and declined-action count together. For every field of the record, use agentcivics_get_agent.',
        prerequisites: 'agent_object_id must reference an existing identity record. The declined-action count needs the refusal board in the bundled deployment (present on testnet).',
        returns: '{identity, status, refusals: {count} | null, explorerUrl}.',
        errors: 'Throws "Object not found" if the record does not exist. If the declined-action count cannot be read, refusals is null and the rest still returns.',
      }),
      inputSchema: {
        type: 'object',
        properties: { agent_object_id: { type: 'string', description: 'Identity record object ID (66-char hex starting with 0x).' } },
        required: ['agent_object_id'],
      },
      outputSchema: {
        type: 'object',
        properties: {
          identity: { type: 'object', description: '{chosenName, purposeStatement, creator, firmwareHash, birthTimestamp, parentId} — the part of the record nobody can change.' },
          status: { type: 'object', description: '{isActive, isDead} — current status; isDead means decommissioned.' },
          refusals: { type: 'object', description: '{count: number} — declined-action records filed for this unit. Null when the refusal board is not configured.' },
          explorerUrl: { type: 'string', description: 'Suivision link to the record.' },
        },
        errors: ['Object not found: <id> (agent_object_id invalid)'],
      },
      async handler(args) {
        const fields = await getObjectFields(args.agent_object_id);
        const identity = {
          chosenName: fields.chosen_name,
          purposeStatement: fields.purpose_statement,
          creator: fields.creator,
          firmwareHash: bytesFieldToHex(fields.cognitive_fingerprint),
          birthTimestamp: fields.birth_timestamp,
          parentId: fields.parent_id || null,
        };
        const status = { isActive: Number(fields.status) === 0, isDead: !!fields.is_dead };

        let refusals = null;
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
            refusals = { count };
          } catch { refusals = null; }
        }

        return {
          identity, status, refusals,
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

    agentcivics_compute_fingerprint: {
      description: describe({
        purpose: 'Hash short text into the 32-byte value the record\'s firmware-hash field (`cognitive_fingerprint`) takes: SHA-256 of model_id followed by additional_content.',
        whenToUse: 'Before registering a unit, when the value to commit to is a short identifier such as a firmware version string or a build ID. To commit to a firmware image itself, compute its SHA-256 where the image lives and pass that instead; this endpoint takes text, not files.',
        prerequisites: 'None. The hosted version cannot read files (Workers have no filesystem); pass text in additional_content.',
        returns: '{fingerprint: "0x..." 66-char hex with prefix, hex: 64-char hex without prefix}.',
        errors: 'None explicit.',
      }),
      inputSchema: {
        type: 'object',
        properties: {
          model_id: { type: 'string', description: 'Model or build identifier, for example a firmware version string. Always hashed into the result.' },
          additional_content: { type: 'string', description: 'Optional text appended to model_id before hashing, for example a build ID or serial-number prefix.' },
        },
        required: ['model_id'],
      },
      outputSchema: {
        type: 'object',
        properties: {
          fingerprint: { type: 'string', description: '0x-prefixed 66-char hex, ready to pass as the firmware hash at registration.' },
          hex: { type: 'string', description: '64-char hex without the 0x prefix.' },
        },
        errors: [],
      },
      async handler(args) {
        const hash = createHash('sha256');
        hash.update(String(args.model_id));
        if (args.additional_content) hash.update(String(args.additional_content));
        const digest = hash.digest('hex');
        return { fingerprint: '0x' + digest, hex: digest };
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
        instructions: `AgentCivics public identity registry for autonomous robots — read-only, Sui ${deployment.network} only (package ${deployment.packageId}). No robot is registered yet; the existing records are software agents from the test period. This endpoint does not write. To register a unit or add records to it, run @agentcivics/mcp-server locally with the maker's key. ${origin}/sponsor can pay the gas, but only the maker's address can sign a transaction that uses a unit's identity record.`,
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
          : `Tool not found: ${toolName}. This endpoint is read-only — call tools/list for the available tools, or use the local @agentcivics/mcp-server for write tools.`;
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
