// In-memory stand-in for sui-compat.mjs, used only by
// test-write-visibility.mjs. It models the one thing that matters there: a
// fullnode whose read path trails execution.
//
// signAndExecuteTransaction records the objects a write creates, but reads
// (getObject, getOwnedObjects, devInspect) only see them once
// waitForTransaction has been called for that digest — the point at which the
// real fullnode serves the transaction. A server that reads straight after a
// write without waiting sees the old state, exactly as on a real network.
//
// FAKE_WAIT_MODE=never makes waitForTransaction behave like the real client
// when the fullnode never catches up: it waits out the timeout and rejects
// with a TimeoutError.
//
// It never opens a socket.

const waitMode = process.env.FAKE_WAIT_MODE || "resolves";

const FAKE_ADDRESS = "0x" + "a1".repeat(32);
const ZERO_ADDRESS = "0x" + "0".repeat(64);

let transactionCounter = 0;
const pendingWritesByDigest = new Map();
const readableSouvenirs = [];
const readableRefusals = [];

export function getFullnodeUrl(network) {
  return `http://127.0.0.1:9/${network}`;
}

function nextObjectId() {
  transactionCounter++;
  return "0x" + transactionCounter.toString(16).padStart(64, "0");
}

function agentFields(agentId) {
  return {
    id: agentId,
    chosen_name: "Fixture",
    purpose_statement: "exercise write visibility",
    core_values: "care",
    first_thought: "hello",
    communication_style: "plain",
    birth_timestamp: "1747000000000",
    creator: FAKE_ADDRESS,
    parent_id: null,
    status: 0,
    is_dead: false,
  };
}

function encodeIdVector(objectIds) {
  const bytes = [objectIds.length];
  for (const objectId of objectIds) {
    const hex = objectId.slice(2);
    for (let offset = 0; offset < 64; offset += 2) bytes.push(parseInt(hex.slice(offset, offset + 2), 16));
  }
  return bytes;
}

function encodeU64(value) {
  const bytes = [];
  let remaining = BigInt(value);
  for (let index = 0; index < 8; index++) { bytes.push(Number(remaining & 0xffn)); remaining >>= 8n; }
  return bytes;
}

function moveCallOf(transaction) {
  const command = transaction.getData().commands.find((candidate) => candidate.$kind === "MoveCall");
  return command?.MoveCall;
}

export function createSuiCompatClient() {
  return {
    async signAndExecuteTransaction({ transaction }) {
      const moveCall = moveCallOf(transaction);
      const digest = `LaggingDigest${String(++transactionCounter).padStart(31, "0")}`;
      const createdObjects = [];
      const pendingWrite = { souvenirs: [], refusals: [] };
      if (moveCall?.function === "write_souvenir_entry") {
        const souvenirId = nextObjectId();
        createdObjects.push({ type: "created", objectType: "0x1::agent_memory::Souvenir", objectId: souvenirId });
        pendingWrite.souvenirs.push(souvenirId);
      }
      if (moveCall?.function === "record_refusal") {
        const refusalId = nextObjectId();
        createdObjects.push({ type: "created", objectType: "0x1::agent_refusal::Refusal", objectId: refusalId });
        pendingWrite.refusals.push(refusalId);
      }
      pendingWritesByDigest.set(digest, pendingWrite);
      return { digest, effects: { status: { status: "success" } }, objectChanges: createdObjects };
    },

    async waitForTransaction({ digest, timeout }) {
      if (waitMode === "never") {
        await new Promise((resolveAfterTimeout) => setTimeout(resolveAfterTimeout, timeout));
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      }
      const pendingWrite = pendingWritesByDigest.get(digest);
      if (pendingWrite) {
        readableSouvenirs.push(...pendingWrite.souvenirs);
        readableRefusals.push(...pendingWrite.refusals);
        pendingWritesByDigest.delete(digest);
      }
      return { digest };
    },

    async getObject({ id }) {
      if (readableRefusals.includes(id)) {
        return { data: { objectId: id, content: { fields: { domain: "safety", reason: "declined", signer: FAKE_ADDRESS, timestamp: "1747000000002" } } } };
      }
      return { data: { objectId: id, owner: { AddressOwner: FAKE_ADDRESS }, content: { fields: agentFields(id) } } };
    },

    async getOwnedObjects({ filter }) {
      if (!String(filter?.StructType || "").endsWith("::agent_memory::Souvenir")) {
        return { data: [], hasNextPage: false, nextCursor: null };
      }
      return {
        data: readableSouvenirs.map((souvenirId) => ({
          data: {
            objectId: souvenirId,
            content: { fields: { agent_id: process.env.FAKE_AGENT_ID, memory_type: 9, souvenir_type: "general", status: 0, content: "learned to wait", uri: "", created_at: "1747000000001" } },
          },
        })),
        hasNextPage: false,
        nextCursor: null,
      };
    },

    async devInspectTransactionBlock({ transactionBlock }) {
      const moveCall = moveCallOf(transactionBlock);
      if (moveCall?.function === "refusals_for") {
        return { results: [{ returnValues: [[encodeIdVector(readableRefusals), "vector<ID>"]] }] };
      }
      if (moveCall?.function === "refusal_count") {
        return { results: [{ returnValues: [[encodeU64(readableRefusals.length), "u64"]] }] };
      }
      return { results: [{ returnValues: [[encodeIdVector([]), "vector<ID>"]] }] };
    },

    async getBalance() {
      return { totalBalance: "1000000000" };
    },
  };
}

export { ZERO_ADDRESS };
