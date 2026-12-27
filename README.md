# Sealed

[![Wasit](https://github.com/martinvibes/sealed/actions/workflows/wasit.yml/badge.svg)](https://github.com/martinvibes/sealed/actions/workflows/wasit.yml)

**Can the code at this Stellar contract address change after you trust it?** Sealed answers that for $0.01 in USDC, over
[x402](https://www.x402.org), so an AI agent can ask before it deposits into, approves or calls a contract.

On Stellar, a contract can replace its own code and keep its address. In a survey of contracts in use on mainnet,
**64 of 99 could do it**, and in 20 of those the named admin needs only one signature ([the survey](#the-survey)).
An agent that checked a contract last week cannot tell from the address that it is a different program today.

**Try it: [sealed-stellar.vercel.app](https://sealed-stellar.vercel.app)**, with [docs](https://sealed-stellar.vercel.app/docs/).
Look a contract up for free, or let the page open a throwaway wallet and pay the API $0.01 in test money.

**See it in 81 seconds: [the demo video](https://sealed-stellar.vercel.app/demo.mp4)**, with sound and subtitles.

[![The page: a contract's code drawn as a seal, with the bytes that let it change standing open](public/card.png)](https://sealed-stellar.vercel.app)

## Watch it happen

One contract on testnet, `CBATY6JBO4JX27E22UCD466BFZXMQGNASTB4UJVTOAZWBTCDUMBUYXVU`, changed twice on 23 December 2026.
The address never moved. Each time, Sealed was given the code id from the answer before.

| Step | Fee it takes | Sealed says |
| --- | --- | --- |
| [Deployed](https://stellar.expert/explorer/testnet/tx/c384f23de87972bcfea3ba9f50f3d00a10058cf0177ab2d7865f6682eec414d7) | 1% | `CHANGEABLE`, by one admin with one signature |
| [Code swapped](https://stellar.expert/explorer/testnet/tx/c6d9e9bdad85fe14563572ae995ffb0a8936e519a92315e0ae8f32dd1b1c5069) | **90%** | `CHANGEABLE`, and `changedSinceKnown: true` |
| [Swapped again, to code with no upgrade function](https://stellar.expert/explorer/testnet/tx/2c4ea8f534f76b7d316b1a4588ea47891154a8e0d62a9b8f7d77dffd0d051469) | 1% | `SEALED`, and `changedSinceKnown: true` |

The contract is in [`demo/`](demo/src/lib.rs). It was made for this and holds nothing. Ask about it yourself, for free:
`node scripts/look.mjs CBATY6JBO4JX27E22UCD466BFZXMQGNASTB4UJVTOAZWBTCDUMBUYXVU testnet`

## Ask

| Address | Takes |
| --- | --- |
| `POST https://sealed-stellar.vercel.app/check` | Test money only: $0.01 a call, in USDC on Stellar testnet |
| `POST https://sealed-mainnet.vercel.app/check` | **Real USDC**: $0.01 a call, on Stellar mainnet |

[`examples/agent.mjs`](examples/agent.mjs) is a whole paying agent in under 25 lines.

| Field | Required | Meaning |
| --- | --- | --- |
| `contract` | yes | The contract address (`C...`) |
| `knownCode` | no | `code.id` from an earlier answer. Sealed says whether the code has changed since |
| `network` | no | Where to look the contract up: `mainnet` (default) or `testnet`. Separate from the network you pay on |

A real answer, from mainnet on 22 December 2026 (the code id is shortened here):

```json
{
  "contract": "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN",
  "verdict": "CHANGEABLE",
  "summary": "This contract can replace its own code. It names no admin in the usual places, so who can do this is not known.",
  "code": { "id": "25fc3060…d1a81439", "changeRoutes": ["self-upgrade"], "callsOtherContracts": true },
  "changedSinceKnown": null,
  "namedAdmins": [],
  "token": null,
  "live": { "expired": false, "daysLeft": 55.8 },
  "readFrom": { "network": "mainnet", "ledger": 66136154 },
  "limits": [
    "Sealed reads what the code is able to do. It does not say the code is safe or correct.",
    "The conditions on an upgrade, such as a vote or a waiting period, were not checked.",
    "The contracts it calls were not checked."
  ]
}
```

| Verdict | Meaning |
| --- | --- |
| `SEALED` | The code has no way to replace itself |
| `CHANGEABLE` | It can replace itself, or it runs code that another contract holds |
| `BUILT_IN_TOKEN` | A standard Stellar asset. Its code is part of the network, so `token` says what the issuer can do: freeze, claw back, require approval |
| `NOT_FOUND` | No live contract at that address |

### What is never charged

| Request | Answer |
| --- | --- |
| No `contract`, or not a valid contract address | 400 |
| An account address (`G...`) where a contract belongs. This is the mistake Wasit's X402-11 sends | 400 |
| A malformed `knownCode`, or an unknown `network` | 400 |
| The chain cannot be read, or the code cannot be understood | 502 |

The payment is verified first and settled only when the answer is below 400.

## Try it

Node 22 or later. This reads mainnet, needs no key and pays nothing:

```sh
npm ci
npm test
node scripts/look.mjs CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN
```

### Run the page

`npm run build`, then `npm start`, and open http://127.0.0.1:4413. The build bundles the part of the page that talks to
Stellar, which runs the same code as the API.

### Run the paid API on testnet

1. In `wasit.config.json`, set `environments.testnet.pinned.payTo` to your receiving address. It needs test XLM and a
   trustline to testnet USDC. [Stellar Lab](https://lab.stellar.org) does both.
2. `npm start`. Without a key, it uses the public testnet facilitator.
3. In another terminal, ask without paying. The answer is 402, with the price and the address to pay:

   ```sh
   curl -i -X POST -H 'content-type: application/json' \
     -d '{"contract":"CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN"}' http://127.0.0.1:4413/check
   ```

The seller holds no Stellar secret key. The facilitator settles each payment and pays the network fee.

When Stellar is busy it turns away transactions that bid too low a fee, and the public testnet facilitator bids the
minimum. Sealed then sends the same signed payment again, up to three times. That cannot charge anybody twice: the payment
was never accepted, and its signature works only once.

## Checked with Wasit

[Wasit](https://github.com/wasit-labs/wasit) checks that a paid API keeps its side of the deal. What was run, and what
happened, is in [UX-SESSION.md](UX-SESSION.md).

| Run, 23 to 27 December 2026 | Result |
| --- | --- |
| Testnet, all 11 checks, from the terminal | X402-01 to X402-11 pass ([its payment](https://stellar.expert/explorer/testnet/tx/8f846ceeeeeaae67b6bf0dc579d4dde8af9f8ed0457d2589bd1b8401c94a0393)) |
| Testnet, all 11 checks, on a push to `main` | X402-01 to X402-11 pass ([the run](https://github.com/martinvibes/sealed/actions/runs/51279993968)) |
| **The live site**, all 11 checks, on testnet | X402-01 to X402-11 pass ([its payment](https://stellar.expert/explorer/testnet/tx/6bf44d92403349f809ac94f4237c1cd8c29fc5653b9601d28eb334d8a6410682)) |
| **Mainnet, all 11 checks**, from the terminal, 26 December | X402-01 to X402-11 pass ([its payment](https://stellar.expert/explorer/public/tx/45a8b6868b7ec1d2866514d04f23e1b53bf350fbdd3e14d274199eb7769425ef)) |
| **The live mainnet address**, free checks, 27 December | X402-01 to X402-05 pass. Nothing was paid |
| Mainnet, free checks, from the terminal | X402-01 to X402-05 pass. Nothing was paid |
| Mainnet, free checks, on a push to `main` | X402-01 to X402-05 pass ([the run](https://github.com/martinvibes/sealed/actions/runs/51284373452)) |

The paid mainnet run used funds from Wasit Labs and paid $0.01 to their receiving address. Sealed's own receiving
account has not been paid on mainnet yet. It is ready: it has XLM and
[a USDC trustline](https://stellar.expert/explorer/public/tx/0a8c687891cb1296f91240c3387410a441cf30d1edf89554caffb1f00ad43919).

```sh
# A. Free checks on testnet (X402-01 to X402-05)
npx -y @wasit-dev/cli@0.8.0 run --read-only --start

# B. All 11 checks on testnet. Wasit signs with a testnet payer made only for this
printf 'Testnet payer secret: '; read -rs STELLAR_PRIVATE_KEY; echo; export STELLAR_PRIVATE_KEY
npx -y @wasit-dev/cli@0.8.0 run --start
unset STELLAR_PRIVATE_KEY

# C. Free checks on mainnet. Terminal 1 runs the seller with an OpenZeppelin mainnet key:
printf 'OZ mainnet key: '; read -rs OZ_API_KEY; echo; export OZ_API_KEY
X402_NETWORK=stellar:pubnet npm start
# Terminal 2:
npx -y @wasit-dev/cli@0.8.0 run --read-only --env mainnet

# D. The live site, on testnet. Leave out --read-only, and set the payer as in B, for all 11 checks
npx -y @wasit-dev/cli@0.8.0 run --read-only --env testnet-deployed

# E. The live address that takes real USDC. Free checks only: no key, nothing paid
npx -y @wasit-dev/cli@0.8.0 run --read-only --env mainnet-deployed
```

In GitHub Actions, the free checks run on every pull request. A push to `main` runs all 11 on testnet and the free
checks on mainnet. They use two repository secrets, `WASIT_TESTNET_PAYER` and `OZ_MAINNET_API_KEY`.

## How it decides

A Soroban contract reaches the ledger only through functions the network gives it, and its WebAssembly lists the ones it
uses. Two of them replace a contract's own code:

- `update_current_contract_wasm`
- `update_current_contract_executable_ref`, new in Protocol 28
  ([CAP-0085](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0085.md)): switch to code that another contract holds

No such entry in the list means no way to do it. Sealed reads the list and never runs the code. A lookup is at most two
reads from a public Stellar RPC server, with a second server as backup.

**When in doubt, it does not answer.** Code that uses a ledger function newer than the ones Sealed knows gets a 502, never
`SEALED`.

## The survey

`node scripts/survey.mjs 14 280` takes 280 ledgers spread evenly over 14 days, collects the contracts called in them, and
runs each through the same code the API sells. On 22 December 2026, up to ledger 66136106:

| | Contracts |
| --- | --- |
| With their own code | 99 |
| **Can change it** | **64 (65%)** |
| … a named admin account needs one signature | 20 |
| … every named admin account needs two or more | 20 |
| … only contracts, or accounts nobody can use, are named | 4 |
| … no admin found in the usual places | 20 |
| Cannot change it | 35 |
| … but can call other contracts | 33 |

Four more contracts could not be read during the run, and 3 of the 280 ledger pages failed. They are left out, not guessed.
A sample finds busy contracts more easily than quiet ones, so this describes contracts in use, not every contract.

## What it does not prove

- **Sealed does not mean safe.** Code that cannot change can still have bugs.
- **Changeable is not an accusation.** Upgrades are also how teams fix security bugs.
- **A named admin is a clue, not proof.** Sealed looks for addresses stored under names such as `Admin` or `Owner`. It
  does not check that they control upgrades, or whether a vote or a delay applies.
- **It does not follow calls.** A sealed contract can depend on one that changes. The answer says when it can call others.

## Files

| File | Job |
| --- | --- |
| `src/routes.mjs` | The paid route: refuse, look up, answer |
| `src/inspect.mjs` | Ledger entries in, verdict out. No network access |
| `src/explain.mjs` | The summary and the limits, in plain English |
| `src/ledger.mjs` | Reads the public RPC servers, with a time limit and a backup |
| `src/request.mjs` | What a request must look like, shared by the API and the page |
| `src/patient.mjs` | Settles again when Stellar was too busy to take a payment |
| `public/`, `site/` | The page and the docs, and the source of the bundle that runs Sealed in the browser |
| `examples/agent.mjs` | An agent that pays for one answer |
| `server.mjs`, `src/settings.mjs` | Start the seller, choose the network and facilitator (from the starter) |
| `scripts/look.mjs`, `scripts/survey.mjs` | A free lookup, and the survey |
| `demo/` | The testnet contract that swaps its own code. Nothing in the API uses it |
| `test/` | Offline tests, against a ledger in memory and a stand-in facilitator |
| [`docs/design.md`](docs/design.md) | The design, written before the code, and what changed since |

`npm run test:template` belongs to the starter. It checks the template as published, so it fails here.

Built from [wasit-starter](https://github.com/wasit-labs/wasit-starter) for the Wasit "Workshop and Build a Mini Agent"
hackathon, December 2026, with Claude Code. MIT license.

The demo video uses a synthetic voice (Kokoro), "Opalescent" by Eugenio Mininni from Mixkit, and sounds from Pixabay.
