// Can the code at a contract address change after someone trusts it? Read from public ledger entries, never run.
//
// A contract reaches the ledger only through host functions, and its WebAssembly lists the ones it uses as imports.
// So code without the upgrade imports has no way to replace itself. Their short names come from the Soroban host's
// env.json (stellar/rs-soroban-env): module "l" is the ledger, module "d" is calls to other contracts.
import { Address, Contract, Keypair, StrKey, scValToNative, xdr } from "@stellar/stellar-sdk";

const CHANGE_IMPORTS = {
  "l.6": "self-upgrade", // update_current_contract_wasm
  "l.j": "self-upgrade-by-reference", // update_current_contract_executable_ref (CAP-0085, Protocol 28)
};
const CALL_IMPORTS = ["d._", "d.0"]; // call, try_call
// Every module, and every function of the ledger module, up to Protocol 30. A later function could be a new way to
// replace code, so code that uses one gets an error until it is added here. It is never called sealed.
const KNOWN_MODULES = "ximvldbcatp";
const KNOWN_LEDGER_FUNCTIONS = "_0123456789abcdefghij";
const ADMIN_NAMES = /^(admin|administrator|owner|upgrader|governor|governance)$/i;
const LEDGERS_A_DAY = 17_280; // one ledger closes about every 5 seconds

/** The chain could not be read, or what it holds could not be understood. The route answers 502: never charged. */
export class LookupError extends Error {
  name = "LookupError";
}

function importsOf(wasm) {
  let imports;
  try {
    // Compiled to read its import list. It is never instantiated, so none of it runs.
    imports = WebAssembly.Module.imports(new WebAssembly.Module(wasm));
  } catch {
    throw new LookupError("the contract's code could not be read");
  }
  for (const { module, name } of imports) {
    if (!KNOWN_MODULES.includes(module) || (module === "l" && !KNOWN_LEDGER_FUNCTIONS.includes(name))) {
      throw new LookupError(`the contract uses a host function Sealed does not know yet (${module}.${name})`);
    }
  }
  return imports.map(({ module, name }) => `${module}.${name}`);
}

/** Expired is not gone: since Protocol 23 the next call restores an expired contract, for a higher fee (CAP-0066). */
function liveness(ledger, ...liveUntil) {
  const left = Math.min(...liveUntil) - ledger;
  return { expired: left < 0, daysLeft: Math.max(0, Math.round((left / LEDGERS_A_DAY) * 10) / 10) };
}

const accountKey = (id) => xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(id).xdrAccountId() }));
const isAccount = (id) => StrKey.isValidEd25519PublicKey(id);

/** The name of a storage key: the symbol itself, or the first part of a Rust enum key such as `DataKey::Admin`. */
function nameOf(key) {
  const inner = key.switch().name === "scvVec" ? key.vec()?.[0] : key;
  return inner?.switch().name === "scvSymbol" ? inner.sym().toString() : undefined;
}

/** The addresses the contract stores under a name such as Admin or Owner. A clue to who is in charge, not a proof. */
function adminsIn(storage) {
  return storage
    .map((entry) => ({ foundUnder: nameOf(entry.key()), val: entry.val() }))
    .filter(({ foundUnder, val }) => ADMIN_NAMES.test(foundUnder ?? "") && val.switch().name === "scvAddress")
    .map(({ foundUnder, val }) => ({ foundUnder, address: Address.fromScVal(val).toString() }));
}

/** The fewest signatures that reach the medium threshold, which a contract call or a change of issuer
 *  settings needs. Null: out of reach. */
function signaturesNeeded(account) {
  const [master, , medium] = account.thresholds();
  const weights = [master, ...account.signers().map((signer) => signer.weight())].filter((w) => w > 0).sort((a, b) => b - a);
  let sum = 0;
  for (const [index, weight] of weights.entries()) {
    sum += weight;
    if (sum >= medium) return index + 1;
  }
  return null;
}

function describeAdmin({ foundUnder, address }, entries) {
  if (!isAccount(address)) return { foundUnder, address, kind: "contract", signaturesNeeded: null };
  const entry = entries.get(accountKey(address));
  if (!entry) return { foundUnder, address, kind: "missing account", signaturesNeeded: null };
  const needed = signaturesNeeded(entry.data.account());
  return { foundUnder, address, kind: needed === null ? "locked account" : "account", signaturesNeeded: needed };
}

