// The words around the verdict: one plain summary, and what the answer does not prove.
import test from "node:test";
import assert from "node:assert/strict";
import { xdr } from "@stellar/stellar-sdk";
import { explain } from "../src/explain.mjs";
import { inspect } from "../src/inspect.mjs";
import { LEDGER, accountId, address, contractId, fakeLedger, symbol, wasmImporting } from "./fake-ledger.mjs";

const ID = contractId(1);
const OTHER = contractId(2);
const ADMIN = accountId(3);
const ISSUER = accountId(4);
const say = async (ledger, more = {}) => explain(await inspect({ contract: ID, network: "mainnet", ...more }, ledger.read));
const adminIs = (...ids) => ({ storage: ids.map((id, n) => [symbol(["admin", "owner"][n]), address(id)]) });
const limitsSay = (answer, pattern) => answer.limits.some((limit) => pattern.test(limit));

test("sealed: says the code cannot be replaced, and never says it is safe", async () => {
  const answer = await say(fakeLedger().wasmContract(ID, wasmImporting("l._")));
  assert.equal(answer.summary, "This contract has no way to replace its own code.");
  assert.ok(limitsSay(answer, /not .*(safe|correct)/));
  assert.ok(!limitsSay(answer, /admin|contracts it calls/));
});

test("sealed, but it calls other contracts: both the summary and the limits say so", async () => {
  const answer = await say(fakeLedger().wasmContract(ID, wasmImporting("d._")));
  assert.match(answer.summary, /can call other contracts, whose code may change/);
  assert.ok(limitsSay(answer, /contracts it calls were not checked/));
});

const inCharge = [
  ["nobody named", {}, (l) => l, /names no admin in the usual places, so who can do this is not known/],
  ["one signature", adminIs(ADMIN), (l) => l.account(ADMIN), /one admin: an account that needs 1 signature\./],
  ["two signatures", adminIs(ADMIN), (l) => l.account(ADMIN, { master: 1, medium: 2, signers: [[5, 1]] }), /an account that needs 2 signatures\./],
  ["an account nobody can sign for", adminIs(ADMIN), (l) => l.account(ADMIN, { master: 0 }), /an account that can no longer sign\./],
  ["an account that is gone", adminIs(ADMIN), (l) => l, /an account that does not exist\./],
  ["another contract", adminIs(OTHER), (l) => l, /one admin: another contract\./],
  ["two admins", adminIs(ADMIN, OTHER), (l) => l.account(ADMIN), /2 admins: an account that needs 1 signature, and another contract\./],
];
for (const [what, options, setup, expected] of inCharge) {
  test(`changeable: who appears to be in charge: ${what}`, async () => {
    const answer = await say(setup(fakeLedger().wasmContract(ID, wasmImporting("l.6"), options)));
    assert.match(answer.summary, /^This contract can replace its own code\. /);
    assert.match(answer.summary, expected);
    assert.ok(limitsSay(answer, /conditions on an upgrade/));
    assert.equal(limitsSay(answer, /clue, not proof/), answer.namedAdmins.length > 0);
  });
}

test("changeable through another contract: the summary names the one in control", async () => {
  const reference = new xdr.ContractExecutableExternalRef({ executableOwner: address(OTHER).address(), tag: "v1" });
  const ledger = fakeLedger().contract(ID, xdr.ContractExecutable.contractExecutableExternalRef(reference));
  ledger.contractData(OTHER, xdr.ScVal.scvExecutableTag("v1"), xdr.ScVal.scvBytes(Buffer.alloc(32, 0xcd)), LEDGER + 10);
  assert.match((await say(ledger)).summary, new RegExp(`runs code held by another contract, ${OTHER}, which can replace it`));
  const switches = await say(fakeLedger().wasmContract(ID, wasmImporting("l.j")));
  assert.match(switches.summary, /^This contract can switch to code held by another contract\. /);
});

test("knownCode: the change is the first thing the summary says", async () => {
  const ledger = fakeLedger().wasmContract(ID, wasmImporting("l.6"));
  assert.match((await say(ledger, { knownCode: "cd".repeat(32) })).summary, /^The code has changed since the code id you sent\. /);
  assert.match((await say(ledger, { knownCode: "ab".repeat(32) })).summary, /^The code is the same as the code id you sent\. /);
});

const tokenOf = (...info) => {
  const storage = [[xdr.ScVal.scvVec([symbol("AssetInfo")]), xdr.ScVal.scvVec(info)]];
  return fakeLedger().contract(ID, xdr.ContractExecutable.contractExecutableStellarAsset(), { storage });
};
const field = (key, val) => new xdr.ScMapEntry({ key: symbol(key), val });
const usd = [
  symbol("AlphaNum4"),
  xdr.ScVal.scvMap([field("asset_code", xdr.ScVal.scvString("USD")), field("issuer", xdr.ScVal.scvBytes(Buffer.alloc(32, 4)))]),
];
const tokens = [
  ["freeze and claw back", { flags: 10 }, /The issuer can freeze balances and claw tokens back\. It can still change these settings\.$/],
  ["all three", { flags: 11 }, /can freeze balances, claw tokens back and decide who may hold the token\./],
  ["nothing, for good", { flags: 4 }, /The issuer cannot freeze balances or claw tokens back\. These settings are fixed\.$/],
  ["nothing, for now", { flags: 0 }, /The issuer cannot freeze balances or claw tokens back\. It can still change these settings\.$/],
];
for (const [what, setup, expected] of tokens) {
  test(`built-in token: the issuer can do ${what}`, async () => {
    const answer = await say(tokenOf(...usd).account(ISSUER, setup));
    assert.match(answer.summary, /^This is the built-in token contract for USD\. Its code is part of the network\. /);
    assert.match(answer.summary, expected);
  });
}

test("built-in token: XLM, and a closed issuer account", async () => {
  assert.match((await say(tokenOf(symbol("Native")))).summary, /for XLM\. .* XLM has no issuer, so nobody can freeze it or claw it back\.$/);
  assert.match((await say(tokenOf(...usd))).summary, /The issuer account is closed, so nobody can use its powers unless it is opened again\.$/);
});

test("nothing found, and expired", async () => {
  assert.match((await say(fakeLedger(), { network: "testnet" })).summary, /^No live contract at this address on testnet\. .*archived/);
  const expired = await say(fakeLedger().wasmContract(ID, wasmImporting("l._"), { liveUntil: LEDGER - 1 }));
  assert.match(expired.summary, /It has expired: the next call has to restore it first, which costs more\.$/);
});

test("the facts are passed on unchanged", async () => {
  const facts = await inspect({ contract: ID, network: "mainnet" }, fakeLedger().wasmContract(ID, wasmImporting("l.6")).read);
  const { summary, limits, ...rest } = explain(facts);
  assert.equal(typeof summary, "string");
  assert.ok(Array.isArray(limits));
  assert.deepEqual(rest, facts);
});
