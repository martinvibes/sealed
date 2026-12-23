// The answer Sealed sells, without the payment: node scripts/look.mjs C... [mainnet|testnet] [knownCode]
import { explain } from "../src/explain.mjs";
import { inspect } from "../src/inspect.mjs";
import { createLedger } from "../src/ledger.mjs";

const [contract, network = "mainnet", knownCode] = process.argv.slice(2);
try {
  console.log(JSON.stringify(explain(await inspect({ contract, network, knownCode }, createLedger().read)), null, 2));
} catch (error) {
  console.error(`look: ${error.message}`);
  process.exitCode = 1;
}
