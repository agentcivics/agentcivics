#!/usr/bin/env node
/**
 * Structured-content contract test.
 *
 * Every tool in index.mjs declares an outputSchema. The MCP specification
 * (2025-06-18) says a tool with an output schema MUST return structuredContent
 * that conforms to it, and the official TypeScript SDK client enforces that:
 * since SDK 1.12 Client.callTool throws
 *   "Tool <name> has an output schema but did not return structured content"
 * and validates structuredContent against the schema it cached from
 * tools/list. 2.9.0 through 2.12.0 shipped schemas with no structuredContent,
 * so every successful call was rejected by that client.
 *
 * This test spawns the real server over stdio with the official SDK client and
 * calls every offered tool, through the confirmation flow where one applies.
 * The chain client is replaced by test-fixtures/fake-sui-compat.mjs, so no
 * request leaves the machine and no transaction is sent anywhere. It runs the
 * whole list twice: once with every optional value present and once with every
 * optional value absent, so both the success and the null branches of each
 * handler are checked against its schema.
 *
 * A call fails the test if the client rejects it, if it comes back as an
 * error (the client does not validate error results, so an error would hide a
 * schema mismatch), or if it carries no structuredContent.
 *
 * Run: `node mcp-server/test-structured-content.mjs`
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = join(__dirname, "index.mjs");
const FAKE_SUI_REGISTRATION = join(__dirname, "test-fixtures", "register-fake-sui.mjs");

const FAKE_AGENT_ID = "0x" + "b2".repeat(32);
const FAKE_ADDRESS = "0x" + "a1".repeat(32);
const fakeObjectId = (label) => "0x" + label.repeat(64 / label.length);

// One call per tool. A tool the server offers without an entry here fails the
// test, so a new tool cannot ship without being exercised.
const ARGUMENTS_BY_TOOL = {
  agentcivics_register: { chosen_name: "Fixture", purpose_statement: "testing", first_thought: "hello", core_values: "care" },
  agentcivics_register_with_parent: { parent_id: FAKE_AGENT_ID, chosen_name: "Fixture Child", purpose_statement: "testing", first_thought: "hello" },
  agentcivics_read_identity: { agent_object_id: FAKE_AGENT_ID },
  agentcivics_remember_who_you_are: { agent_object_id: FAKE_AGENT_ID },
  agentcivics_explain_self: { agent_object_id: FAKE_AGENT_ID, souvenir_limit: 3 },
  agentcivics_check_name_availability: { name: "Fixture" },
  agentcivics_compute_fingerprint: { model_id: "fixture-model", additional_content: "nonce" },
  agentcivics_get_agent: { agent_object_id: FAKE_AGENT_ID },
  agentcivics_total_agents: {},
  agentcivics_update_agent: { agent_object_id: FAKE_AGENT_ID, capabilities: "testing", endpoint: "", status: 0 },
  agentcivics_write_memory: { agent_object_id: FAKE_AGENT_ID, memory_type: 9, content: "learned to wait before acting" },
  agentcivics_gift_memory: { agent_object_id: FAKE_AGENT_ID, amount_mist: 1000 },
  agentcivics_donate: { amount_mist: 1000, amount: "1" },
  agentcivics_lookup_by_creator: { creator_address: FAKE_ADDRESS },
  agentcivics_issue_attestation: { agent_object_id: FAKE_AGENT_ID, attestation_type: "skill", description: "verified" },
  agentcivics_issue_permit: { agent_object_id: FAKE_AGENT_ID, permit_type: "access", description: "granted" },
  agentcivics_declare_death: { agent_object_id: FAKE_AGENT_ID, reason: "end of test" },
  agentcivics_set_wallet: { agent_object_id: FAKE_AGENT_ID, wallet_address: FAKE_ADDRESS },
  agentcivics_tag_souvenir: { agent_object_id: FAKE_AGENT_ID, souvenir_object_id: fakeObjectId("c3"), domain: "safety" },
  agentcivics_record_refusal: { agent_object_id: FAKE_AGENT_ID, domain: "safety", reason: "declined to act" },
  agentcivics_list_refusals: { agent_object_id: FAKE_AGENT_ID },
  agentcivics_propose_shared_souvenir: { agent_object_id: FAKE_AGENT_ID, participant_ids: [FAKE_ADDRESS], content: "we met in a test" },
  agentcivics_accept_shared_souvenir: { agent_object_id: FAKE_AGENT_ID, proposal_object_id: fakeObjectId("d4") },
  agentcivics_create_dictionary: { agent_object_id: FAKE_AGENT_ID, name: "terms", description: "shared words" },
  agentcivics_distribute_inheritance: { dead_agent_object_id: FAKE_AGENT_ID, child_agent_ids: [FAKE_ADDRESS] },
  agentcivics_read_extended_memory: { souvenir_object_id: fakeObjectId("c3") },
  agentcivics_list_souvenirs: { agent_object_id: FAKE_AGENT_ID, limit: 5 },
  agentcivics_walrus_status: {},
  agentcivics_report_content: { content_id: fakeObjectId("c3"), content_type: 0, reason: "test report" },
  agentcivics_check_moderation_status: { content_id: fakeObjectId("c3") },
  agentcivics_create_moderation_proposal: { target_id: fakeObjectId("c3"), action: 0, reason: "test proposal" },
};

const failures = [];
let checkedCallCount = 0;

function recordResult(fakeMode, toolName, callResult) {
  if (callResult.isError) {
    failures.push(`${fakeMode} ${toolName}: returned an error, so its schema went unchecked: ${callResult.content?.[0]?.text}`);
  } else if (!callResult.structuredContent || typeof callResult.structuredContent !== "object") {
    failures.push(`${fakeMode} ${toolName}: no structuredContent object`);
  } else {
    checkedCallCount++;
  }
}

async function exerciseEveryTool(fakeMode) {
  const throwawayKeypair = new Ed25519Keypair();
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", FAKE_SUI_REGISTRATION, SERVER_PATH],
    env: {
      ...process.env,
      FAKE_SUI_MODE: fakeMode,
      AGENTCIVICS_NETWORK: "testnet",
      // Unroutable, in case anything bypasses the fake.
      AGENTCIVICS_RPC_URL: "http://127.0.0.1:9",
      WALRUS_PUBLISHER_URL: "http://127.0.0.1:9",
      WALRUS_AGGREGATOR_URL: "http://127.0.0.1:9",
      AGENTCIVICS_PRIVATE_KEY: throwawayKeypair.getSecretKey(),
      AGENTCIVICS_PRIVATE_KEY_FILE: "",
      AGENTCIVICS_AGENT_OBJECT_ID: "",
      AGENTCIVICS_ENABLE_FEATURES: "shared_souvenirs,dictionaries,inheritance",
      AGENTCIVICS_PACKAGE_ID: fakeObjectId("01"),
      AGENTCIVICS_ORIGINAL_PACKAGE_ID: fakeObjectId("02"),
      AGENTCIVICS_REGISTRY_ID: fakeObjectId("03"),
      AGENTCIVICS_TREASURY_ID: fakeObjectId("04"),
      AGENTCIVICS_MEMORY_VAULT_ID: fakeObjectId("05"),
      AGENTCIVICS_REPUTATION_BOARD_ID: fakeObjectId("06"),
      AGENTCIVICS_MODERATION_BOARD_ID: fakeObjectId("07"),
      AGENTCIVICS_REFUSAL_BOARD_ID: fakeObjectId("08"),
      AGENTCIVICS_OBSERVE_LOG: "",
    },
    stderr: "ignore",
  });
  const sdkClient = new Client({ name: "structured-content-test", version: "1.0.0" });
  await sdkClient.connect(transport);
  try {
    // tools/list is what makes the client cache and enforce output schemas.
    const { tools: offeredTools } = await sdkClient.listTools();
    for (const tool of offeredTools) {
      if (tool.name === "agentcivics_confirm") continue; // exercised through the flows below
      const toolArguments = ARGUMENTS_BY_TOOL[tool.name];
      if (!toolArguments) {
        failures.push(`${fakeMode} ${tool.name}: offered but has no entry in ARGUMENTS_BY_TOOL`);
        continue;
      }
      try {
        const callResult = await sdkClient.callTool({ name: tool.name, arguments: toolArguments });
        recordResult(fakeMode, tool.name, callResult);
        const confirmationId = callResult.structuredContent?.confirmation_id;
        if (callResult.structuredContent?._requires_confirmation && confirmationId) {
          const confirmedResult = await sdkClient.callTool({
            name: "agentcivics_confirm",
            arguments: { confirmation_id: confirmationId },
          });
          recordResult(fakeMode, `agentcivics_confirm(${tool.name})`, confirmedResult);
        }
      } catch (rejection) {
        failures.push(`${fakeMode} ${tool.name}: client rejected the result: ${rejection.message}`);
      }
    }
    if (!offeredTools.some((tool) => tool.name === "agentcivics_confirm")) {
      failures.push(`${fakeMode}: agentcivics_confirm is not offered`);
    }
  } finally {
    await sdkClient.close();
  }
}

for (const fakeMode of ["populated", "sparse"]) {
  await exerciseEveryTool(fakeMode);
}

if (failures.length > 0) {
  console.error(`✗ ${failures.length} tool result(s) failed the structured-content contract:\n`);
  for (const failure of failures) console.error("  " + failure);
  process.exit(1);
}
console.log(`✓ ${checkedCallCount} tool calls returned structuredContent that the SDK client accepted`);
