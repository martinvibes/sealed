// How many of the contracts people call on Stellar mainnet can change their own code? Run it: node scripts/survey.mjs
//
// It takes ledgers evenly spread over the last days, collects the contracts called directly in each, and asks
// Sealed's own inspect() about every one. Public data only: no key, no payment, nothing signed. About a minute.
// Reading a sample means a busy contract is more likely to be found than a quiet one: this is about contracts in use.
import { setTimeout as sleep } from "node:timers/promises";
import { Address, xdr } from "@stellar/stellar-sdk";
import { inspect } from "../src/inspect.mjs";
import { createLedger } from "../src/ledger.mjs";

const HORIZON = "https://horizon.stellar.org";
const DAYS = Number(process.argv[2] ?? 7);
const POINTS = Number(process.argv[3] ?? 120); // ledgers to look at
const LEDGERS_A_DAY = 17_280;
const READS_A_SECOND = 5; // the public server allows 60 requests in 10 seconds

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** Runs `job` on every item, `width` at a time. */
async function inParallel(items, width, job) {
  const queue = [...items];
  await Promise.all(Array.from({ length: width }, async () => {
    while (queue.length > 0) await job(queue.shift());
  }));
}

/** The contract an operation calls, or undefined: Horizon gives the call's parameters, the first is the contract. */
function calledContract(operation) {
  if (operation.type !== "invoke_host_function" || operation.function !== "HostFunctionTypeHostFunctionTypeInvokeContract") return undefined;
  const id = Address.fromScVal(xdr.ScVal.fromXDR(operation.parameters[0].value, "base64")).toString();
  return id.startsWith("C") ? id : undefined;
}

const { read } = createLedger();
let nextRead = Date.now();
const pacedRead = async (...request) => {
  const wait = nextRead - Date.now();
  nextRead = Math.max(nextRead, Date.now()) + 1000 / READS_A_SECOND;
  if (wait > 0) await sleep(wait);
  return read(...request);
};
const answers = [];
const errors = [];
async function check(contract) {
  try {
    answers.push(await inspect({ contract, network: "mainnet" }, pacedRead));
  } catch (error) {
    errors.push(`${contract}: ${error.message}${error.cause ? ` (${error.cause})` : ""}`);
  }
}

const latest = (await getJson(HORIZON)).history_latest_ledger;
const step = Math.floor((DAYS * LEDGERS_A_DAY) / POINTS);
const points = Array.from({ length: POINTS }, (_, n) => latest - 1 - n * step);
const checks = new Map(); // contract → its check, started as soon as the contract is first seen
let calls = 0;
let pagesFailed = 0;
await inParallel(points, 4, async (ledger) => {
  try {
    // From the end of the ledger backwards: contract calls are applied after the classic payments.
    const cursor = (BigInt(ledger) + 1n) << 32n;
    const page = await getJson(`${HORIZON}/operations?order=desc&limit=200&cursor=${cursor}`);
    for (const id of page._embedded.records.map(calledContract)) {
      if (!id) continue;
      calls += 1;
      if (!checks.has(id)) checks.set(id, check(id));
    }
  } catch {
    pagesFailed += 1;
  }
});
await Promise.all(checks.values());
console.log(`${POINTS} ledgers from the last ${DAYS} days, up to ledger ${latest}: ${calls} calls to ${checks.size} contracts (${pagesFailed} pages failed)`);

const count = (list, test) => list.filter(test).length;
const ofKind = (verdict) => answers.filter((answer) => answer.verdict === verdict);
const [changeable, sealed] = [ofKind("CHANGEABLE"), ofKind("SEALED")];
const percent = (part, whole) => (whole === 0 ? "none" : `${Math.round((100 * part) / whole)}%`);
const own = changeable.length + sealed.length;
const fewest = (answer) => Math.min(...answer.namedAdmins.map((admin) => admin.signaturesNeeded ?? Infinity));
console.log(`
Contracts with their own code: ${own}
  can change it:               ${changeable.length} (${percent(changeable.length, own)})
  cannot:                      ${sealed.length}, of which ${count(sealed, (a) => a.code.callsOtherContracts)} can call other contracts
Among those that can change:
  one signature is enough for a named admin: ${count(changeable, (a) => fewest(a) === 1)}
  every named admin account needs two or more: ${count(changeable, (a) => fewest(a) > 1 && fewest(a) < Infinity)}
  only contracts or unusable accounts named: ${count(changeable, (a) => a.namedAdmins.length > 0 && fewest(a) === Infinity)}
  no admin found in the usual places:        ${count(changeable, (a) => a.namedAdmins.length === 0)}
  run or can switch to another contract's code: ${count(changeable, (a) => a.code.changeRoutes.some((route) => route !== "self-upgrade"))}
Built-in tokens: ${ofKind("BUILT_IN_TOKEN").length}, of which ${count(ofKind("BUILT_IN_TOKEN"), (a) => a.token.canFreeze)} can be frozen
Not found: ${ofKind("NOT_FOUND").length}. Could not be read: ${errors.length}`);
for (const error of errors) console.log(`  ${error}`);
