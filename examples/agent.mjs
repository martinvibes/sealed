// An agent that pays $0.01 in test USDC for one answer:
//   STELLAR_PRIVATE_KEY=<a testnet-only key> node examples/agent.mjs C...
// The wallet needs test USDC on Stellar testnet. Never use a key that holds real money.
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";

const url = process.env.SEALED_URL ?? "https://sealed-stellar.vercel.app/check";
const body = JSON.stringify({ contract: process.argv[2] });
const ask = (headers) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });

const signer = createEd25519Signer(process.env.STELLAR_PRIVATE_KEY, "stellar:testnet");
const client = new x402HTTPClient(new x402Client().register("stellar:testnet", new ExactStellarScheme(signer)));

const price = await ask(); // 402: the price, and where to pay
const payment = await client.createPaymentPayload(client.getPaymentRequiredResponse((name) => price.headers.get(name)));
const paid = await ask(client.encodePaymentSignatureHeader(payment)); // the same request, with the signed payment
const { verdict, summary, code } = await paid.json();

console.log(paid.status, verdict, summary);
if (verdict !== "SEALED") console.log("Keep this code id and send it as knownCode next time:", code?.id);
