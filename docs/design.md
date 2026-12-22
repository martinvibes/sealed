# Sealed: design

22 December 2026. Approved by Martin the same evening, before any code was written.

## What it is

Sealed is a paid API on Stellar. An AI agent sends a contract address and pays $0.01 in USDC. It gets back whether that contract's code can be replaced after the agent decides to trust it, and who appears to hold that power.

**The problem.** A person might read a contract once and trust it. On Stellar, many contracts can swap their own code later, at the same address. An agent that approved the old code has no simple way to know this, or to notice when it happens.

**Who pays.** Agents and bots about to deposit into, approve, or call a contract they did not write. They pay again later to ask "has it changed since I last looked?"

## Why this one

- **It is common.** In three small samples of recent mainnet activity, 21 of 27, 24 of 39 and 31 of 41 contracts could replace their own code. That is roughly 6 to 8 in 10.
- **Often one signature is enough.** In the third sample, 9 of the 31 changeable contracts name an admin account that needs only one signature.
- **Part of it is new.** Since Protocol 28 (CAP-0085), a contract can run code that a different contract controls. The controlling contract can change it at any time.
- **It looks open.** A keyword search of 2,230 paid Stellar endpoints found contract checks for Ethereum-style chains and none for Soroban.

The samples are small. The build includes a larger, repeatable survey, and only its numbers go in the README and the video.

## The request

`POST /check`, $0.01.

| Field | Required | Meaning |
| --- | --- | --- |
| `contract` | yes | A Stellar contract address (`C...`) |
| `knownCode` | no | The code ID from an earlier answer. Sealed says whether the code has changed since |
| `network` | no | `mainnet` (default) or `testnet`: where to look the contract up |

`network` is separate from the network the payment is made on. The same request therefore gives the same kind of answer in the testnet and mainnet Wasit runs.

## The answer

Always 200, always paid for. Values below are illustrative.

```json
{
  "contract": "C...",
  "verdict": "CHANGEABLE",
  "summary": "This contract can replace its own code. It names one admin account, which needs 1 signature.",
  "code": { "id": "9f3c...", "changeRoutes": ["self-upgrade"], "callsOtherContracts": true },
  "changedSinceKnown": null,
  "namedAdmin": { "foundUnder": "Admin", "address": "G...", "signaturesNeeded": 1 },
  "token": null,
  "live": { "callableNow": true, "daysLeft": 69.9 },
  "limits": ["The admin is the one the contract names in its storage. Sealed does not prove it controls upgrades."],
  "readFrom": { "network": "mainnet", "ledger": 66135357 }
}
```

| Verdict | When |
| --- | --- |
| `SEALED` | The code contains no instruction to replace itself |
| `CHANGEABLE` | It contains one, or the contract runs code held by another contract (`code-by-reference`) |
| `BUILT_IN_TOKEN` | A standard Stellar asset contract. The code is part of the network, so Sealed reports what the issuer can do: freeze, claw back, require approval |
| `NOT_FOUND` | No live contract at that address. It never existed, or was archived long ago |

## What is refused, and never charged

| Case | Answer |
| --- | --- |
| No `contract`, or not a valid contract address | 400 |
| A `G...` account address, with a message saying it is an account. **This is the X402-11 reject case**, because it is a mistake an agent could really make | 400 |
| A malformed `knownCode`, or an unknown `network` | 400 |
| The chain data source fails or times out, or the code cannot be read | 502 |

All checks run inside the handler, after the payment middleware.

## Approaches

| Approach | Trade-off |
| --- | --- |
| **1. Read the contract's published code and storage (chosen)** | Fast, needs no key, same input gives the same answer. Shows that the power exists, not every condition on it |
| 2. Simulate an upgrade call | Closer to proof, but every contract names its upgrade function differently, and it overlaps with Tilik |
| 3. Ask an AI model to review the code | Impressive on video, but slow, costs money per call, needs a key, and can be wrong with confidence |

**Combining it with payment preflight.** We keep the useful half. Preflight asks "will this work right now?", so Sealed also reports whether the contract can be called now and how many days it has left. We leave out "can this address receive USDC?", because Peeza already sells exactly that and it would blur the pitch.

