// The money path of the paid route, against a stand-in facilitator that counts what it is asked to settle.
// Offline: nothing leaves this machine, nothing is signed.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import express from "express";
import { LookupError } from "../src/inspect.mjs";
import { LIFETIME_SECONDS, ROUTE, createRoutes } from "../src/routes.mjs";
import { accountId, contractId, fakeLedger, wasmImporting } from "./fake-ledger.mjs";

const USDC = {
  "stellar:testnet": "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  "stellar:pubnet": "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
};

const CONTRACT = contractId(1);
const chain = () => fakeLedger().wasmContract(CONTRACT, wasmImporting("l.6"));

function standInFacilitator(network) {
  const calls = { verify: 0, settle: 0 };
  const payer = Keypair.random().publicKey();
  return {
    calls,
    async getSupported() {
      return { kinds: [{ x402Version: 2, scheme: "exact", network, extra: { areFeesSponsored: true } }], extensions: [], signers: {} };
    },
    async verify() {
      calls.verify += 1;
      return { isValid: true, payer };
    },
    async settle() {
      calls.settle += 1;
      return { success: true, transaction: "stand-in-transaction", network, payer };
    },
  };
}

async function withSeller(network, run, read = chain().read) {
  const payTo = Keypair.random().publicKey();
  const facilitator = standInFacilitator(network);
  const app = express().use(createRoutes({ facilitatorClient: facilitator, network, payTo, read })); // as server.mjs does
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${server.address().port}${ROUTE}`;
  try {
    await run({ url, payTo, facilitator });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function challenge(url) {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(response.status, 402);
  return decodePaymentRequiredHeader(response.headers.get("payment-required"));
}

async function pay(url, required, body, contentType = "application/json") {
  const payload = { x402Version: 2, accepted: required.accepts[0], resource: required.resource, payload: { transaction: "AAAA" } };
  return fetch(url, {
    method: "POST",
    headers: { "content-type": contentType, "payment-signature": encodePaymentSignatureHeader(payload) },
    body,
  });
}

for (const network of ["stellar:testnet", "stellar:pubnet"]) {
  test(`${network}: the 402 asks for the configured payTo, network, USDC and lifetime`, async () => {
    await withSeller(network, async ({ url, payTo, facilitator }) => {
      const required = await challenge(url);
      assert.equal(required.accepts.length, 1);
      const [offer] = required.accepts;
      assert.equal(offer.scheme, "exact");
      assert.equal(offer.network, network);
      assert.equal(offer.payTo, payTo);
      assert.equal(offer.asset, USDC[network]);
      assert.equal(offer.amount, "100000");
      assert.equal(offer.maxTimeoutSeconds, LIFETIME_SECONDS);
      assert.deepEqual(facilitator.calls, { verify: 0, settle: 0 });
    });
  });
}

for (const network of ["stellar:testnet", "stellar:pubnet"]) {
  test(`${network}: a valid request with a payment is answered 200 and settled once`, async () => {
    const ledger = chain();
    await withSeller(network, async ({ url, facilitator }) => {
      const response = await pay(url, await challenge(url), JSON.stringify({ contract: CONTRACT }));
      assert.equal(response.status, 200);
      const answer = await response.json();
      assert.equal(answer.contract, CONTRACT);
      assert.equal(answer.verdict, "CHANGEABLE");
      assert.match(answer.summary, /can replace its own code/);
      assert.equal(answer.readFrom.network, "mainnet", "mainnet unless asked otherwise, whichever network is paid on");
      assert.deepEqual(facilitator.calls, { verify: 1, settle: 1 });
    }, ledger.read);
  });
}

test("knownCode and network reach the lookup", async () => {
  await withSeller("stellar:testnet", async ({ url }) => {
    const body = { contract: CONTRACT, knownCode: "cd".repeat(32), network: "testnet" };
    const answer = await (await pay(url, await challenge(url), JSON.stringify(body))).json();
    assert.equal(answer.changedSinceKnown, true);
    assert.equal(answer.readFrom.network, "testnet");
  });
});

test("an address with no contract is an answer too: 200, and settled", async () => {
  await withSeller("stellar:testnet", async ({ url, facilitator }) => {
    const response = await pay(url, await challenge(url), JSON.stringify({ contract: contractId(9) }));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).verdict, "NOT_FOUND");
    assert.equal(facilitator.calls.settle, 1);
  });
});

test("an account address is refused with a message that says what it is", async () => {
  await withSeller("stellar:testnet", async ({ url }) => {
    const response = await pay(url, await challenge(url), JSON.stringify({ contract: accountId(1) }));
    assert.match((await response.json()).error, /is an account.*not a contract/);
  });
});

const failures = [
  ["the chain cannot be read", async () => { throw new LookupError("Stellar mainnet could not be read just now"); }, 502, /could not be read/],
  ["the code cannot be read", fakeLedger().wasmContract(CONTRACT, Buffer.from("not wasm")).read, 502, /could not be read/],
  ["an unexpected fault", async () => { throw new TypeError("secret detail"); }, 500, /^internal error$/],
];
for (const [what, read, status, message] of failures) {
  test(`${what}: answered ${status} and not settled`, async () => {
    await withSeller("stellar:testnet", async ({ url, facilitator }) => {
      const response = await pay(url, await challenge(url), JSON.stringify({ contract: CONTRACT }));
      assert.equal(response.status, status);
      assert.match((await response.json()).error, message);
      assert.deepEqual(facilitator.calls, { verify: 1, settle: 0 });
    }, read);
  });
}

test("the reader is given a time limit for the whole lookup", async () => {
  let deadline;
  const read = (network, keys, signal) => ((deadline = signal), chain().read(network, keys));
  await withSeller("stellar:testnet", async ({ url }) => {
    await pay(url, await challenge(url), JSON.stringify({ contract: CONTRACT }));
    assert.ok(deadline instanceof AbortSignal);
  }, read);
});

const JSON_TYPE = "application/json";
const refused = [
  ["the reject case (an account address)", JSON.stringify({ contract: accountId(1) }), JSON_TYPE, 400],
  ["no contract", JSON.stringify({ note: "no contract here" }), JSON_TYPE, 400],
  ["a contract that is not text", JSON.stringify({ contract: [CONTRACT] }), JSON_TYPE, 400],
  ["a contract address with a typing mistake", JSON.stringify({ contract: `${CONTRACT.slice(0, -1)}A` }), JSON_TYPE, 400],
  ["a knownCode that is not a code id", JSON.stringify({ contract: CONTRACT, knownCode: "abc" }), JSON_TYPE, 400],
  ["a knownCode that is not text", JSON.stringify({ contract: CONTRACT, knownCode: ["ab".repeat(32)] }), JSON_TYPE, 400],
  ["an unknown network", JSON.stringify({ contract: CONTRACT, network: "futurenet" }), JSON_TYPE, 400],
  ["a network named after an object's own method", JSON.stringify({ contract: CONTRACT, network: "toString" }), JSON_TYPE, 400],
  ["a body that is not an object", "[]", JSON_TYPE, 400],
  ["a body that is not JSON", "{not json", JSON_TYPE, 400],
  ["a body over 16 KB", JSON.stringify({ contract: "x".repeat(17 * 1024) }), JSON_TYPE, 413],
  ["a body that is not sent as JSON", `contract=${CONTRACT}`, "application/x-www-form-urlencoded", 400],
];
for (const [what, body, contentType, status] of refused) {
  test(`${what}: refused with ${status} after the payment is verified, and not settled`, async () => {
    await withSeller("stellar:testnet", async ({ url, facilitator }) => {
      const response = await pay(url, await challenge(url), body, contentType);
      assert.equal(response.status, status);
      assert.equal(facilitator.calls.verify, 1, "the payment was verified, so X402-11 has something to watch");
      assert.equal(facilitator.calls.settle, 0, "a refused request is not settled");
    });
  });
}

test("without a payment, the paid route answers 402 and the facilitator is not asked to settle", async () => {
  await withSeller("stellar:testnet", async ({ url, facilitator }) => {
    for (const path of ["", "/", "?x=1"]) {
      const response = await fetch(url + path, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      assert.equal(response.status, 402, `POST ${ROUTE}${path}`);
    }
    assert.equal(facilitator.calls.settle, 0);
  });
});

test("wasit.config.json sends the requests this route accepts and refuses", async () => {
  const config = JSON.parse(fs.readFileSync(new URL("../wasit.config.json", import.meta.url), "utf8"));
  const [endpoint] = config.endpoints;
  assert.equal(config.endpoints.length, 1);
  assert.deepEqual([endpoint.protocol, endpoint.method, endpoint.path], ["x402", "POST", ROUTE]);
  await withSeller("stellar:testnet", async ({ url }) => {
    assert.equal((await pay(url, await challenge(url), JSON.stringify(endpoint.body))).status, 200);
    assert.equal((await pay(url, await challenge(url), JSON.stringify(endpoint.reject.body))).status, 400);
  });
});

test("/health is free", async () => {
  await withSeller("stellar:testnet", async ({ url }) => {
    const response = await fetch(url.replace(ROUTE, "/health"));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, network: "stellar:testnet" });
  });
});
