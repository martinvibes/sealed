# UX session: building Sealed and checking it with Wasit

A running log, written as the work happens. Times are UTC. No key appears here.
The commands were run by Claude Code, working with Martin. Where Martin ran something, the entry says so.

## 22 December 2026

### 20:26, the starter

```sh
gh repo create martinvibes/sealed --public --template wasit-labs/wasit-starter
npm ci
npm test
```

- `npm ci`: 132 packages in 5 seconds. `npm test`: 29 of 29 pass on the untouched starter (macOS, Node 22.23.2).
- Creating the repository starts the workflow at once, on the placeholder receiving address. The starter's README says
  that first run fails, so it was no surprise.
- The first two runs on `main` (20:26 and 20:27) both failed, as the starter's README says. The log is clear about why:
  `environments.testnet.pinned.payTo is still the template's placeholder`.

### 20:28 to 20:35, the build

Each part was written test-first, on the branch `build/sealed`: the verdict, who holds the power, the chain reader, then
the paid route. What broke or changed on the way:

- **A wrong claim, found before it shipped.** The answer said an expired contract was not "callable now". Since Protocol
  23 the next call restores it (CAP-0066), so the field became `expired`.
- **A test that quit early.** The tests for a server that never answers were cancelled by Node: a timeout alone does not
  keep a process open. The stand-in server now holds a timer open, as a real connection would.
- **A 500 where a 400 belonged.** `knownCode` sent as a list passed the format check. A test and a type check fixed it.
- Moving from `/paid` to `/check` meant changing `ROUTE`, `wasit.config.json` and the tests together. A new test reads
  `wasit.config.json` and sends its `body` and its `reject.body` to the route, so the two cannot drift apart.

### 20:36 to 20:42, the survey and a rehearsal

```sh
node scripts/survey.mjs 14 280
npx -y @wasit-dev/cli@0.8.0 run --read-only --start
```

- **Survey:** 64 of 99 contracts in use can change their own code. Four could not be read. The same four, and both of our
  servers, answered every time a few minutes later (40 of 40 reads each). A large download was running at the same moment.
  The reader now keeps the reason each server failed.
- **Rehearsal of Wasit's free checks**, in a scratch copy with a public testnet address as `payTo` (nothing is paid or
  signed in this tier): X402-01 to X402-05 pass, `Result: 1 graded (exit 0)`. This is not the real run: that needs our own
  receiving address.
