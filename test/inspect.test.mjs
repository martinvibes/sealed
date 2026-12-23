// The verdict: can the code at this address change? Real XDR entries in a ledger in memory, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { inspect } from "../src/inspect.mjs";
import { DAY, LEDGER, contractId, fakeLedger, wasmImporting } from "./fake-ledger.mjs";

const ID = contractId(1);
const ask = (ledger, more = {}) => inspect({ contract: ID, network: "mainnet", ...more }, ledger.read);

test("code that cannot replace itself is SEALED", async () => {
  const answer = await ask(fakeLedger().wasmContract(ID, wasmImporting("l._", "x.1")));
  assert.equal(answer.verdict, "SEALED");
  assert.deepEqual(answer.code.changeRoutes, []);
  assert.equal(answer.contract, ID);
});

test("code that imports the upgrade function is CHANGEABLE", async () => {
  const answer = await ask(fakeLedger().wasmContract(ID, wasmImporting("l._", "l.6")));
  assert.equal(answer.verdict, "CHANGEABLE");
  assert.deepEqual(answer.code.changeRoutes, ["self-upgrade"]);
});

test("code that can switch itself to code held by another contract (CAP-0085) is CHANGEABLE", async () => {
  const answer = await ask(fakeLedger().wasmContract(ID, wasmImporting("l.j")));
  assert.equal(answer.verdict, "CHANGEABLE");
  assert.deepEqual(answer.code.changeRoutes, ["self-upgrade-by-reference"]);
});

test("a function with the same short name in another module does not count", async () => {
  const answer = await ask(fakeLedger().wasmContract(ID, wasmImporting("x.6", "d.j")));
  assert.equal(answer.verdict, "SEALED");
});

test("calls to other contracts are reported, because their code may change", async () => {
  for (const name of ["d._", "d.0"]) {
    const answer = await ask(fakeLedger().wasmContract(ID, wasmImporting(name)));
    assert.equal(answer.code.callsOtherContracts, true, name);
    assert.equal(answer.verdict, "SEALED", name);
  }
  assert.equal((await ask(fakeLedger().wasmContract(ID, wasmImporting("l._")))).code.callsOtherContracts, false);
});

test("an address with no contract is NOT_FOUND, not an error", async () => {
  const answer = await ask(fakeLedger());
  assert.equal(answer.verdict, "NOT_FOUND");
  assert.equal(answer.code, null);
  assert.equal(answer.live, null);
});

test("the code id is the hash of the code, and knownCode says whether it changed", async () => {
  const ledger = fakeLedger().wasmContract(ID, wasmImporting("l.6"), { hash: 0xab });
  assert.equal((await ask(ledger)).code.id, "ab".repeat(32));
  assert.equal((await ask(ledger)).changedSinceKnown, null);
  assert.equal((await ask(ledger, { knownCode: "ab".repeat(32) })).changedSinceKnown, false);
  assert.equal((await ask(ledger, { knownCode: "AB".repeat(32) })).changedSinceKnown, false);
  assert.equal((await ask(ledger, { knownCode: "cd".repeat(32) })).changedSinceKnown, true);
});

test("days left come from whichever runs out first, the contract or its code", async () => {
  const code = wasmImporting("l._");
  const contractFirst = fakeLedger().wasmContract(ID, code, { liveUntil: LEDGER + 3 * DAY, codeLiveUntil: LEDGER + 9 * DAY });
  assert.deepEqual((await ask(contractFirst)).live, { expired: false, daysLeft: 3 });
  const codeFirst = fakeLedger().wasmContract(ID, code, { liveUntil: LEDGER + 9 * DAY, codeLiveUntil: LEDGER + 1.5 * DAY });
  assert.deepEqual((await ask(codeFirst)).live, { expired: false, daysLeft: 1.5 });
});

test("an expired contract is reported as expired", async () => {
  const answer = await ask(fakeLedger().wasmContract(ID, wasmImporting("l._"), { liveUntil: LEDGER - 1 }));
  assert.deepEqual(answer.live, { expired: true, daysLeft: 0 });
  assert.equal(answer.verdict, "SEALED");
});

test("a contract whose code cannot be read gives an error, never a verdict", async () => {
  await assert.rejects(ask(fakeLedger().wasmContract(ID, null)), { name: "LookupError" });
  await assert.rejects(ask(fakeLedger().wasmContract(ID, Buffer.from("not wasm"))), { name: "LookupError" });
});

test("the answer says where and when it was read", async () => {
  const ledger = fakeLedger().wasmContract(ID, wasmImporting("l._"));
  assert.deepEqual((await ask(ledger, { network: "testnet" })).readFrom, { network: "testnet", ledger: LEDGER });
  assert.ok(ledger.reads.every((read) => read.network === "testnet"));
});

test("a ledger function newer than this code gives an error, never SEALED", async () => {
  // Every ledger function up to Protocol 30 is known. A later one could be a new way to replace code.
  await assert.rejects(ask(fakeLedger().wasmContract(ID, wasmImporting("l._", "l.k"))), { name: "LookupError" });
  await assert.rejects(ask(fakeLedger().wasmContract(ID, wasmImporting("z._"))), { name: "LookupError" });
  const known = [..."_0123456789abcdefghi"].filter((name) => name !== "6").map((name) => `l.${name}`);
  assert.equal((await ask(fakeLedger().wasmContract(ID, wasmImporting(...known)))).verdict, "SEALED");
});
