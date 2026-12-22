// Reading the chain: one public server, a backup when it fails, and a clear error when both do. No network here.
import test from "node:test";
import assert from "node:assert/strict";
import { Contract, xdr } from "@stellar/stellar-sdk";
import { createLedger } from "../src/ledger.mjs";
import { contractId } from "./fake-ledger.mjs";

const SOURCES = { mainnet: ["https://first.example", "https://backup.example"], testnet: ["https://test.example"] };
const KEY = new Contract(contractId(1)).getFootprint();
const OTHER = new Contract(contractId(2)).getFootprint();
const data = xdr.LedgerEntryData.contractData(
  new xdr.ContractDataEntry({
    ext: new xdr.ExtensionPoint(0),
    contract: KEY.contractData().contract(),
    key: xdr.ScVal.scvLedgerKeyContractInstance(),
    durability: xdr.ContractDataDurability.persistent(),
    val: xdr.ScVal.scvU32(7),
  }),
);
const good = () =>
  Response.json({
    jsonrpc: "2.0",
    id: 1,
    result: { latestLedger: 500, entries: [{ key: KEY.toXDR("base64"), xdr: data.toXDR("base64"), lastModifiedLedgerSeq: 1, liveUntilLedgerSeq: 900 }] },
  });

/** A stand-in for fetch: each server answers with what its function returns. Unknown servers fail the test. */
function network(servers) {
  const asked = [];
  const fetch = async (url, init) => {
    asked.push(url);
    return servers[url](init);
  };
  return { asked, fetch };
}

test("an entry is returned with its data and its last live ledger; a missing key is undefined", async () => {
  let sent;
  const { asked, fetch } = network({ "https://first.example": (init) => ((sent = JSON.parse(init.body)), good()) });
  const found = await createLedger({ sources: SOURCES, fetch }).read("mainnet", [KEY, OTHER]);
  assert.equal(found.ledger, 500);
  assert.equal(found.get(KEY).liveUntil, 900);
  assert.equal(found.get(KEY).data.contractData().val().u32(), 7);
  assert.equal(found.get(OTHER), undefined);
  assert.equal(sent.method, "getLedgerEntries");
  assert.deepEqual(sent.params.keys, [KEY.toXDR("base64"), OTHER.toXDR("base64")]);
  assert.deepEqual(asked, ["https://first.example"], "the backup is not asked when the first answers");
});

/** A server that accepts the request and never answers. It holds the process open until then, as a real socket does. */
const silent = (init) =>
  new Promise((_, reject) => {
    const socket = setInterval(() => {}, 1000);
    init.signal.addEventListener("abort", () => {
      clearInterval(socket);
      reject(init.signal.reason);
    });
  });

const failures = [
  ["cannot be reached", () => Promise.reject(new TypeError("fetch failed"))],
  ["answers 503", () => new Response("busy", { status: 503 })],
  ["answers something that is not JSON", () => new Response("<html>")],
  ["answers an RPC error", () => Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32603, message: "internal" } })],
  ["answers without entries", () => Response.json({ jsonrpc: "2.0", id: 1, result: { latestLedger: 500 } })],
  ["does not answer in time", silent],
];
for (const [what, fail] of failures) {
  test(`the backup is used when the first server ${what}`, async () => {
    const { asked, fetch } = network({ "https://first.example": fail, "https://backup.example": good });
    const found = await createLedger({ sources: SOURCES, fetch, attemptMs: 30 }).read("mainnet", [KEY]);
    assert.equal(found.ledger, 500);
    assert.deepEqual(asked, ["https://first.example", "https://backup.example"]);
  });

  test(`a LookupError when every server ${what}`, async () => {
    const { fetch } = network({ "https://first.example": fail, "https://backup.example": fail });
    await assert.rejects(createLedger({ sources: SOURCES, fetch, attemptMs: 30 }).read("mainnet", [KEY]), { name: "LookupError" });
  });
}

test("testnet is read from the testnet server", async () => {
  const { asked, fetch } = network({ "https://test.example": good });
  await createLedger({ sources: SOURCES, fetch }).read("testnet", [KEY]);
  assert.deepEqual(asked, ["https://test.example"]);
});

test("once the caller's time is up, no other server is tried", async () => {
  const { asked, fetch } = network({ "https://first.example": silent, "https://backup.example": good });
  const ledger = createLedger({ sources: SOURCES, fetch, attemptMs: 5000 });
  await assert.rejects(ledger.read("mainnet", [KEY], AbortSignal.timeout(30)), { name: "LookupError" });
  assert.deepEqual(asked, ["https://first.example"]);
});

test("the error keeps why each server failed, for the logs, and out of the message the buyer sees", async () => {
  const { fetch } = network({ "https://first.example": () => new Response("busy", { status: 503 }), "https://backup.example": silent });
  const error = await createLedger({ sources: SOURCES, fetch, attemptMs: 30 }).read("mainnet", [KEY]).catch((e) => e);
  assert.equal(error.message, "Stellar mainnet could not be read just now");
  assert.match(error.cause, /^first\.example: HTTP 503; backup\.example: .*timeout/i);
});
