# UX session: building Sealed and checking it with Wasit

A running log, written as the work happens. Times are UTC. No key appears here.
The commands up to "Martin's runs" were run by Claude Code, working with Martin.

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
