// The landing page: look a contract up, watch one swap its code, and pay the API from this tab.
import { Seal } from "/seal.js";

const $ = (id) => document.getElementById(id);
const make = (tag, text, props = {}) => Object.assign(document.createElement(tag), { textContent: text ?? "" }, props);
const short = (address) => `${address.slice(0, 4)}…${address.slice(-4)}`;
const txUrl = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

// Everything that talks to Stellar is one big file, so it is fetched only when somebody needs it.
let chain;
const getChain = () => (chain ??= import("/chain.js").catch((error) => { chain = undefined; throw error; }));
$("contract").addEventListener("focus", () => getChain().catch(() => {}), { once: true });

/* The seals */
const builds = fetch("/demo-code.json").then((answer) => answer.json()).then((all) =>
  Object.fromEntries(Object.entries(all).map(([name, build]) => [name, { ...build, bytes: Uint8Array.from(atob(build.code), (c) => c.charCodeAt(0)) }])),
);
const heroFigure = $("hero-seal");
const hero = new Seal(heroFigure);
const heroCaption = heroFigure.querySelector("figcaption");
let heroWords = heroCaption.textContent;
hero.onpoint = (words) => { heroCaption.textContent = words ?? heroWords; };
const caption = (words) => { heroWords = heroCaption.textContent = words; };

/* Look a contract up */
const headlines = {
  CHANGEABLE: ["This code", "can change."],
  SEALED: ["This code", "is sealed."],
  BUILT_IN_TOKEN: ["This token is part", "of the network."],
  NOT_FOUND: ["Nothing lives", "at this address."],
};
const plural = (n, word) => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;
const kinds = {
  account: (admin) => `needs ${plural(admin.signaturesNeeded, "signature")}`,
  contract: () => "another contract",
  "locked account": () => "can no longer sign",
  "missing account": () => "does not exist",
};

function headline([first, second]) {
  $("headline").replaceChildren(make("span", first), " ", make("span", second, { className: "lime" }));
}

function fact(name, ...content) {
  const row = document.createElement("div");
  const value = document.createElement("dd");
  value.append(...content);
  row.append(make("dt", name), value);
  return row;
}

function facts(answer) {
  const rows = [];
  if (answer.namedAdmins.length > 0) {
    const lines = answer.namedAdmins.map((admin) => {
      const line = make("div", undefined, { style: "display:block;padding:0;border:0" });
      line.append(make("code", short(admin.address), { title: admin.address }), ` ${kinds[admin.kind]?.(admin) ?? admin.kind}`);
      return line;
    });
    rows.push(fact(lines.length === 1 ? "Admin it names" : "Admins it names", ...lines));
  } else if (answer.verdict === "CHANGEABLE") rows.push(fact("Admin it names", "None found in the usual places"));
  if (answer.token?.issuer) rows.push(fact("Issuer", make("code", short(answer.token.issuer), { title: answer.token.issuer })));
  if (answer.code?.id) {
    const copy = make("button", "Copy", { type: "button", className: "link" });
    copy.setAttribute("aria-label", "Copy the code id");
    copy.onclick = async () => {
      copy.textContent = await navigator.clipboard.writeText(answer.code.id).then(() => "Copied", () => "Not copied");
    };
    rows.push(fact("Code id", make("code", `${answer.code.id.slice(0, 8)}…${answer.code.id.slice(-8)}`), " ", copy));
  }
  rows.push(fact("Read from", `${answer.readFrom.network}, ledger ${answer.readFrom.ledger.toLocaleString("en")}`));
  return rows;
}

function drawCode(answer, code, functions) {
  if (!code) {
    hero.showNothing(answer.verdict === "NOT_FOUND" ? "nothing here" : "no code of its own");
    caption(answer.verdict === "NOT_FOUND" ? "No code, so nothing to draw." : "Every token like this runs the same code, built into Stellar.");
    return;
  }
  const way = functions.find((f) => f.name === "l.6" || f.name === "l.j");
  const door = answer.verdict === "CHANGEABLE" && way ? [way.start, way.end] : null;
  const sealed = answer.verdict === "SEALED";
  hero.show({
    bytes: code,
    door,
    title: way?.title,
    sealed,
    says: `The contract's code, ${plural(code.length, "byte")}, drawn as a round seal. ${door ? "The seal is open where the code can replace itself." : sealed ? "The seal is closed." : ""}`,
  });
  const each = hero.plan.per === 1 ? "Every dot is one byte" : `Every dot is ${hero.plan.per} bytes`;
  caption(`${each} of this contract's code. ${door ? "The lime ones let it replace itself." : sealed ? "None of them can replace it." : "Another contract holds this code, and can change it."}`);
}