## How it works

1. Check the request.
2. Read the contract's record from a public Stellar RPC server.
3. Read, in one more call, the code plus the admin or issuer account.
4. List what the code imports. Two host functions mean it can change itself: `update_current_contract_wasm` and `update_current_contract_executable_ref`. The code is inspected, never run.
5. Build the answer.

**Data source.** `https://mainnet.sorobanrpc.com` (the one the starter already names), with a second public server as backup. Neither needed a key when tested. Each attempt is limited to 4 seconds and the whole lookup to 10. Both providers' terms still need to be read before the build.

**Files.** No new dependencies.

| File | Job |
| --- | --- |
| `src/routes.mjs` | The paid route: validate, look up, answer |
| `src/ledger.mjs` | Talk to the RPC servers, with timeout and backup |
| `src/sealed.mjs` | Turn chain records into a verdict. No network access, so it is easy to test |
| `scripts/survey.mjs` | The repeatable mainnet survey |
| `test/` | Offline tests for every verdict, every refusal, and a source failure |
| `wasit.config.json`, `README.md`, `UX-SESSION.md` | Wasit setup, docs, the running log |

## Honest limits (these go in the README)

- **Sealed does not mean safe.** A sealed contract can still have bugs.
- **It can still depend on something changeable.** Most sealed contracts in the samples call other contracts, so the answer says when that is the case.
- **The named admin is a clue, not proof.** It is read from common storage names such as `Admin` and `Owner`. If none is found, Sealed says so.
- **"Changeable" is not an accusation.** Upgrades are also how teams fix security bugs.

## Not doing

A front end, accounts, a safety score, alerts, reviews of code quality, or following calls into other contracts. A live deployment comes only after every required check passes.

**It would be a failure if** Sealed ever called a changeable contract sealed, charged for an answer it could not give, or slipped past the deadline because of an extra feature.

## The demo moment

On testnet: ask about a contract and note its code ID. Upgrade the contract. Ask again with `knownCode`, and Sealed answers `changedSinceKnown: true`. This needs a small test contract, so it is a bonus after the required checks pass.

## Order of work

1. Repo from the starter, receiving addresses, first commit.
2. Verdict logic and tests, then the route, on a branch.
3. Runs A, B and C, then the pull request and CI.
4. Survey, README, UX session, report.
5. Bonus, only if time allows: the live swap demo, then a deployment.

## Calls I made, for Martin to check

- The name `Sealed` and the route `/check`.
- Mainnet as the default place to look.
- Admin and signature count included, because it answers "who can do this?"
- `knownCode` included, because it gives agents a reason to pay more than once.

## What changed while building

Added on 22 December 2026, after the code. The text above is kept as it was approved.

| Design | Built | Why |
| --- | --- | --- |
| `namedAdmin`, one | `namedAdmins`, a list, each with a `kind` | Contracts can store more than one, and an admin can be a contract or a closed account |
| `code-by-reference` | `code-held-by-another-contract` and `self-upgrade-by-reference` | They are two cases: running another contract's code now, and being able to switch to it |
| `live.callableNow` | `live.expired` | It was wrong. Since Protocol 23 the next call restores an expired contract (CAP-0066) |
| Issuer powers as they are today | Also `powersAreFixed` | An issuer that cannot freeze today may be able to give itself that power tomorrow |
| Not covered | A 502 for a ledger function Sealed does not know | A later protocol could add another way to replace code |
| `src/sealed.mjs` | `src/inspect.mjs` and `src/explain.mjs` | The facts and the words around them are tested apart |
| Survey: roughly 6 to 8 in 10 | 64 of 99 | The larger sample |

**The providers' terms.** `mainnet.sorobanrpc.com` says it is free, needs no registration, and allows 60 requests in 10
seconds. A lookup makes at most two. `rpc.lightsail.network` says rate limits apply to its public endpoints, without giving
a number, and offers a paid plan. This comes from the front page of each; neither says anything about commercial use.
