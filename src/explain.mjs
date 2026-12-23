// The words around the facts: one summary in plain English, and the limits of what the answer proves.

const signatures = (n) => `${n} signature${n === 1 ? "" : "s"}`;
const list = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

const describe = ({ kind, signaturesNeeded }) =>
  ({
    account: `an account that needs ${signatures(signaturesNeeded)}`,
    contract: "another contract",
    "locked account": "an account that can no longer sign",
    "missing account": "an account that does not exist",
  })[kind];

function whoIsInCharge(admins) {
  if (admins.length === 0) return "It names no admin in the usual places, so who can do this is not known.";
  const count = admins.length === 1 ? "one admin" : `${admins.length} admins`;
  return `It names ${count}: ${admins.map(describe).join(", and ")}.`;
}

function whatTheIssuerCanDo({ asset, issuer, issuerExists, canFreeze, canClawBack, needsApproval, powersAreFixed }) {
  if (issuer === null) return `${asset} has no issuer, so nobody can freeze it or claw it back.`;
  if (!issuerExists) return "The issuer account is closed, so nobody can use its powers unless it is opened again.";
  const powers = [
    canFreeze && "freeze balances",
    canClawBack && "claw tokens back",
    needsApproval && "decide who may hold the token",
  ].filter(Boolean);
  const now = powers.length > 0 ? `can ${list(powers)}` : "cannot freeze balances or claw tokens back";
  return `The issuer ${now}. ${powersAreFixed ? "These settings are fixed." : "It can still change these settings."}`;
}

function verdictInWords({ verdict, code, namedAdmins, token, readFrom }) {
  if (verdict === "NOT_FOUND") {
    return `No live contract at this address on ${readFrom.network}. It may never have existed there, or it may be archived.`;
  }
  if (verdict === "BUILT_IN_TOKEN") {
    return `This is the built-in token contract for ${token.asset}. Its code is part of the network. ${whatTheIssuerCanDo(token)}`;
  }
  if (verdict === "SEALED") {
    const calls = code.callsOtherContracts ? " It can call other contracts, whose code may change." : "";
    return `This contract has no way to replace its own code.${calls}`;
  }
  if (code.controlledBy) {
    return `This contract runs code held by another contract, ${code.controlledBy}, which can replace it at any time.`;
  }
  const can = code.changeRoutes.includes("self-upgrade") ? "replace its own code" : "switch to code held by another contract";
  return `This contract can ${can}. ${whoIsInCharge(namedAdmins)}`;
}

function limitsOf({ verdict, code, namedAdmins, token }) {
  return [
    code && "Sealed reads what the code is able to do. It does not say the code is safe or correct.",
    verdict === "CHANGEABLE" && "The conditions on an upgrade, such as a vote or a waiting period, were not checked.",
    code?.callsOtherContracts && "The contracts it calls were not checked.",
    namedAdmins.length > 0 && "An admin is an address stored under a name such as Admin or Owner. It is a clue, not proof of control.",
    token?.issuer && "The issuer's powers are its settings today. A balance opened under older settings can follow those.",
  ].filter(Boolean);
}

/** The same facts, with `summary` after the verdict and `limits` at the end. */
export function explain(facts) {
  const { contract, verdict, ...rest } = facts;
  const changed = {
    true: "The code has changed since the code id you sent. ",
    false: "The code is the same as the code id you sent. ",
    null: "",
  }[facts.changedSinceKnown];
  const expired = facts.live?.expired ? " It has expired: the next call has to restore it first, which costs more." : "";
  return { contract, verdict, summary: changed + verdictInWords(facts) + expired, ...rest, limits: limitsOf(facts) };
}
