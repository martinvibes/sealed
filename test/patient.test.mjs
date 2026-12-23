// When Stellar is busy, a payment can be turned away for bidding too low a fee. It was never accepted, so the same signed
// payment is sent again. These tests pin when that happens, and that nothing else is ever sent twice.
import test from "node:test";
import assert from "node:assert/strict";
import { patient } from "../src/patient.mjs";

const TURNED_AWAY = {
  success: false,
  transaction: "",
  network: "stellar:testnet",
  errorReason: "settle_exact_stellar_transaction_submission_failed",
  errorMessage: "Soroban RPC sendTransaction returned status ERROR (txInsufficientFee)",
};
const SETTLED = { success: true, transaction: "a-transaction", network: "stellar:testnet" };

/** A facilitator that gives these outcomes in turn. An Error is thrown, as the HTTP client does; anything else is returned. */
function facilitator(...outcomes) {
  const asked = [];
  return {
    asked,
    getSupported: async () => "supported",
    verify: async () => "verified",
    async settle(...request) {
      asked.push(request);
      const outcome = outcomes[asked.length - 1];
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
  };
}
const thrown = (outcome) => Object.assign(new Error(outcome.errorMessage), outcome);
const noWait = { waits: [0, 0, 0] };

for (const [how, outcome] of [["returned", TURNED_AWAY], ["thrown", thrown(TURNED_AWAY)]]) {
  test(`a payment turned away for a low fee is sent again, unchanged (${how})`, async () => {
    const inner = facilitator(outcome, outcome, SETTLED);
    const payment = { signed: "once" };
    const price = { amount: "100000" };
    assert.deepEqual(await patient(inner, noWait).settle(payment, price), SETTLED);
    assert.equal(inner.asked.length, 3);
    for (const [sent, asked] of inner.asked) {
      assert.equal(sent, payment);
      assert.equal(asked, price);
    }
  });
}

test("it gives up after the last wait, and passes the refusal on", async () => {
  const returned = facilitator(TURNED_AWAY, TURNED_AWAY, TURNED_AWAY, TURNED_AWAY, SETTLED);
  assert.deepEqual(await patient(returned, noWait).settle(), TURNED_AWAY);
  assert.equal(returned.asked.length, 4);
  const error = thrown(TURNED_AWAY);
  await assert.rejects(patient(facilitator(error, error, error, error), noWait).settle(), error);
});

for (const [what, outcome] of [
  ["a payment that settled", SETTLED],
  ["a transaction that failed on the ledger", { ...TURNED_AWAY, errorReason: "settle_exact_stellar_transaction_failed", transaction: "a-transaction" }],
  ["a submission refused for another reason", { ...TURNED_AWAY, errorMessage: "Soroban RPC sendTransaction returned status ERROR (txBadAuth)" }],
  ["a facilitator that cannot be reached", new Error("fetch failed")],
]) {
  test(`${what} is not sent again`, async () => {
    const inner = facilitator(outcome, SETTLED);
    if (outcome instanceof Error) await assert.rejects(patient(inner, noWait).settle(), outcome);
    else assert.deepEqual(await patient(inner, noWait).settle(), outcome);
    assert.equal(inner.asked.length, 1);
  });
}

test("the waits fit inside a payment's lifetime, with time left to answer", async () => {
  const { WAITS } = await import("../src/patient.mjs");
  const { LIFETIME_SECONDS } = await import("../src/routes.mjs");
  assert.ok(WAITS.reduce((sum, ms) => sum + ms, 0) <= (LIFETIME_SECONDS * 1000) / 3);
});

test("the other calls go straight through", async () => {
  const wrapped = patient(facilitator(), noWait);
  assert.equal(await wrapped.getSupported(), "supported");
  assert.equal(await wrapped.verify(), "verified");
});
