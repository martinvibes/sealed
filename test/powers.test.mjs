// Who appears to hold the power: named admins, token issuers, and contracts that run someone else's code.
import test from "node:test";
import assert from "node:assert/strict";
import { xdr } from "@stellar/stellar-sdk";
import { inspect } from "../src/inspect.mjs";
import { DAY, LEDGER, accountId, address, contractId, fakeLedger, symbol, wasmImporting } from "./fake-ledger.mjs";

const ID = contractId(1);
const OWNER = contractId(2);
const ADMIN = accountId(3);
const ISSUER = accountId(4);
const ask = (ledger, more = {}) => inspect({ contract: ID, network: "mainnet", ...more }, ledger.read);
const upgradeable = wasmImporting("l.6");
const enumKey = (name) => xdr.ScVal.scvVec([symbol(name)]); // how Rust's `DataKey::Admin` is stored

test("an admin in the contract's storage is named, however the key is written", async () => {
  for (const [key, foundUnder] of [[symbol("admin"), "admin"], [enumKey("Admin"), "Admin"], [symbol("OWNER"), "OWNER"]]) {
    const ledger = fakeLedger().wasmContract(ID, upgradeable, { storage: [[key, address(ADMIN)]] }).account(ADMIN);
    assert.deepEqual((await ask(ledger)).namedAdmins, [{ foundUnder, address: ADMIN, kind: "account", signaturesNeeded: 1 }]);
  }
});

test("unrelated keys, and admin keys that hold no address, name nobody", async () => {
  const storage = [[symbol("token"), address(OWNER)], [symbol("admin"), xdr.ScVal.scvU32(7)], [xdr.ScVal.scvU32(1), address(ADMIN)]];
  assert.deepEqual((await ask(fakeLedger().wasmContract(ID, upgradeable, { storage }))).namedAdmins, []);
});

const accounts = [
  ["one key", {}, "account", 1],
  ["two of three", { master: 1, medium: 2, signers: [[5, 1], [6, 1]] }, "account", 2],
  ["one strong signer is enough", { master: 1, medium: 5, signers: [[5, 5], [6, 1]] }, "account", 1],
  ["a disabled master key does not count", { master: 0, medium: 2, signers: [[5, 1], [6, 1]] }, "account", 2],
  ["nobody can sign", { master: 0, medium: 0 }, "locked account", null],
  ["the signers cannot reach the threshold", { master: 1, medium: 3, signers: [[5, 1]] }, "locked account", null],
];
for (const [what, setup, kind, signaturesNeeded] of accounts) {
  test(`signatures an admin account needs: ${what}`, async () => {
    const ledger = fakeLedger().wasmContract(ID, upgradeable, { storage: [[symbol("admin"), address(ADMIN)]] }).account(ADMIN, setup);
    const [admin] = (await ask(ledger)).namedAdmins;
    assert.deepEqual([admin.kind, admin.signaturesNeeded], [kind, signaturesNeeded]);
  });
}

test("an admin can be a contract, or an account that no longer exists", async () => {
  const storage = [[symbol("admin"), address(OWNER)], [symbol("owner"), address(ADMIN)]];
  const { namedAdmins } = await ask(fakeLedger().wasmContract(ID, upgradeable, { storage }));
  assert.deepEqual(namedAdmins.map(({ kind, signaturesNeeded }) => [kind, signaturesNeeded]), [["contract", null], ["missing account", null]]);
});

const assetInfo = (kind, ...rest) => [enumKey("AssetInfo"), xdr.ScVal.scvVec([symbol(kind), ...rest])];
const field = (key, val) => new xdr.ScMapEntry({ key: symbol(key), val });
const usd = assetInfo("AlphaNum4", xdr.ScVal.scvMap([
  field("asset_code", xdr.ScVal.scvString("USD")),
  field("issuer", xdr.ScVal.scvBytes(Buffer.alloc(32, 4))),
]));
const token = (storage) => fakeLedger().contract(ID, xdr.ContractExecutable.contractExecutableStellarAsset(), { storage });