- **The first `npx` run was slow.** It took 2 minutes 45 seconds here, most of it npm downloading packages on a slow
  connection (`@stellar/stellar-sdk` alone took 73 seconds, by npm's own log). Dozens of lines of npm `ERESOLVE` peer
  dependency warnings came before Wasit's first line. They were harmless, but they look like an error.

## 23 December 2026

### 07:43, run A: the free checks on testnet

```sh
npx -y @wasit-dev/cli@0.8.0 run --read-only --start
```

- `payTo` is now our own testnet account, `GAPI4FDL6HV5YP3NNIYAEFVI4R5QZNVNMHYGTHEF4TBPFWAVRWZSLFYH`, with the USDC trustline.
- X402-01 to X402-05 pass, `Result: 1 graded (exit 0)`. With the packages already downloaded it took 6 seconds.

### 07:44 to 07:46, run B: all 11 checks on testnet

```sh
npx -y @wasit-dev/cli@0.8.0 run --start
```

- **The payer** is a new testnet account made only for this. A one-off script held its key in memory, gave it to Wasit as
  `STELLAR_PRIVATE_KEY`, and stored it as the repository secret `WASIT_TESTNET_PAYER`. It was never printed or written
  to a file.
- **No faucet page was needed.** Friendbot gave test XLM, and 20 test USDC were bought with it on the testnet exchange.
- **X402-01 to X402-11 all pass, none skipped,** on the first try. `Result: 1 graded (exit 0)`.
- X402-06 paid $0.01 in test USDC and got the answer:
  [the payment on testnet](https://stellar.expert/explorer/testnet/tx/8f846ceeeeeaae67b6bf0dc579d4dde8af9f8ed0457d2589bd1b8401c94a0393).
- X402-11 sent a paid request with an account address in place of a contract. Sealed refused it with a 400 and nothing was
  taken. Wasit waited for the signed payment to expire before it said so, and printed that it was waiting.
- Afterwards the payer held 19.99 USDC and the receiver 0.01: one payment, and nothing for the refused requests.

### 07:47, a rehearsal of run C: the free checks on mainnet

```sh
X402_NETWORK=stellar:pubnet npm start
npx -y @wasit-dev/cli@0.8.0 run --read-only --env mainnet
```

- Run in a scratch copy with a public mainnet address as `payTo`. X402-01 to X402-05 pass, and nothing is paid or signed.
  This is not the real run: that needs our own mainnet address.
- **The key page did not ask for a login.** The starter says "GitHub login" for the OpenZeppelin mainnet key. A plain
  request to `https://channels.openzeppelin.com/gen` returned one as JSON (`{"apiKey": ...}`).

### 07:47, the pull request

- [Pull request 1](https://github.com/martinvibes/sealed/pull/1) moves the whole build to `main`. Wasit's free testnet
  checks ran on it by themselves and passed in 41 seconds:
  [the run](https://github.com/martinvibes/sealed/actions/runs/51279502696).

### 07:50 to 07:53, all 11 checks in GitHub Actions

- Merging the pull request started the full run on `main`. X402-01 to X402-11 pass, none skipped, in 3 minutes:
  [the run](https://github.com/martinvibes/sealed/actions/runs/51279993968) and
  [its payment on testnet](https://stellar.expert/explorer/testnet/tx/c76e41cc72519209099f7bc793e3ecfe750da6706a9b3a6d440600181aac577c).
- The mainnet job said clearly that it did not run, because `OZ_MAINNET_API_KEY` is not set yet. It still shows a green
  tick, so read its message and not only the tick.

### 08:13, run C: the free checks on mainnet

```sh
X402_NETWORK=stellar:pubnet npm start
npx -y @wasit-dev/cli@0.8.0 run --read-only --env mainnet
```

- **The address:** Martin asked Claude Code to make the mainnet receiving wallet. Its key went from memory into the
  Keychain on Martin's Mac, and only the public address was shown:
  `GBV67KAOCRJG573VQFUWPXX6AUPHUZS7M4YINATCO6HYWOMVKUJFRHDC`.
- X402-01 to X402-05 pass, `Result: 1 graded (exit 0)`. Starting the seller and running the checks took under 10 seconds.
- X402-06 to X402-11 are skipped in this tier, as Wasit says: they need a payment. Nothing was paid or signed.
- The account is not funded yet and has no USDC trustline, so it cannot take a real payment. The free checks do not look
  at that, and passed.
- The OpenZeppelin key used here is now the repository secret `OZ_MAINNET_API_KEY`, so GitHub can run the same checks.

### 08:15 to 08:18, both networks in GitHub Actions

- [Pull request 2](https://github.com/martinvibes/sealed/pull/2) put the mainnet address on `main`. In
  [the run that followed](https://github.com/martinvibes/sealed/actions/runs/51284373452), all 11 checks pass on testnet
  ([its payment](https://stellar.expert/explorer/testnet/tx/98b8dcc233e15eaf07ee90cf5ae428f470e7ee827c455cc8c2400147c079b4c6)) and the 5 free checks pass on
  mainnet. The mainnet job took 30 seconds.

### 08:20, a contract that swaps its own code

- We wanted to see the problem Sealed is about, not only describe it. `demo/` is a small contract built three ways: a 1%
  fee, a 90% fee, and the 1% fee with no upgrade function.
- **Two builds failed first.** `soroban-sdk` 25.1.1 pulled in a newer macros package that it does not fit. 30.1.0 refuses
  to build without `stellar-cli` 30, and this Mac has 27. Version 25.3.1 worked.
- Deployed on testnet, then swapped twice with a one-off script. Sealed said `CHANGEABLE`, then `CHANGEABLE` with
  `changedSinceKnown: true` when the fee became 90%, then `SEALED`. The three transactions are linked in the README.
- These were free lookups through the same code the API sells, not paid calls.

### 08:38 to 08:41, the mainnet account can take payments

- Martin sent 2 XLM to the receiving address, which created the account.
- A one-off script then added the USDC trustline. Martin approved the use of the key in a macOS prompt.
  [The transaction](https://stellar.expert/explorer/public/tx/0a8c687891cb1296f91240c3387410a441cf30d1edf89554caffb1f00ad43919)
  cost 0.00001 XLM. No USDC was sent.

### 08:45 to 09:20, a web page, and putting it online

- Martin asked for a page, in blue and lime, with docs. The page draws a contract's code as a round seal, one dot for each
  byte, and the bytes that let it replace itself stand open. Lookups run Sealed's own code in the browser. A button opens a
  throwaway testnet wallet there and pays the API.
- Our own safety test caught the page script holding three transaction ids that were not written as explorer links. They
  were public, but the test cannot tell, so the script now has the full links.
- Published on Vercel at https://sealed-stellar.vercel.app, taking test money only.
- **The first payment to the live site failed.** The API answered 402 again after the signed payment. Three more payments
  worked, two to the live site and one to a local copy, so we ran six in a row with new wallets: four failed.
- The reason was in the `PAYMENT-RESPONSE` header: `settle_exact_stellar_transaction_submission_failed`, with
  `txInsufficientFee`. Testnet was busy, and the public facilitator (x402.org) bids the minimum fee. Neither the buyer nor
  the seller can raise it. Nothing was charged.
- **Two changes.** The live site now uses OpenZeppelin's testnet facilitator, which settled 5 of 5 in the same half hour.
  And Sealed sends a payment again when it was turned away for this reason only (`src/patient.mjs`), for everybody who runs
  it without a key.
- The 402 also named an `http://` address, because Vercel ends the https connection before our server. Fixed the same way as
  for any Express app behind a proxy.
- After both changes, six of six payments to the live site worked.

### 09:18 to 09:20, run D: all 11 checks against the live site

```sh
npx -y @wasit-dev/cli@0.8.0 run --env testnet-deployed
```

- X402-01 to X402-11 pass, `Result: 1 graded (exit 0)`, with a payer made in memory for this run.
  [Its payment](https://stellar.expert/explorer/testnet/tx/6bf44d92403349f809ac94f4237c1cd8c29fc5653b9601d28eb334d8a6410682).
- Pointing Wasit at the live site took one new environment in `wasit.config.json`, with the same pinned address.

### 09:27, the live site answered 502 once, and why

- Right after a new version went live, one request for the price got a 502 instead of a 402. Twelve more in a row were fine.
- The server log had the reason: `Facilitator supported request timed out after 90000ms`. The x402 middleware asks the
  facilitator what it supports as soon as it is created, in the background. Vercel pauses a server between requests, so
  that question was cut off, and its deadline had passed when the next buyer woke the server up.
- `server.mjs` had already asked the same question before it started listening. It now hands that answer to the middleware,
  so nothing is left open. A new test starts the real server with a facilitator that answers only once: it failed before
  the change and passes after it.

### 21:45, "1%" looked like "1X" on the page

- While filming the live page for the demo video we saw that the big "1%" in the swap demo reads as "1X": the dot font
  draws its percent sign with so few squares that it looks like an X.
- That one sign now comes from the headline font, at the same height as the numbers.

### 22:05, the demo video

- [An 81 second film](https://sealed-stellar.vercel.app/demo.mp4) of the problem, the live page and one real testnet payment.
  The page was recorded running, with a real mainnet lookup and
  [the payment on the receipt](https://stellar.expert/explorer/testnet/tx/4b9949d8e2bd8edc16ea0cecf6dcc1750a1a70db9c25a6d40d9ecec812d9f339). Only the waiting was cut.
- The voice is synthetic, and the subtitles are on the picture.

## 26 December 2026

### 04:16 to 04:21, the payer for the paid mainnet run

- Sealed was chosen for a paid run on mainnet, with funds from Wasit Labs. Martin posted the agreement on
  [the report](https://github.com/wasit-labs/wasit/issues/114).
- **The payer** is a new account made only for this run, `GAWRETPYCHH3E6AGKPO444BDEZD2745OM2G5JQ4LCYIZO347V6PSJTO7`. Its key
  went from memory into the Keychain on Martin's Mac and was never shown.
- Wasit Labs sent 2 XLM, we added [the USDC trustline](https://stellar.expert/explorer/public/tx/6bb7f0f3389169a930ab14880e3f1eb1e12f1149d0e7a1403dcce6438d1446f0),
  and they sent 0.10 USDC.
- **A stranger wrote to the payer too.** Ten seconds after the XLM, an address that starts with `GAOL`, like the one that
  sent it, sent 0.0001 XLM. It looks like a trick to have the wrong address copied later. We ignored it.

### 04:19, the plan

```sh
npx -y @wasit-dev/cli@0.8.0 run --dry-run --env mainnet
```

- It showed the receiving address and a worst case of $0.045. It reads nothing about the payer, so our script checks the
  payer's USDC itself before the key is unlocked.

### 04:23 to 04:25, run E: all 11 checks on mainnet, with real USDC

```sh
npx -y @wasit-dev/cli@0.8.0 run --mainnet --env mainnet --ledger-dir ../wasit-logs
```

- **X402-01 to X402-11 all pass, none skipped,** on the first try. `Result: 1 graded (exit 0)`.
- X402-06 paid $0.01 and got the answer: [the payment on mainnet](https://stellar.expert/explorer/public/tx/45a8b6868b7ec1d2866514d04f23e1b53bf350fbdd3e14d274199eb7769425ef).
- Martin asked Claude Code to start it, and unlocked the payer's key with the Mac password. A one-off script started the
  seller and Wasit, and kept both keys in memory.
- The payer went from 0.10 to 0.09 USDC, and its XLM did not change.
- `payTo` was Wasit Labs' own receiving address, as they asked, for this run only. The commit before this entry has the
  config that was used. This one puts Sealed's own address back.

## 27 December 2026

### 13:52, run F: the free checks on the live mainnet address

Wasit Labs asked the chosen builders to put their endpoint live on mainnet, paid to the builder's own address.

```sh
npx -y @wasit-dev/cli@0.8.0 run --env mainnet-deployed --read-only
```

- **X402-01 to X402-05 pass,** on the first try. `Result: 1 graded (exit 0)`. X402-06 to X402-11 are skipped: this tier
  makes no payment.
- The address is <https://sealed-mainnet.vercel.app>. It is a second Vercel project with the same code, set to
  `stellar:pubnet`, with its own OpenZeppelin mainnet key in Vercel's encrypted settings. `payTo` is Sealed's own address.
- <https://sealed-stellar.vercel.app> stays on test money, so the page, the docs and the earlier testnet results still
  hold. The new address answers `/check` and `/health`, and sends every other path to the main site.
- What broke: Vercel set the new project up as "Other", not Express. `vercel.json` now says `express`, so both projects
  build the same way.
