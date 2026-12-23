// The part of the page that talks to Stellar, bundled for the browser by `npm run build`. Two jobs:
// look() runs Sealed's own code in the browser, reading the chain directly, so a free lookup costs this server nothing.
// openWallet() and pay() turn the browser into a paying agent, with a throwaway wallet and test money.
import { Asset, Horizon, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import { explain } from "../src/explain.mjs";
import { inspect } from "../src/inspect.mjs";
import { createLedger } from "../src/ledger.mjs";
import { problemWith } from "../src/request.mjs";
import functionNames from "./host-functions.json" with { type: "json" };
import { importsIn } from "./wasm-imports.mjs";

const TESTNET = "stellar:testnet";
const TEST_USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const ledger = createLedger();

/** The functions of the network that this code asks for, with their full names and where they are written in it. */
export const functionsIn = (code) => importsIn(code).map((entry) => ({ ...entry, title: functionNames[entry.name] ?? entry.name }));

/** Sealed's answer, and the code it was read from: null for a built-in token, or when nothing is there. */
export async function look({ contract, network, knownCode }) {
  const problem = problemWith({ contract, network, knownCode });
  if (problem) throw new Error(problem);
  let code = null;
  const read = async (where, keys) => {
    const entries = await ledger.read(where, keys, AbortSignal.timeout(12_000));
    for (const key of keys) {
      const data = entries.get(key)?.data;
      if (data?.switch().name === "contractCode") code = new Uint8Array(data.contractCode().code());
    }
    return entries;
  };
  const answer = explain(await inspect({ contract, network, knownCode }, read));
  return { answer, code };
}

/** A new testnet wallet with a dollar of test USDC. Its key stays in this tab's memory and is gone when the tab closes. */
export async function openWallet() {
  const wallet = Keypair.random();
  const address = wallet.publicKey();
  const funded = await fetch(`https://friendbot.stellar.org/?addr=${address}`, { signal: AbortSignal.timeout(40_000) });
  if (!funded.ok) throw new Error("Stellar's testnet did not give out test money just now");
  const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
  const transaction = new TransactionBuilder(await horizon.loadAccount(address), { fee: "10000", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.changeTrust({ asset: TEST_USDC }))
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: "500",
        destination: address,
        destAsset: TEST_USDC,
        destAmount: "1",
        path: [],
      }),
    )
    .setTimeout(60)
    .build();
  transaction.sign(wallet);
  try {
    const { hash } = await horizon.submitTransaction(transaction);
    return { address, secret: wallet.secret(), hash };
  } catch {
    throw new Error("the testnet exchange did not sell the wallet any test USDC just now");
  }
}

/** Buys one answer: ask, get the price, sign, ask again with the payment. `onStep(name, facts)` is told as it happens. */
export async function pay(wallet, request, onStep, url = "/check") {
  const signer = createEd25519Signer(wallet.secret, TESTNET);
  const client = new x402HTTPClient(new x402Client().register(TESTNET, new ExactStellarScheme(signer)));
  const ask = (headers) =>
    fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(45_000),
    });

  const first = await ask();
  if (first.status !== 402) throw new Error(`the API answered ${first.status} where a price was expected`);
  const required = client.getPaymentRequiredResponse((name) => first.headers.get(name), await first.json().catch(() => undefined));
  const [price] = required.accepts;
  onStep("price", { status: first.status, amount: price.amount, payTo: price.payTo });

  const payment = await client.createPaymentPayload(required);
  onStep("signed", {});

  const second = await ask(client.encodePaymentSignatureHeader(payment));
  const answer = await second.json().catch(() => ({}));
  const receipt = second.headers.has("payment-response") ? client.getPaymentSettleResponse((name) => second.headers.get(name)) : undefined;
  if (receipt?.errorReason) throw new Error("Stellar did not take the payment, so there is no answer. Try again in a minute");
  if (!second.ok) throw new Error(answer.error ?? `the API refused the payment (${second.status})`);
  onStep("paid", { status: second.status, transaction: receipt.transaction });
  return { answer, receipt };
}
