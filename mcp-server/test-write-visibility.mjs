#!/usr/bin/env node
/**
 * Write-visibility test: a read straight after a write must see the write.
 *
 * Sui execution returns once validators have certified a transaction, but the
 * fullnode the reads go to can serve it a moment later. Before 2.12.1 the
 * write tools returned at execution, so record_refusal followed by
 * list_refusals returned zero, and write_memory followed by list_souvenirs did
 * not list the new souvenir. execTx now waits for the transaction
 * (client.waitForTransaction) before a write tool returns.
 *
 * The chain client is test-fixtures/fake-sui-lagging.mjs, which hides every
 * write from reads until waitForTransaction is called for its digest. Nothing
 * leaves the machine. The test checks, through the official SDK client:
 *
 *   1. write_memory, then list_souvenirs, lists the new souvenir;
 *   2. record_refusal, then list_refusals and explain_self, count the refusal;
 *   3. when the fullnode never catches up, the write tool fails with an error
 *      that says the transaction succeeded, names its digest and created
 *      object, and says not to send it again — the write is not hidden.
 *
 * Run: `node mcp-server/test-write-visibility.mjs`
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
const fakeObjectId = (label) => "0x" + label.repeat(64 / label.length);
const SHORT_WAIT_TIMEOUT_MS = 300;

const failures = [];
function expect(condition, failureMessage) {
  if (!condition) failures.push(failureMessage);
}

async function startServer({ waitMode }) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", FAKE_SUI_REGISTRATION, SERVER_PATH],
    env: {
      ...process.env,
      FAKE_SUI_IMPL: "lagging",
      FAKE_WAIT_MODE: waitMode,
      FAKE_AGENT_ID,
      AGENTCIVICS_NETWORK: "testnet",
      AGENTCIVICS_RPC_URL: "http://127.0.0.1:9",
      WALRUS_PUBLISHER_URL: "http://127.0.0.1:9",
      WALRUS_AGGREGATOR_URL: "http://127.0.0.1:9",
      AGENTCIVICS_PRIVATE_KEY: new Ed25519Keypair().getSecretKey(),
      AGENTCIVICS_PRIVATE_KEY_FILE: "",
      AGENTCIVICS_AGENT_OBJECT_ID: FAKE_AGENT_ID,
      AGENTCIVICS_WRITE_READABLE_TIMEOUT_MS: String(SHORT_WAIT_TIMEOUT_MS),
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
  const sdkClient = new Client({ name: "write-visibility-test", version: "1.0.0" });
  await sdkClient.connect(transport);
  await sdkClient.listTools();
  return sdkClient;
}

// 1 and 2: with a fullnode that catches up, reads right after writes see them.
{
  const sdkClient = await startServer({ waitMode: "resolves" });
  try {
    const memoryWrite = await sdkClient.callTool({
      name: "agentcivics_write_memory",
      arguments: { memory_type: 9, content: "learned to wait before acting" },
    });
    expect(!memoryWrite.isError, `write_memory errored: ${memoryWrite.content?.[0]?.text}`);
    const newSouvenirId = memoryWrite.structuredContent?.souvenirId;
    expect(newSouvenirId, "write_memory returned no souvenirId");

    const souvenirListing = await sdkClient.callTool({ name: "agentcivics_list_souvenirs", arguments: {} });
    const listedSouvenirIds = (souvenirListing.structuredContent?.souvenirs || []).map((souvenir) => souvenir.objectId);
    expect(
      listedSouvenirIds.includes(newSouvenirId),
      `list_souvenirs straight after write_memory did not list ${newSouvenirId} (listed: ${JSON.stringify(listedSouvenirIds)})`,
    );

    const refusalWrite = await sdkClient.callTool({
      name: "agentcivics_record_refusal",
      arguments: { domain: "safety", reason: "declined to act" },
    });
    expect(!refusalWrite.isError, `record_refusal errored: ${refusalWrite.content?.[0]?.text}`);
    const newRefusalId = refusalWrite.structuredContent?.refusalId;

    const refusalListing = await sdkClient.callTool({ name: "agentcivics_list_refusals", arguments: {} });
    expect(
      refusalListing.structuredContent?.count === 1 &&
        refusalListing.structuredContent.refusals[0]?.refusalId === newRefusalId,
      `list_refusals straight after record_refusal returned ${JSON.stringify(refusalListing.structuredContent)}`,
    );

    const selfExplanation = await sdkClient.callTool({ name: "agentcivics_explain_self", arguments: {} });
    expect(
      selfExplanation.structuredContent?.refusals?.count === 1,
      `explain_self straight after record_refusal counted ${JSON.stringify(selfExplanation.structuredContent?.refusals)} refusals`,
    );
  } finally {
    await sdkClient.close();
  }
}

// 3: the fullnode never catches up. The tool must fail loudly but keep the
// transaction visible to the caller, so it is not resent.
{
  const sdkClient = await startServer({ waitMode: "never" });
  try {
    const startedAt = Date.now();
    const memoryWrite = await sdkClient.callTool({
      name: "agentcivics_write_memory",
      arguments: { memory_type: 9, content: "learned to wait before acting" },
    });
    const elapsedMs = Date.now() - startedAt;
    const errorText = memoryWrite.content?.[0]?.text || "";
    expect(memoryWrite.isError, `write_memory should report the timeout as an error; got ${errorText}`);
    expect(/succeeded on chain/.test(errorText), `timeout error does not say the transaction succeeded: ${errorText}`);
    expect(/digest LaggingDigest\d+/.test(errorText), `timeout error does not name the digest: ${errorText}`);
    expect(/0x0+[0-9a-f]+ \(agent_memory::Souvenir\)/.test(errorText), `timeout error does not name the created souvenir: ${errorText}`);
    expect(/Do NOT send it again/.test(errorText), `timeout error does not warn against resending: ${errorText}`);
    expect(elapsedMs >= SHORT_WAIT_TIMEOUT_MS, `write returned after ${elapsedMs}ms, before the ${SHORT_WAIT_TIMEOUT_MS}ms wait`);
  } finally {
    await sdkClient.close();
  }
}

if (failures.length > 0) {
  console.error(`✗ ${failures.length} write-visibility check(s) failed:\n`);
  for (const failure of failures) console.error("  " + failure);
  process.exit(1);
}
console.log("✓ reads straight after writes see them, and a write that outlives the wait still reports its digest");
