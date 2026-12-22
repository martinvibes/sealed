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
