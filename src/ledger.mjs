// Reads public ledger entries from Stellar RPC servers. No key, nothing signed. A backup is asked when one fails.
import { xdr } from "@stellar/stellar-sdk";
import { LookupError } from "./inspect.mjs";

/** Public servers that need no key, from Stellar's provider list. The first is asked; the next only if it fails. */
export const SOURCES = {
  mainnet: ["https://mainnet.sorobanrpc.com", "https://rpc.lightsail.network"],
  testnet: ["https://soroban-testnet.stellar.org"],
};
const ATTEMPT_MS = 4_000; // for one server

async function ask(url, keys, fetch, signal) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLedgerEntries", params: { keys } }),
    signal,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { result } = await response.json();
  if (!Number.isInteger(result?.latestLedger) || !Array.isArray(result.entries)) throw new Error("no entries in the answer");
  // A key that is not on the ledger is left out of the answer, so it is missing from this map too.
  const entries = new Map(
    result.entries.map((entry) => [
      entry.key,
      { data: xdr.LedgerEntryData.fromXDR(entry.xdr, "base64"), liveUntil: entry.liveUntilLedgerSeq },
    ]),
  );
  return { ledger: result.latestLedger, get: (key) => entries.get(key.toXDR("base64")) };
}

export function createLedger({ sources = SOURCES, fetch = globalThis.fetch, attemptMs = ATTEMPT_MS } = {}) {
  return {
    /** Reads these keys from `network`. `deadline` is an optional AbortSignal: the caller's limit for all its reads. */
    async read(network, keys, deadline) {
      const encoded = keys.map((key) => key.toXDR("base64"));
      const reasons = [];
      for (const url of sources[network]) {
        const attempt = AbortSignal.timeout(attemptMs);
        try {
          return await ask(url, encoded, fetch, deadline ? AbortSignal.any([deadline, attempt]) : attempt);
        } catch (error) {
          reasons.push(`${new URL(url).host}: ${error.message}`);
          if (deadline?.aborted) break;
        }
      }
      throw new LookupError(`Stellar ${network} could not be read just now`, { cause: reasons.join("; ") });
    },
  };
}
