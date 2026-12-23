// Sealed's routes, as an Express router: one free route (/health) and one paid route (POST /check). Kept apart from
// server.mjs so the tests can run them against a stand-in facilitator and a ledger in memory, without a network.
// server.mjs creates the Express app and mounts this router. Not named app.mjs or index.mjs: hosts such as Vercel
// take app.*, index.* and server.* (also under src/) as the entrypoint, and the entrypoint must import express.
//
// Who pays for what: the payment middleware verifies the payment, runs the handler, and settles only an answer below
// 400. So a request we refuse (400) and a lookup that fails (502) are never charged. An account address sent in place
// of a contract is the `reject` case in wasit.config.json, which Wasit's check X402-11 sends to prove it.
// Note: @x402/express settles every answer below 400, redirects included. Refuse with 4xx or 5xx only.
import express from "express";
import { paymentMiddlewareFromConfig } from "@x402/express";
import { ExactStellarScheme } from "@x402/stellar/exact/server";
import { StrKey } from "@stellar/stellar-sdk";
import { explain } from "./explain.mjs";
import { LookupError, inspect } from "./inspect.mjs";
import { createLedger } from "./ledger.mjs";

export const PRICE = "$0.01"; // keep it low: on mainnet the run pays it with your own funds
export const LIFETIME_SECONDS = 60; // how long a signed payment stays valid (maxTimeoutSeconds); X402-11 needs 30 to 300
export const ROUTE = "/check";
const LOOKUP_MS = 10_000; // for the whole lookup, well inside the payment's lifetime

/** Why this request is refused, or undefined when it is fine. */
function problemWith({ contract, knownCode, network }) {
  if (typeof contract !== "string") return "contract is required: a Stellar contract address (C...)";
  if (StrKey.isValidEd25519PublicKey(contract)) return "contract is an account address (G...), not a contract address (C...)";
  if (!StrKey.isValidContract(contract)) return "contract is not a valid Stellar contract address (C...)";
  if (knownCode !== undefined && !(typeof knownCode === "string" && /^[0-9a-f]{64}$/i.test(knownCode))) {
    return "knownCode must be the code.id of an earlier answer";
  }
  if (!["mainnet", "testnet"].includes(network)) return 'network must be "mainnet" or "testnet"';
  return undefined;
}

export function createRoutes({ facilitatorClient, network, payTo, read = createLedger().read }) {
  const router = express.Router();

  // Free: Wasit waits for this address before a run (service.ready in wasit.config.json).
  router.get("/health", (_req, res) => res.json({ ok: true, network }));

  router.use(
    paymentMiddlewareFromConfig(
      {
        [`POST ${ROUTE}`]: {
          accepts: { scheme: "exact", price: PRICE, network, payTo, maxTimeoutSeconds: LIFETIME_SECONDS },
        },
      },
      facilitatorClient,
      [{ network, server: new ExactStellarScheme() }],
    ),
  );

  // Paid. `network` here is where the contract is looked up. It has nothing to do with the network the payment is on.
  router.post(ROUTE, express.json({ limit: "16kb" }), async (req, res) => {
    const { contract, knownCode, network: lookIn = "mainnet" } = req.body ?? {};
    const problem = problemWith({ contract, knownCode, network: lookIn });
    if (problem) return res.status(400).json({ error: problem });
    const deadline = AbortSignal.timeout(LOOKUP_MS);
    try {
      const facts = await inspect({ contract, knownCode, network: lookIn }, (where, keys) => read(where, keys, deadline));
      return res.json(explain(facts));
    } catch (error) {
      if (error instanceof LookupError) return res.status(502).json({ error: `${error.message}. You were not charged.` });
      throw error;
    }
  });

  // A body that is not JSON, or too large, gets a short JSON error (no stack trace). An error answer is never settled.
  router.use((error, _req, res, _next) => {
    const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 500 ? error.status : 500;
    res.status(status).json({ error: status === 500 ? "internal error" : "bad request" });
  });

  return router;
}