function setTicker(functions) {
  const list = document.createElement("ul");
  const seen = [...new Set(functions.map((f) => f.title))];
  const ways = ["update_current_contract_wasm", "update_current_contract_executable_ref"];
  list.append(...seen.map((title) => make("li", title, { className: ways.includes(title) ? "lime" : "" })));
  const twin = list.cloneNode(true);
  twin.setAttribute("aria-hidden", "true");
  const belt = document.createElement("div");
  belt.style.setProperty("--time", `${Math.max(24, seen.length * 3.4)}s`);
  belt.append(list, twin);
  document.querySelector(".belt").replaceChildren(belt);
  document.querySelector(".ticker").hidden = seen.length === 0;
}

function complain(words) {
  $("look-error").textContent = words ?? "";
  $("look-error").hidden = !words;
  $("contract").toggleAttribute("aria-invalid", Boolean(words));
}

const wrongAddress = (text) => {
  if (text === "") return "Paste a contract address first. It starts with C and has 56 characters.";
  if (/^G[A-Z2-7]{55}$/.test(text)) return "That is an account address, because it starts with G. A contract address starts with C.";
  if (!/^C[A-Z2-7]{55}$/.test(text)) return "That is not a contract address. One starts with C and has 56 letters and numbers.";
  return undefined;
};

let current = "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN";
let currentNetwork = "mainnet";
let turn = 0;
const opening = $("lead").textContent;
async function check(contract, network) {
  const mine = ++turn;
  const wrong = wrongAddress(contract);
  complain(wrong);
  if (wrong) return $("contract").focus();
  const button = $("look").querySelector("[type=submit]");
  button.disabled = true;
  button.textContent = "Reading…";
  hero.read();
  caption("Reading the contract's code from the chain.");
  try {
    const { look, functionsIn } = await getChain();
    const { answer, code } = await look({ contract, network });
    if (mine !== turn) return;
    const functions = code ? functionsIn(code) : [];
    headline(headlines[answer.verdict]);
    document.title = `${headlines[answer.verdict].join(" ")} ${short(contract)} on Sealed`;
    $("lead").textContent = answer.summary;
    $("facts").replaceChildren(...facts(answer));
    $("limits").replaceChildren(...answer.limits.map((limit) => make("li", limit)));
    $("json").textContent = JSON.stringify(answer, null, 2);
    $("result").hidden = false;
    if ($("headline").getBoundingClientRect().top < 68) $("headline").scrollIntoView({ block: "start" });
    drawCode(answer, code, functions);
    setTicker(functions);
    current = contract;
    currentNetwork = network;
    $("buy-about").textContent = short(contract);
    history.replaceState(null, "", `/?contract=${contract}&network=${network}`);
  } catch (error) {
    if (mine !== turn) return;
    console.error(error);
    if (/valid Stellar contract address/.test(error.message)) complain("That address has a typo in it. Copy it again from where you found it.");
    else complain("The chain could not be read just now. Wait a few seconds and check it again.");
    $("lead").textContent = opening;
    $("result").hidden = true;
    headline(["The address stays.", "The code can change."]);
    hero.showNothing("not read");
    caption("No answer yet, so nothing to draw.");
  } finally {
    if (mine === turn) {
      button.disabled = false;
      button.textContent = "Check it";
    }
  }
}

const chosenNetwork = () => new FormData($("look")).get("network");
$("look").addEventListener("submit", (event) => {
  event.preventDefault();
  check($("contract").value.trim().toUpperCase(), chosenNetwork());
});
function fillIn(contract, network) {
  $("contract").value = contract;
  for (const radio of $("look").elements.network) radio.checked = radio.value === network;
}
for (const example of document.querySelectorAll("[data-contract]")) {
  example.addEventListener("click", () => {
    fillIn(example.dataset.contract, example.dataset.network);
    check(example.dataset.contract, example.dataset.network);
  });
}

$("pause").addEventListener("click", () => {
  const isStill = document.querySelector(".belt").classList.toggle("still");
  $("pause").textContent = isStill ? "Play" : "Pause";
});

/* One address, three programs */
const stops = {
  fair: {
    fee: "1%", verdict: "CHANGEABLE", tx: "https://stellar.expert/explorer/testnet/tx/c384f23de87972bcfea3ba9f50f3d00a10058cf0177ab2d7865f6682eec414d7",
    text: "A payment contract that keeps 1%. The lime bytes are how it can replace itself, and one admin with one signature is enough to do it.",
  },
  greedy: {
    fee: "90%", verdict: "CHANGEABLE, and it has changed", tx: "https://stellar.expert/explorer/testnet/tx/c6d9e9bdad85fe14563572ae995ffb0a8936e519a92315e0ae8f32dd1b1c5069",
    text: "The admin swapped the code. Four bytes of the old program are different, circled here, and it now keeps 90%. The address is the same.",
  },
  locked: {
    fee: "1%", verdict: "SEALED", tx: "https://stellar.expert/explorer/testnet/tx/2c4ea8f534f76b7d316b1a4588ea47891154a8e0d62a9b8f7d77dffd0d051469",
    text: "Swapped once more, to code that keeps 1% and has no upgrade function. The door is gone, so not even the admin can change it now.",
  },
};
const stage = new Seal($("swap-seal"));
async function stopAt(name) {
  const stop = stops[name];
  $("fee").textContent = stop.fee;
  $("stop-text").textContent = stop.text;
  $("stop-verdict").textContent = stop.verdict;
  $("stop-tx").href = stop.tx;
  const build = (await builds)[name];
  stage.show({
    ...build,
    title: "update_current_contract_wasm",
    sealed: name === "locked",
    says: `The contract's code, ${plural(build.bytes.length, "byte")}, drawn as a round seal. ${build.door ? "The seal is open where the code can replace itself." : "The seal is closed."}`,
  });
}
for (const radio of document.querySelectorAll("[name=stop]")) radio.addEventListener("change", () => stopAt(radio.value));

