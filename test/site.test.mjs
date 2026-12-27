// The page draws a contract's code and points at the bytes that let it replace itself. Offline: the three builds of demo/.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { importsIn } from "../site/wasm-imports.mjs";

const read = (file) => JSON.parse(fs.readFileSync(new URL(file, import.meta.url), "utf8"));
const builds = read("../public/demo-code.json");
const code = Object.fromEntries(Object.entries(builds).map(([name, build]) => [name, Buffer.from(build.code, "base64")]));

test("the imports found by reading the bytes are the ones the WebAssembly engine lists", () => {
  for (const wasm of Object.values(code)) {
    const expected = WebAssembly.Module.imports(new WebAssembly.Module(wasm)).map(({ module, name }) => `${module}.${name}`);
    assert.deepEqual(importsIn(wasm).map((entry) => entry.name), expected);
  }
});

test("the position of the upgrade function is where its name is written in the code", () => {
  const door = importsIn(code.fair).find((entry) => entry.name === "l.6");
  // In the binary format: a 1-byte length and the module's name, then the same for the function's name.
  assert.deepEqual([...code.fair.subarray(door.start, door.start + 4)], [1, 0x6c, 1, 0x36]);
  assert.deepEqual([door.start, door.end], builds.fair.door);
  assert.deepEqual(builds.greedy.door, builds.fair.door);
});

test("the locked build has no upgrade function", () => {
  assert.equal(importsIn(code.locked).some((entry) => ["l.6", "l.j"].includes(entry.name)), false);
  assert.equal(builds.locked.door, null);
});

test("bytes that are not WebAssembly give no imports", () => {
  assert.deepEqual(importsIn(new Uint8Array(0)), []);
  assert.deepEqual(importsIn(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9])), []);
  assert.equal(importsIn(code.fair.subarray(0, 60)).length, 3); // cut short: what could be read, and no error
});

test("the 90% build differs from the 1% build by the four bytes the page points at", () => {
  const { changed } = builds.greedy;
  const kept = [...code.greedy].filter((_, index) => !changed.includes(index));
  assert.equal(changed.length, 4);
  assert.equal(kept.length, code.greedy.length - 4);
  let from = 0; // what is left appears in the 1% build, in the same order
  for (const byte of kept) from = code.fair.indexOf(byte, from) + 1 || assert.fail("a byte the 1% build does not have");
});

test("the demo code on the page is the code that was on the chain", () => {
  const ids = { fair: "5740264e", greedy: "91b589fb", locked: "64a98173" }; // the code ids Sealed reported, shortened
  for (const [name, id] of Object.entries(ids)) {
    assert.equal(createHash("sha256").update(code[name]).digest("hex").slice(0, 8), id);
  }
});

test("every function the page can name has a name", () => {
  const names = read("../site/host-functions.json");
  assert.equal(names["l.6"], "update_current_contract_wasm");
  assert.equal(names["l.j"], "update_current_contract_executable_ref");
  for (const wasm of Object.values(code)) for (const { name } of importsIn(wasm)) assert.ok(names[name], name);
});

// The pages. A link that goes nowhere, or docs that no longer match the API, should fail here and not in front of a reader.
const page = (name) => fs.readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8");
const idsIn = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const fileFor = (path) => (path.endsWith("/") ? `${path}index.html` : path).slice(1);

for (const [name, at] of [["index.html", "/"], ["docs/index.html", "/docs/"]]) {
  test(`every link inside the site leads somewhere: ${name}`, () => {
    const targets = [...page(name).matchAll(/\s(?:href|src)="([^"]+)"/g)].map((match) => match[1]).filter((to) => /^[/#]/.test(to));
    assert.ok(targets.length > 8);
    for (const target of targets) {
      const { pathname, hash } = new URL(target, `http://site${at}`);
      assert.ok(fs.existsSync(new URL(`../public/${fileFor(pathname)}`, import.meta.url)), `${target} is missing`);
      if (hash) assert.ok(idsIn(page(fileFor(pathname))).has(hash.slice(1)), `${target} has no such section`);
    }
  });
}

test("every element the page script looks for is in the page", () => {
  const ids = idsIn(page("index.html"));
  for (const [, id] of page("page.js").matchAll(/\$\("([^"]+)"\)/g)) assert.ok(ids.has(id), `#${id} is missing`);
});

test("the docs name every verdict and field, and the price the API asks", async () => {
  const { PRICE, ROUTE } = await import("../src/routes.mjs");
  const source = fs.readFileSync(new URL("../src/inspect.mjs", import.meta.url), "utf8");
  const verdicts = ["SEALED", "CHANGEABLE", "BUILT_IN_TOKEN", "NOT_FOUND"];
  const fields = ["contract", "verdict", "summary", "code", "changedSinceKnown", "namedAdmins", "token", "live", "readFrom", "limits"];
  for (const verdict of verdicts) assert.ok(source.includes(`"${verdict}"`), `${verdict} is not in the code`);
  for (const text of [page("docs/index.html"), page("llms.txt")]) {
    for (const word of [...verdicts, ...fields, PRICE, `https://sealed-stellar.vercel.app${ROUTE}`]) assert.ok(text.includes(word), `${word} is missing`);
  }
});

test("the agent in the docs is the one in examples/, which has been run", () => {
  const shown = page("docs/index.html").match(/<code id="agent">([^]*?)<\/code>/)[1].replaceAll("&gt;", ">");
  const example = fs.readFileSync(new URL("../examples/agent.mjs", import.meta.url), "utf8");
  const same = shown.split("\n").filter((line) => line && !/^const url|^console/.test(line));
  assert.equal(same.length, 10);
  for (const line of same) assert.ok(example.includes(line), `not in examples/agent.mjs: ${line}`);
});

// Two addresses run this code: one takes test money and has the page, the other takes real USDC. A buyer must never have
// to guess which one is which.
const config = read("../wasit.config.json").environments;
const REAL = "https://sealed-mainnet.vercel.app";

test("the address that takes real USDC pays our own account, the same one as on this computer", () => {
  const live = config["mainnet-deployed"];
  assert.equal(live.baseUrl, REAL);
  assert.equal(live.network, "stellar:pubnet");
  assert.deepEqual(live.pinned, config.mainnet.pinned);
  assert.notEqual(live.pinned.payTo, "GDAQ5TDRWB2GJ5OKN4QZKGJDUKZ5MTUTQNO2H6SD3RIMMZXIGQI2RBCA", "Wasit Labs' address was for one run only");
});

test("the page, the docs and llms.txt say which address takes test money and which takes real USDC", () => {
  for (const name of ["index.html", "docs/index.html", "llms.txt"]) {
    assert.match(page(name), /test money only/, name);
    assert.match(page(name), /real USDC/, name);
    assert.ok(page(name).includes(`${REAL}/check`), `${name} does not give the address`);
  }
});

test("the real money address sends every page to the site, and keeps the API to itself", () => {
  const [redirect, ...others] = read("../vercel.json").redirects;
  assert.equal(others.length, 0);
  assert.deepEqual(redirect.has, [{ type: "host", value: new URL(REAL).host }]);
  assert.equal(redirect.destination, "https://sealed-stellar.vercel.app/:path");
  assert.equal(redirect.permanent, false);
  const moves = new RegExp(`^/${redirect.source.slice("/:path".length)}$`);
  for (const path of ["/", "/docs/", "/llms.txt", "/page.js"]) assert.match(path, moves);
  for (const path of ["/check", "/health"]) assert.doesNotMatch(path, moves);
});
