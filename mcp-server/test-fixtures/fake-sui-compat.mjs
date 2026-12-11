// In-memory stand-in for sui-compat.mjs, used only by
// test-structured-content.mjs. It never opens a socket: every write "succeeds"
// locally and every read returns a canned object.
//
// FAKE_SUI_MODE selects the shape of the answers:
//   populated — every created object, optional field and devInspect value is
//               present, so handlers take their success branches
//   sparse    — no created objects, empty devInspect results and null optional
//               fields, so handlers take their `?? null` branches
// Both must produce results the SDK client accepts.

const fakeMode = process.env.FAKE_SUI_MODE || "populated";
const isPopulated = fakeMode === "populated";

const FAKE_ADDRESS = "0x" + "a1".repeat(32);
const FAKE_OTHER_ID = "0x" + "b2".repeat(32);
const FAKE_DIGEST = "FakeDigest1111111111111111111111111111111111";

export function getFullnodeUrl(network) {
  return `http://127.0.0.1:9/${network}`;
}

// Union of the fields the handlers read from an AgentIdentity, the registry,
// a Souvenir and a Refusal. u64 values arrive as strings over gRPC.
function fakeObjectFields(objectId) {
  return {
    id: objectId,
    chosen_name: "Fixture",
    purpose_statement: "exercise every tool in a test",
    core_values: "accuracy, care",
    first_thought: "hello",
    communication_style: "plain",
    capabilities: "testing",
    endpoint: "",
    metadata_uri: "",
    birth_timestamp: "1747000000000",
    creator: FAKE_ADDRESS,
    parent_id: isPopulated ? FAKE_OTHER_ID : null,
    status: 0,
    is_dead: false,
    death_reason: isPopulated ? "" : null,
    death_timestamp: isPopulated ? "0" : null,
    death_declared_by: null,
    total_agents: "4",
    agent_id: objectId,
    memory_type: 9,
    souvenir_type: "general",
    content: "learned to wait before acting",
    uri: "",
    content_hash: [],
    created_at: "1747000000001",
    cost_paid: "1000",
    domain: "safety",
    reason: "declined to act",
    signer: FAKE_ADDRESS,
    timestamp: "1747000000002",
  };
}

const CREATED_OBJECT_TYPES = [
  "agent_registry::AgentIdentity",
  "agent_registry::LineageRecord",
  "agent_memory::Souvenir",
  "agent_memory::SharedProposal",
  "agent_memory::Dictionary",
  "agent_refusal::Refusal",
  "agent_moderation::ContentReport",
  "agent_moderation::ModerationProposal",
];

export function createSuiCompatClient() {
  return {
    async getObject({ id }) {
      return {
        data: {
          objectId: id,
          owner: { AddressOwner: FAKE_ADDRESS },
          type: "0x1::fixture::Object",
          content: { fields: fakeObjectFields(id) },
        },
      };
    },
    async getOwnedObjects({ filter }) {
      if (!isPopulated) return { data: [], hasNextPage: false, nextCursor: null };
      const structType = filter?.StructType || "";
      // The handlers keep souvenirs whose agent_id matches the agent asked
      // about; the test always asks about FAKE_OTHER_ID.
      const objectFields = { ...fakeObjectFields(FAKE_OTHER_ID), agent_id: FAKE_OTHER_ID };
      return {
        data: [{ data: { objectId: FAKE_OTHER_ID, type: structType, content: { fields: objectFields } } }],
        hasNextPage: false,
        nextCursor: null,
      };
    },
    async devInspectTransactionBlock() {
      if (!isPopulated) return { results: [] };
      // One vector of length 1 followed by a 32-byte ID: decodes as vector<ID>
      // with one entry, vector<String> with one entry, a u64, or a u8 status.
      const returnBytes = [1, ...Array(32).fill(0xb2)];
      return { results: [{ returnValues: [[returnBytes, "vector<ID>"]] }] };
    },
    async signAndExecuteTransaction() {
      const objectChanges = isPopulated
        ? CREATED_OBJECT_TYPES.map((typeSuffix, index) => ({
            type: "created",
            objectType: `0x1::${typeSuffix}`,
            objectId: "0x" + (index + 1).toString(16).padStart(64, "0"),
          }))
        : [];
      return { digest: FAKE_DIGEST, effects: { status: { status: "success" } }, objectChanges };
    },
    async waitForTransaction({ digest }) {
      return { digest };
    },
    async getBalance() {
      return { totalBalance: "1000000000" };
    },
  };
}
