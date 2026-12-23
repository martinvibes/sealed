// What a request must look like. The paid route and the web page refuse the same things, with the same words.
import { StrKey } from "@stellar/stellar-sdk";

/** Why this request is refused, or undefined when it is fine. */
export function problemWith({ contract, knownCode, network }) {
  if (typeof contract !== "string") return "contract is required: a Stellar contract address (C...)";
  if (StrKey.isValidEd25519PublicKey(contract)) return "contract is an account address (G...), not a contract address (C...)";
  if (!StrKey.isValidContract(contract)) return "contract is not a valid Stellar contract address (C...)";
  if (knownCode !== undefined && !(typeof knownCode === "string" && /^[0-9a-f]{64}$/i.test(knownCode))) {
    return "knownCode must be the code.id of an earlier answer";
  }
  if (!["mainnet", "testnet"].includes(network)) return 'network must be "mainnet" or "testnet"';
  return undefined;
}
