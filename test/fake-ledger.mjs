// A small ledger in memory, holding real XDR entries, so the tests need no network.
import { Address, Keypair, StrKey, xdr } from "@stellar/stellar-sdk";

export const LEDGER = 1_000_000;
/** 17,280 ledgers of 5 seconds are one day. */
export const DAY = 17_280;

export const contractId = (n) => StrKey.encodeContract(Buffer.alloc(32, n));
export const accountId = (n) => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, n));
const symbol = (text) => xdr.ScVal.scvSymbol(text);
export const address = (id) => new Address(id).toScVal();

/** A valid WebAssembly module that imports the named host functions (for example "l.6") and does nothing. */
export function wasmImporting(...names) {
  const text = (s) => [s.length, ...Buffer.from(s)];
  const section = (id, bytes) => [id, bytes.length, ...bytes];
  const imports = names.flatMap((name) => {
    const [module, field] = name.split(".");
    return [...text(module), ...text(field), 0x00, 0x00];
  });
  return Buffer.from([
    ...[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
    ...section(1, [1, 0x60, 0, 0]), // one function type: no arguments, no result
    ...section(2, [names.length, ...imports]),
  ]);
}

export function fakeLedger() {
  const entries = new Map();
  const put = (key, data, liveUntil) => entries.set(key.toXDR("base64"), { data, liveUntil });
  const reads = [];

  const contractData = (id, key, val, liveUntil) => {
    const contract = new Address(id).toScAddress();
    const durability = xdr.ContractDataDurability.persistent();
    put(
      xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract, key, durability })),
      xdr.LedgerEntryData.contractData(
        new xdr.ContractDataEntry({ ext: new xdr.ExtensionPoint(0), contract, key, durability, val }),
      ),
      liveUntil,
    );
  };

  const ledger = {
    reads,
    /** storage: a list of [ScVal key, ScVal value]. */
    contract(id, executable, { storage = [], liveUntil = LEDGER + 30 * DAY } = {}) {
      const map = storage.map(([key, val]) => new xdr.ScMapEntry({ key, val }));
      const instance = new xdr.ScContractInstance({ executable, storage: map });
      contractData(id, xdr.ScVal.scvLedgerKeyContractInstance(), xdr.ScVal.scvContractInstance(instance), liveUntil);
      return ledger;
    },
    /** A contract with its own code. `hash` is the byte its 32-byte code hash is filled with. */
    wasmContract(id, wasm, { hash = 0xab, codeLiveUntil = LEDGER + 30 * DAY, ...options } = {}) {
      const wasmHash = Buffer.alloc(32, hash);
      ledger.contract(id, xdr.ContractExecutable.contractExecutableWasm(wasmHash), options);
      if (wasm) {
        put(
          xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: wasmHash })),
          xdr.LedgerEntryData.contractCode(
            new xdr.ContractCodeEntry({ ext: new xdr.ContractCodeEntryExt(0), hash: wasmHash, code: wasm }),
          ),
          codeLiveUntil,
        );
      }
      return ledger;
    },
    contractData,
    account(id, { master = 1, medium = 0, signers = [], flags = 0 } = {}) {
      const publicKey = Keypair.fromPublicKey(id);
      put(
        xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: publicKey.xdrAccountId() })),
        xdr.LedgerEntryData.account(
          new xdr.AccountEntry({
            accountId: publicKey.xdrAccountId(),
            balance: xdr.Int64.fromString("10000000"),
            seqNum: xdr.Int64.fromString("1"),
            numSubEntries: signers.length,
            inflationDest: null,
            flags,
            homeDomain: "",
            thresholds: Buffer.from([master, 0, medium, 0]),
            signers: signers.map(
              ([n, weight]) =>
                new xdr.Signer({ key: xdr.SignerKey.signerKeyTypeEd25519(Buffer.alloc(32, n)), weight }),
            ),
            ext: new xdr.AccountEntryExt(0),
          }),
        ),
      );
      return ledger;
    },
    /** The interface src/ledger.mjs gives: the current ledger, and the entry of a key when it exists. */
    async read(network, keys) {
      reads.push({ network, keys: keys.length });
      return { ledger: LEDGER, get: (key) => entries.get(key.toXDR("base64")) };
    },
  };
  return ledger;
}

export { symbol };
