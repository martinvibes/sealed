// A facilitator that does not give up when Stellar is busy.
//
// At busy times the network turns away transactions that bid too low a fee, and the public testnet facilitator always bids
// the minimum. Such a transaction was never accepted, so nothing was paid. The payment's signature works only once on the
// ledger, whoever submits it, so sending the same one again cannot charge anybody twice.

export const WAITS = [3_000, 6_000, 9_000]; // milliseconds before each new try; a ledger closes about every 5 seconds

const turnedAway = (outcome) =>
  outcome?.errorReason === "settle_exact_stellar_transaction_submission_failed" &&
  /\btxInsufficientFee\b/.test(outcome.errorMessage ?? "");

/** The same facilitator, except that settle() sends a payment again when it was turned away for a low fee. */
export function patient(facilitatorClient, { waits = WAITS } = {}) {
  return {
    getSupported: (...request) => facilitatorClient.getSupported(...request),
    verify: (...request) => facilitatorClient.verify(...request),
    async settle(...request) {
      for (const wait of waits) {
        // The HTTP client throws some refusals and returns others. Both carry the same fields.
        const outcome = await facilitatorClient.settle(...request).catch((error) => {
          if (turnedAway(error)) return error;
          throw error;
        });
        if (!turnedAway(outcome)) return outcome;
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
      return facilitatorClient.settle(...request);
    },
  };
}