const powers = [
  ["no flags", 0, { canFreeze: false, canClawBack: false, needsApproval: false }],
  ["approval required", 1, { canFreeze: false, canClawBack: false, needsApproval: true }],
  ["revocable", 2, { canFreeze: true, canClawBack: false, needsApproval: false }],
  ["clawback", 8 | 2, { canFreeze: true, canClawBack: true, needsApproval: false }],
];
const fixed = [
  ["an issuer that can still sign can change its settings", { flags: 0 }, false],
  ["settings marked immutable are fixed", { flags: 4 }, true],
  ["an issuer nobody can sign for has fixed settings", { flags: 2, master: 0 }, true],
];
for (const [what, setup, powersAreFixed] of fixed) {
  test(`token powers: ${what}`, async () => {
    assert.equal((await ask(token([usd]).account(ISSUER, setup))).token.powersAreFixed, powersAreFixed);
  });
}
for (const [what, flags, expected] of powers) {
  test(`a Stellar asset is BUILT_IN_TOKEN, with what its issuer can do: ${what}`, async () => {
    const answer = await ask(token([usd]).account(ISSUER, { flags }));
    assert.equal(answer.verdict, "BUILT_IN_TOKEN");
    assert.equal(answer.code, null);
    assert.deepEqual(answer.token, { asset: "USD", issuer: ISSUER, issuerExists: true, ...expected, powersAreFixed: false });
    assert.deepEqual(answer.live, { expired: false, daysLeft: 30 });
  });
}

test("a token's admin is named too", async () => {
  const answer = await ask(token([usd, [enumKey("Admin"), address(OWNER)]]).account(ISSUER));
  assert.deepEqual(answer.namedAdmins, [{ foundUnder: "Admin", address: OWNER, kind: "contract", signaturesNeeded: null }]);
});

test("XLM has no issuer, so nobody can freeze it or claw it back", async () => {
  const answer = await ask(token([assetInfo("Native")]));
  assert.deepEqual(answer.token, {
    asset: "XLM", issuer: null, issuerExists: null, canFreeze: false, canClawBack: false, needsApproval: false, powersAreFixed: true,
  });
});

test("an issuer account that was closed has no powers, but its owner can open it again", async () => {
  const { token: found } = await ask(token([usd]));
  assert.deepEqual([found.issuerExists, found.canFreeze, found.canClawBack, found.powersAreFixed], [false, false, false, false]);
});

test("a token whose asset cannot be read gives an error, never a guess", async () => {
  await assert.rejects(ask(token([])), { name: "LookupError" });
});

test("a contract that runs code held by another contract is CHANGEABLE, and says who controls it", async () => {
  const reference = new xdr.ContractExecutableExternalRef({ executableOwner: address(OWNER).address(), tag: "v1" });
  const ledger = fakeLedger().contract(ID, xdr.ContractExecutable.contractExecutableExternalRef(reference));
  ledger.contractData(OWNER, xdr.ScVal.scvExecutableTag("v1"), xdr.ScVal.scvBytes(Buffer.alloc(32, 0xcd)), LEDGER + 2 * DAY);
  const answer = await ask(ledger, { knownCode: "ab".repeat(32) });
  assert.equal(answer.verdict, "CHANGEABLE");
  assert.deepEqual(answer.code, { id: "cd".repeat(32), changeRoutes: ["code-held-by-another-contract"], controlledBy: OWNER, callsOtherContracts: null });
  assert.equal(answer.changedSinceKnown, true);
  assert.deepEqual(answer.live, { expired: false, daysLeft: 2 });
});

test("a whole lookup is at most two reads", async () => {
  const ledger = fakeLedger().wasmContract(ID, upgradeable, { storage: [[symbol("admin"), address(ADMIN)]] }).account(ADMIN);
  await ask(ledger);
  assert.equal(ledger.reads.length, 2);
});
