// The seller refuses to start, before it contacts anything, when a setting is missing. Offline.
// It runs a copy of server.mjs in a temporary folder with a config of its own, so your wasit.config.json is not used.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { PLACEHOLDER_PAY_TO } from "../src/settings.mjs";

const root = path.resolve(import.meta.dirname, "..");
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "wasit-starter-test-"));
fs.copyFileSync(path.join(root, "server.mjs"), path.join(folder, "server.mjs"));
fs.cpSync(path.join(root, "src"), path.join(folder, "src"), { recursive: true });
fs.copyFileSync(path.join(root, "package.json"), path.join(folder, "package.json"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(folder, "node_modules"), "junction");
fs.writeFileSync(
  path.join(folder, "wasit.config.json"),
  JSON.stringify({
    version: 1,
    environments: {
      testnet: { baseUrl: "http://127.0.0.1:4413", network: "stellar:testnet", pinned: { payTo: PLACEHOLDER_PAY_TO } },
      mainnet: { baseUrl: "http://127.0.0.1:4414", network: "stellar:pubnet", pinned: { payTo: PLACEHOLDER_PAY_TO } },
    },
    endpoints: [],
  }),
);
test.after(() => fs.rmSync(folder, { recursive: true, force: true }));

function start(env) {
  const clean = { PATH: process.env.PATH, HOME: process.env.HOME, SystemRoot: process.env.SystemRoot };
  return spawnSync(process.execPath, ["server.mjs"], { cwd: folder, env: { ...clean, ...env }, encoding: "utf8", timeout: 20_000 });
}

test("the seller refuses the placeholder payTo", () => {
  const run = start({});
  assert.equal(run.status, 2);
  assert.match(run.stderr, /environments\.testnet\.pinned\.payTo is still the template's placeholder/);
});

test("on mainnet without OZ_API_KEY, the seller refuses", () => {
  const run = start({ X402_NETWORK: "stellar:pubnet" });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /OZ_API_KEY/);
});

test("an unknown network is refused", () => {
  const run = start({ X402_NETWORK: "stellar:mainnet" });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /X402_NETWORK/);
});

test("the API key never appears in what the seller prints", () => {
  const key = "test-key-value-that-must-not-print-1234";
  const run = start({ X402_NETWORK: "stellar:pubnet", OZ_API_KEY: key });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /environments\.mainnet\.pinned\.payTo/);
  assert.ok(!run.stdout.includes(key) && !run.stderr.includes(key));
});

test("a config that is not JSON is refused", () => {
  const config = path.join(folder, "wasit.config.json");
  const saved = fs.readFileSync(config, "utf8");
  fs.writeFileSync(config, "{ not json");
  try {
    const run = start({});
    assert.equal(run.status, 2);
    assert.match(run.stderr, /not valid JSON/);
  } finally {
    fs.writeFileSync(config, saved);
  }
});

// A host such as Vercel pauses the server between requests. A question to the facilitator left open at that moment has
// timed out by the time the server wakes up, and the next buyer got a 502. So the server asks once, before it listens.
test("the facilitator is asked what it supports once, and a later failure cannot stop a price being quoted", async () => {
  const config = path.join(folder, "wasit.config.json");
  const saved = fs.readFileSync(config, "utf8");
  fs.writeFileSync(config, saved.replaceAll(PLACEHOLDER_PAY_TO, Keypair.random().publicKey()));
  // Loaded before server.mjs: a facilitator that answers the first question and fails every one after it.
  fs.writeFileSync(
    path.join(folder, "facilitator.mjs"),
    `const kinds = [{ x402Version: 2, scheme: "exact", network: "stellar:testnet", extra: { areFeesSponsored: true } }];
    let asked = 0;
    globalThis.fetch = async (url) => {
      console.log("asked " + url);
      if (++asked > 1) throw new Error("the facilitator was asked again");
      return Response.json({ kinds, extensions: [], signers: {} });
    };`,
  );
  const socket = net.createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  socket.close();
  await once(socket, "close");

  const server = spawn(process.execPath, ["--import", "./facilitator.mjs", "server.mjs"], {
    cwd: folder,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, SystemRoot: process.env.SystemRoot, PORT: String(port) },
  });
  let printed = "";
  const ready = new Promise((resolve, reject) => {
    for (const stream of [server.stdout, server.stderr]) {
      stream.on("data", (chunk) => {
        printed += chunk;
        if (printed.includes("seller ready")) resolve();
      });
    }
    server.on("exit", () => reject(new Error(`the server stopped: ${printed}`)));
  });
  try {
    await ready;
    const answer = await fetch(`http://127.0.0.1:${port}/check`, { method: "POST" });
    assert.equal(answer.status, 402, printed);
    assert.equal(printed.match(/asked /g).length, 1, printed);
  } finally {
    fs.writeFileSync(config, saved);
    server.kill();
  }
});