/* Pay like an agent */
let wallet;
const lines = $("lines");
const usd = (units) => `$${(Number(units) / 1e7).toFixed(2)}`;
function print(left, right, className = "") {
  lines.querySelector(".waiting")?.remove();
  const line = make("li", undefined, { className });
  line.append(make("span", left));
  if (right !== undefined) {
    const end = document.createElement("span");
    end.append(right);
    line.append(end);
  }
  lines.append(line);
}
const txLink = (hash) => make("a", short(hash), { href: txUrl(hash), target: "_blank", rel: "noopener" });

$("buy").addEventListener("click", async () => {
  const button = $("buy");
  button.disabled = true;
  button.textContent = "Paying…";
  $("bought").hidden = true;
  lines.replaceChildren();
  try {
    print("Getting ready", undefined, "waiting");
    const { openWallet, pay } = await getChain();
    if (!wallet) {
      print("Opening a wallet", undefined, "waiting");
      wallet = await openWallet();
      print("New wallet", short(wallet.address));
      print("Free test money", txLink(wallet.hash));
    } else print("Same wallet", short(wallet.address));
    print("Asking for the price", undefined, "waiting");
    const { answer } = await pay(wallet, { contract: current, network: currentNetwork }, (name, about) => {
      if (name === "price") {
        print(`The price (${about.status})`, usd(about.amount));
        print("Signing", undefined, "waiting");
      } else if (name === "signed") {
        print("Signed", "yes");
        print("Paying on Stellar", undefined, "waiting");
      } else print("Paid", txLink(about.transaction));
    });
    print("Asked about", short(answer.contract));
    $("bought-verdict").textContent = answer.verdict.replaceAll("_", " ");
    $("bought-summary").textContent = answer.summary;
    $("bought").hidden = false;
    button.textContent = "Pay again";
  } catch (error) {
    console.error(error);
    print(`It stopped here: ${error.name === "TimeoutError" ? "the network took too long" : error.message}.`, undefined, "bad");
    print("Test money only, so nothing was lost.");
    button.textContent = "Try again";
  } finally {
    button.disabled = false;
  }
});

/* The survey: one small seal for each contract */
const ringDots = Array.from({ length: 10 }, (_, i) => {
  const angle = -0.94 + (i * Math.PI) / 5;
  return [17 + Math.cos(angle) * 11, 17 + Math.sin(angle) * 11];
});
const glyph = (open) =>
  `<svg viewBox="0 0 34 34">${ringDots.map(([x, y], i) => {
    const out = open && i === 0;
    return `<circle cx="${(x + (out ? 5 : 0)).toFixed(1)}" cy="${(y - (out ? 5 : 0)).toFixed(1)}" r="${out ? 3.4 : 2.4}" fill="${out ? "#c8ff00" : "#fff"}"/>`;
  }).join("")}</svg>`;
$("groups").append(
  ...[
    [20, true, "can change, and an admin needs only one signature"],
    [20, true, "can change, and every admin found needs two or more signatures"],
    [20, true, "can change, and no admin was found in the usual places"],
    [4, true, "can change, and only contracts, or accounts nobody can use, are named"],
    [35, false, "are sealed: no way to replace their own code"],
  ].map(([count, open, words]) => {
    const row = make("div", undefined, { className: "group" });
    const rings = make("div", undefined, { className: "rings", innerHTML: glyph(open).repeat(count) });
    rings.setAttribute("aria-hidden", "true");
    row.append(make("b", String(count), { className: open ? "open" : "" }), make("p", words), rings);
    return row;
  }),
);

/* Start */
setTicker(["get_contract_data", "has_contract_data", "put_contract_data", "require_auth", "update_current_contract_wasm"].map((title) => ({ title })));
stopAt("fair");
const asked = new URLSearchParams(location.search);
if (asked.get("contract")) {
  const network = asked.get("network") === "testnet" ? "testnet" : "mainnet";
  fillIn(asked.get("contract").slice(0, 80), network);
  check(asked.get("contract").trim().toUpperCase(), network);
} else {
  const { fair } = await builds;
  hero.show({
    ...fair,
    title: "update_current_contract_wasm",
    says: "A real contract's code, 1,161 bytes, drawn as a round seal. The seal is open where the code can replace itself.",
  });
}