/** The asset behind a built-in token contract: { asset, issuer }, with issuer null for XLM. */
function assetIn(storage) {
  const info = storage.find((entry) => nameOf(entry.key()) === "AssetInfo")?.val().vec();
  if (!info) throw new LookupError("the token's asset could not be read");
  if (info[0].sym().toString() === "Native") return { asset: "XLM", issuer: null };
  const { asset_code: code, issuer } = scValToNative(info[1]);
  return { asset: String(code).replace(/\0+$/, ""), issuer: StrKey.encodeEd25519PublicKey(Buffer.from(issuer)) };
}

/** What the issuer can do now, and whether that is settled: fixed when marked immutable, or when nobody can sign. */
function issuerPowers({ asset, issuer }, entries) {
  const account = issuer && entries.get(accountKey(issuer))?.data.account();
  const flags = account ? account.flags() : 0;
  return {
    asset,
    issuer,
    issuerExists: issuer ? account !== undefined : null,
    canFreeze: (flags & 2) !== 0,
    canClawBack: (flags & 8) !== 0,
    needsApproval: (flags & 1) !== 0,
    powersAreFixed: issuer === null || (account !== undefined && ((flags & 4) !== 0 || signaturesNeeded(account) === null)),
  };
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
    namedAdmins: [],
    token: null,
    live: null,
    readFrom: { network, ledger: first.ledger },
  };
  const found = first.get(instanceKey);
  if (!found) return answer;

  const instance = found.data.contractData().val().instance();
  const executable = instance.executable();
  const storage = instance.storage() ?? [];
  const kind = executable.switch().name;
  const admins = adminsIn(storage);
  const accounts = new Set(admins.map((admin) => admin.address).filter(isAccount));

  // One more read brings the rest: the code (or the reference to it), and the accounts of the admins and the issuer.
  let codeKey, asset;
  if (kind === "contractExecutableStellarAsset") {
    asset = assetIn(storage);
    if (asset.issuer) accounts.add(asset.issuer);
  } else if (kind === "contractExecutableExternalRef") {
    const reference = executable.externalRef();
    codeKey = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: reference.executableOwner(),
        key: xdr.ScVal.scvExecutableTag(reference.tag()),
        durability: xdr.ContractDataDurability.persistent(),
      }),
    );
  } else {
    codeKey = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: executable.wasmHash() }));
  }
  const keys = [...(codeKey ? [codeKey] : []), ...[...accounts].map(accountKey)];
  const second = keys.length > 0 ? await read(network, keys) : undefined;
  const code = codeKey && second.get(codeKey);
  if (codeKey && !code) throw new LookupError("the contract's code is not on the ledger (it may be archived)");

  if (asset) {
    answer.verdict = "BUILT_IN_TOKEN";
    answer.token = issuerPowers(asset, second);
  } else if (kind === "contractExecutableExternalRef") {
    answer.verdict = "CHANGEABLE";
    answer.code = {
      id: code.data.contractData().val().bytes().toString("hex"),
      changeRoutes: ["code-held-by-another-contract"],
      controlledBy: Address.fromScAddress(executable.externalRef().executableOwner()).toString(),
      callsOtherContracts: null, // that code belongs to someone else and can change, so it is not read
    };
  } else {
    const imports = importsOf(code.data.contractCode().code());
    const changeRoutes = Object.keys(CHANGE_IMPORTS).filter((name) => imports.includes(name)).map((name) => CHANGE_IMPORTS[name]);
    answer.verdict = changeRoutes.length > 0 ? "CHANGEABLE" : "SEALED";
    answer.code = {
      id: executable.wasmHash().toString("hex"),
      changeRoutes,
      callsOtherContracts: CALL_IMPORTS.some((name) => imports.includes(name)),
    };
  }
  if (knownCode !== undefined && answer.code) answer.changedSinceKnown = knownCode.toLowerCase() !== answer.code.id;
  answer.namedAdmins = admins.map((admin) => describeAdmin(admin, second));
  answer.live = liveness(first.ledger, found.liveUntil, ...(code ? [code.liveUntil] : []));
  return answer;
}
