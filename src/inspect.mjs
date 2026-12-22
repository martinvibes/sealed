// Can the code at a contract address change after someone trusts it? Read from public ledger entries, never run.
//
// A contract reaches the ledger only through host functions, and its WebAssembly lists the ones it uses as imports.
// So code without the upgrade imports has no way to replace itself. Their short names come from the Soroban host's
// env.json (stellar/rs-soroban-env): module "l" is the ledger, module "d" is calls to other contracts.
import { Contract, xdr } from "@stellar/stellar-sdk";

const CHANGE_IMPORTS = {
  "l.6": "self-upgrade", // update_current_contract_wasm
  "l.j": "self-upgrade-by-reference", // update_current_contract_executable_ref (CAP-0085, Protocol 28)
};
const CALL_IMPORTS = ["d._", "d.0"]; // call, try_call
const LEDGERS_A_DAY = 17_280; // one ledger closes about every 5 seconds

/** The chain could not be read, or what it holds could not be understood. The route answers 502: never charged. */
export class LookupError extends Error {
  name = "LookupError";
}

function importsOf(wasm) {
  try {
    // Compiled to read its import list. It is never instantiated, so none of it runs.
    return WebAssembly.Module.imports(new WebAssembly.Module(wasm)).map(({ module, name }) => `${module}.${name}`);
  } catch {
    throw new LookupError("the contract's code could not be read");
  }
}

function liveness(ledger, ...liveUntil) {
  const left = Math.min(...liveUntil) - ledger;
  return { callableNow: left >= 0, daysLeft: Math.max(0, Math.round((left / LEDGERS_A_DAY) * 10) / 10) };
}

/**
 * @param request `contract` (C...), `network` ("mainnet" or "testnet"), and `knownCode`: a code id from an earlier answer.
 * @param read reads ledger entries: (network, keys) => { ledger, get(key) => { data, liveUntil } | undefined }.
 */
export async function inspect({ contract, network, knownCode }, read) {
  const instanceKey = new Contract(contract).getFootprint();
  const first = await read(network, [instanceKey]);
  const answer = {
    contract,
    verdict: "NOT_FOUND",
    code: null,
    changedSinceKnown: null,
    live: { callableNow: false, daysLeft: 0 },
    readFrom: { network, ledger: first.ledger },
  };
  const found = first.get(instanceKey);
  if (!found) return answer;

  const hash = found.data.contractData().val().instance().executable().wasmHash();
  const codeKey = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash }));
  const second = await read(network, [codeKey]);
  const code = second.get(codeKey);
  if (!code) throw new LookupError("the contract's code is not on the ledger (it may be archived)");

  const imports = importsOf(code.data.contractCode().code());
  const changeRoutes = Object.keys(CHANGE_IMPORTS).filter((name) => imports.includes(name)).map((name) => CHANGE_IMPORTS[name]);
  const id = hash.toString("hex");
  answer.verdict = changeRoutes.length > 0 ? "CHANGEABLE" : "SEALED";
  answer.code = { id, changeRoutes, callsOtherContracts: CALL_IMPORTS.some((name) => imports.includes(name)) };
  if (knownCode !== undefined) answer.changedSinceKnown = knownCode.toLowerCase() !== id;
  answer.live = liveness(first.ledger, found.liveUntil, code.liveUntil);
  return answer;
}
