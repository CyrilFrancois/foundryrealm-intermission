// One intermission: the days the GM gives, what each character and each NPC does with them, and what the team reserve
// pays. Pure functions on plain JSON (no Foundry, no DOM): each returns a new state and never changes the one given.
//
// State: { schema, title, days, characters: [{ id, name, level, skills: { slug: rank 0–4 }, feats: [slug], formulas: [item uuid], coinsCp }],
//   npcs: [{ id, name, building, buildingId, services: [activity id] }], custom: [activity made by the GM], entries }
// Entry: { id, act, who (character or NPC id), for (character id who asked, optional), params, payer: "reserve"|"character",
//   note, override: { days, costCp } (GM only), dc (the GM's, null = the rule's), roll: { die, total, message } or null (null dice: the message
//   holds a secret result), got (what it gave, see store.js), status: "planned"|"paying"|"confirmed"|"refunding" (store.js), paid: { cp, from, minutes } }
import { CATALOGUE, cleanParams, DAY } from "./rules.js";
export { DAY };
export const SCHEMA = 1;
export const MAX_DAYS = 3650;

const fail = (code, data = {}) => Object.assign(new Error(code), { code, data });
const clone = (x) => structuredClone(x);
const wholeDays = (v) => { const n = typeof v === "number" ? v : NaN; return Number.isInteger(n) && n >= 0 && n <= MAX_DAYS ? n : null; };
const validDc = (v) => Number.isInteger(v) && v >= 1 && v <= 99;
const MAX_CP = 1e11; // a billion gp: past it a price is a typing error, and sums stay exact
const validCp = (v) => Number.isInteger(v) && v >= 0 && v <= MAX_CP;

export function createIntermission({ days, title = "", characters = [], npcs = [], custom = [] } = {}) {
  const n = wholeDays(days);
  if (n === null) throw fail("badDays");
  return { schema: SCHEMA, title, days: n, characters: clone(characters), npcs: clone(npcs), custom: clone(custom), entries: [] };
}

/** The GM changes the days. Nothing planned is deleted: what no longer fits is flagged and cannot be confirmed. */
export function setDays(state, days) {
  const n = wholeDays(days);
  if (n === null) throw fail("badDays");
  return { ...clone(state), days: n };
}

export const activities = (state) => [...CATALOGUE, ...state.custom.map(customDef)];
export const findActivity = (state, id) => activities(state).find((a) => a.id === id) ?? null;
const findPerson = (state, kind, id) => (kind === "npc" ? state.npcs : state.characters).find((p) => p.id === id) ?? null;

function customDef(c) {
  return { ...c, gm: true, fields: [], check: c.check ? () => c.check : undefined, quote: () => ({ minutes: c.days * DAY, costCp: c.costCp, problems: [] }) };
}

/** The GM adds an activity: a name, a short description, a gold cost, a day cost, optionally one NPC (and building). */
export function addCustom(state, { id, name, description = "", costCp = 0, days = 0, npc = null, building = "", check = null }) {
  const label = String(name ?? "").trim();
  if (!label) throw fail("noName");
  if (!validCp(costCp)) throw fail("badPrice");
  if (wholeDays(days) === null) throw fail("badDays");
  if (npc && !findPerson(state, "npc", npc)) throw fail("noPerson");
  if (check && (!check.skill || !validDc(check.dc))) throw fail("badDc");
  if (!id || findActivity(state, id)) throw fail("badId");
  const next = clone(state);
  next.custom.push({ id, kind: npc ? "npc" : "character", name: label.slice(0, 80), description: String(description).trim().slice(0, 400), costCp, days, npc, building: String(building).slice(0, 80), check: check ? { skill: String(check.skill), dc: check.dc } : null });
  return next;
}
export function removeCustom(state, id) {
  if (state.entries.some((e) => e.act === id)) throw fail("inUse");
  return { ...clone(state), custom: state.custom.filter((c) => c.id !== id) };
}

const usedBy = (state, id) => state.entries.some((e) => e.who === id && findActivity(state, e.act)?.kind === "npc");
/** The GM adds or edits an NPC; what is not given stays as it was. A service someone has asked for cannot be dropped. */
export function setNpc(state, { id, ...given }) {
  const old = findPerson(state, "npc", id), npc = { name: "", building: "", buildingId: null, services: [], ...old, ...Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) };
  const name = String(npc.name ?? "").trim().slice(0, 80);
  if (!/^[\w-]+$/.test(String(id ?? ""))) throw fail("badId");
  if (!name) throw fail("noName");
  const known = CATALOGUE.filter((a) => a.kind === "npc").map((a) => a.id);
  const made = { id, name, building: String(npc.building ?? "").trim().slice(0, 80), buildingId: npc.buildingId ? String(npc.buildingId).slice(0, 200) : null, services: known.filter((s) => npc.services?.includes(s)) };
  if (state.entries.some((e) => e.who === id && known.includes(e.act) && !made.services.includes(e.act))) throw fail("inUse");
  const next = clone(state);
  if (old) next.npcs[state.npcs.indexOf(old)] = made; else next.npcs.push(made);
  return next;
}
export function removeNpc(state, id) {
  if (!findPerson(state, "npc", id)) throw fail("noPerson");
  if (usedBy(state, id) || state.custom.some((c) => c.npc === id)) throw fail("inUse");
  return { ...clone(state), npcs: clone(state.npcs.filter((n) => n.id !== id)) };
}

/** May this NPC be asked for this activity? A GM activity tied to an NPC is that NPC's only. */
export const offers = (npc, act) => act.kind === "npc" && (act.gm ? act.npc === npc.id : !!npc.services?.includes(act.id));

export function addEntry(state, { id, act, who, for: asker = null, params = {}, payer = "reserve", note = "" }) {
  const def = findActivity(state, act);
  if (!def) throw fail("noActivity");
  const person = findPerson(state, def.kind, who);
  if (!person) throw fail("noPerson");
  if (def.kind === "npc" && !offers(person, def)) throw fail("notOffered");
  if (asker && !findPerson(state, "character", asker)) throw fail("noPerson");
  if (!["reserve", "character"].includes(payer)) throw fail("badPayer");
  if (payer === "character" && def.kind === "npc" && !asker) throw fail("noPayer");
  if (!id || state.entries.some((e) => e.id === id)) throw fail("badId");
  const given = params ?? {};
  for (const x of def.fields ?? []) {
    const v = given[x.key];
    if (v === undefined || v === null || v === "") continue;
    if (x.type === "price" && !validCp(Math.round(Number(v)))) throw fail("badPrice");
    if (x.only && !x.only.includes(v)) throw fail("badSkill");
  }
  const next = clone(state);
  next.entries.push({ id, act, who, for: asker, params: cleanParams(def, given), payer, note: String(note).slice(0, 400), override: null, dc: null, roll: null, status: "planned", paid: null });
  return next;
}
const entryOf = (state, id) => state.entries.find((e) => e.id === id) ?? (() => { throw fail("noEntry"); })();

const INTERRUPTED = ["paying", "refunding"];
const stillPlanned = (e) => { if (e.status !== "planned") throw fail(INTERRUPTED.includes(e.status) ? "interrupted" : "alreadyConfirmed"); };
export function removeEntry(state, id) {
  stillPlanned(entryOf(state, id));
  return { ...clone(state), entries: clone(state.entries.filter((e) => e.id !== id)) };
}

/** GM only: another price or duration for one entry (a discount, a slower smith); null gives the rule's back. */
export function overrideEntry(state, id, override) {
  stillPlanned(entryOf(state, id));
  if (override) {
    if (override.days != null && wholeDays(override.days) === null) throw fail("badDays");
    if (override.costCp != null && !validCp(override.costCp)) throw fail("badPrice");
  }
  const next = clone(state);
  entryOf(next, id).override = override ? { days: override.days ?? null, costCp: override.costCp ?? null } : null;
  return next;
}

/* Checks: an activity that rolls has a skill and a DC the GM may change; the outcome is always worked out from the dice
 * and the DC now, so a DC corrected after the roll corrects the outcome. */
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
/** Degree of success (Player Core 401): beat or miss by 10 is critical; a natural 20 or 1 moves it one step. */
export function degree(die, total, dc) {
  const step = total >= dc + 10 ? 3 : total >= dc ? 2 : total <= dc - 10 ? 0 : 1;
  return DEGREES[Math.min(3, Math.max(0, step + (die === 20 ? 1 : die === 1 ? -1 : 0)))];
}
/** { skill, by (the character who rolls: for an NPC's activity, the one who asked), dc, ruleDc, secret, roll, outcome } of an entry, or null when its activity needs no check. */
export function checkOf(state, entry) {
  const def = findActivity(state, entry.act), c = def?.check?.(cleanParams(def, entry.params));
  if (!c) return null;
  const dc = entry.dc ?? c.dc, roll = entry.roll ?? null;
  return { skill: c.skill, by: def.kind === "npc" ? entry.for : entry.who, dc, ruleDc: c.dc, secret: !!c.secret, roll, outcome: roll && roll.die !== null && dc !== null ? degree(roll.die, roll.total, dc) : null };
}
/** GM only: another DC for this entry; null gives the rule's back. */
export function setDc(state, id, dc) {
  if (dc !== null && !validDc(dc)) throw fail("badDc");
  if (!checkOf(state, entryOf(state, id))) throw fail("noCheck");
  const next = clone(state);
  entryOf(next, id).dc = dc;
  return next;
}
/** Why this check cannot be rolled now, or null. */
export function rollRefusal(state, id) {
  const e = entryOf(state, id), c = checkOf(state, e);
  return !c ? "noCheck" : c.roll ? "alreadyRolled" : c.dc === null ? "noDc" : !c.by ? "noRoller" : !c.skill || quote(state, e).problems.includes("skillUntrained") ? "skillUntrained" : null;
}
export function recordRoll(state, id, { die, total, message = null } = {}) {
  const why = rollRefusal(state, id);
  if (why) throw fail(why);
  const hidden = die === null && total === null && !!message; // a secret result stays in its chat message
  if (!hidden && (!Number.isInteger(die) || die < 1 || die > 20 || !Number.isInteger(total))) throw fail("badRoll");
  const next = clone(state);
  entryOf(next, id).roll = { die, total, message };
  return next;
}
/** GM only: the check may be rolled again. */
export function clearRoll(state, id) {
  const next = clone(state);
  entryOf(next, id).roll = null;
  return next;
}

/**
 * May this user do this? user: { isGM, characters: [ids they play] }. The one rule for the screen, the API and the
 * stores: players plan and roll for their own characters; anything else is the GM's.
 */
export function allowed(state, user, action, arg) {
  if (user.isGM) return true;
  const mine = (e) => !!e && !!user.characters?.includes(findActivity(state, e.act)?.kind === "npc" ? e.for : e.who);
  if (action === "addEntry") return mine(arg);
  const e = state.entries.find((x) => x.id === arg);
  if (action === "recordRoll") return mine(e);
  return action === "removeEntry" && mine(e) && e.status === "planned" && !e.roll;
}

/** What an entry costs now: { minutes, costCp, gainCp, problems }. A confirmed entry keeps what was paid. */
export function quote(state, entry) {
  const def = findActivity(state, entry.act);
  if (!def) return { minutes: 0, costCp: 0, gainCp: 0, problems: ["noActivity"] };
  const who = findPerson(state, def.kind, entry.who);
  const q = def.quote(cleanParams(def, entry.params), { who: who ?? {}, asker: entry.for ? findPerson(state, "character", entry.for) : null, outcome: checkOf(state, entry)?.outcome });
  const o = entry.override;
  if (entry.paid) return { minutes: entry.paid.minutes, costCp: entry.paid.cp, gainCp: q.gainCp ?? 0, problems: [] };
  const problems = q.problems.filter((p) => !(p === "noPrice" && o?.costCp != null));
  const costCp = o?.costCp ?? q.costCp;
  if (entry.act === "shopping" && costCp && entry.params.deal === "sell") problems.push("aSale"); // coins that would buy nothing
  else if (entry.act === "shopping" && costCp && !String(entry.params.item ?? "").trim()) problems.push("noItem");
  return { minutes: o?.days != null ? o.days * DAY : q.minutes, costCp, gainCp: q.gainCp ?? 0, problems: who ? problems : [...problems, "noPerson"] };
}

/** Is the result known? An activity without a check is decided as it stands; a secret one, only for the GM. */
export function decided(state, entry) {
  const c = checkOf(state, entry);
  return !c || !!c.outcome;
}
/** What a decided activity gives, or null: { kind: "scroll" | "item" | "potion" | "formula", qty, … } or { kind: "gold", cp }. A check must succeed, but for income, where a failure earns a little. */
export function gainOf(state, entry) {
  const def = findActivity(state, entry.act);
  if (!def || !decided(state, entry)) return null;
  const p = cleanParams(def, entry.params), outcome = checkOf(state, entry)?.outcome;
  if (entry.act === "earn-income") { const cp = quote(state, entry).gainCp; return cp ? { kind: "gold", cp } : null; }
  if (outcome && !["success", "criticalSuccess"].includes(outcome)) return null;
  if (entry.act === "craft-scroll") return { kind: "scroll", qty: p.qty, name: p.item, rank: p.rank, spell: p.spell };
  if (["craft", "npc-forge"].includes(entry.act)) return { kind: "item", qty: p.qty, name: p.item, uuid: p.uuid, priceCp: p.priceCp, level: p.itemLevel ?? 0 };
  if (entry.act === "shopping") { // a price only the GM gave is for the whole purchase
    const { costCp } = quote(state, entry), priced = p.priceCp || entry.override?.costCp != null || entry.paid;
    return p.deal === "buy" && p.item.trim() && priced ? { kind: "item", qty: p.qty, name: p.item, uuid: p.uuid, priceCp: p.priceCp || Math.ceil(costCp / p.qty), level: p.itemLevel } : null;
  }
  if (entry.act === "npc-formula") return p.uuid && entry.for ? { kind: "formula", qty: 1, name: p.item, uuid: p.uuid } : null;
  return entry.act === "npc-potion" ? { kind: "potion", qty: p.qty, potion: p.potion } : null;
}
/** Does it go through the GM: something to pay, or something to hand over? */
export const forGM = (state, entry) => quote(state, entry).costCp > 0 || entry.override?.costCp != null || !!gainOf(state, entry);

/** Days of one person in minutes of work (480 = one day): { total, used, left, firm }; firm = paid or free of charge. */
export function budget(state, who) {
  const total = state.days * DAY;
  let used = 0, firm = 0;
  for (const e of state.entries) {
    if (e.who !== who) continue;
    const q = quote(state, e);
    used += q.minutes;
    if (e.status !== "planned" || !q.costCp) firm += q.minutes;
  }
  return { total, used, firm, left: total - used };
}

const payerOf = (entry, def) => (entry.payer === "reserve" ? "reserve" : def?.kind === "npc" ? entry.for : entry.who);
const purseCp = (state, from, reserveCp) => (from === "reserve" ? reserveCp : findPerson(state, "character", from)?.coinsCp ?? 0);

/** Why an entry cannot be confirmed now (empty list = it can). `reserveCp` is the live content of the team reserve, null when no reserve was found. */
export function refusals(state, id, reserveCp) {
  const e = entryOf(state, id);
  if (e.status === "confirmed") return [{ code: "alreadyConfirmed" }];
  if (INTERRUPTED.includes(e.status)) return [{ code: "interrupted" }];
  const q = quote(state, e);
  const out = q.problems.map((code) => ({ code }));
  // free activities are never confirmed, but their days are taken (this entry's own days are not counted against it)
  const free = state.days * DAY - budget(state, e.who).firm + (q.costCp ? 0 : q.minutes);
  if (q.minutes > 0 && q.minutes > free) out.push({ code: "tooLong", minutes: q.minutes - free });
  const from = payerOf(e, findActivity(state, e.act)), purse = purseCp(state, from, reserveCp);
  if (q.costCp > 0 && from === "reserve" && typeof purse !== "number") out.push({ code: "noReserve" });
  else if (q.costCp > 0 && !(q.costCp <= purse)) out.push({ code: "tooDear", cp: q.costCp - (Number(purse) || 0) });
  return out;
}

/**
 * Confirm one entry. The caller takes `pay.cp` from `pay.from` (« reserve » or a character id) FIRST and stores the
 * returned state only when the coins really left. Throws « refused » with the list of reasons, changing nothing.
 */
export function confirm(state, id, reserveCp) {
  const why = refusals(state, id, reserveCp);
  if (why.length) throw fail("refused", { why });
  const next = clone(state), e = entryOf(next, id), q = quote(state, e);
  const from = payerOf(e, findActivity(state, e.act));
  e.status = "confirmed";
  e.paid = { cp: q.costCp, from, minutes: q.minutes };
  if (from !== "reserve") {
    const purse = findPerson(next, "character", from);
    purse.coinsCp = (purse.coinsCp ?? 0) - q.costCp;
  }
  return { state: next, pay: { cp: q.costCp, from } };
}

/** The GM undoes a confirmation: the entry is planned again and `pay.cp` goes back where it came from. */
export function refund(state, id) {
  const next = clone(state), e = entryOf(next, id);
  if (e.status !== "confirmed") throw fail("notConfirmed");
  if (e.got?.state === "giving") throw fail("interrupted");
  if (e.got?.state === "given" && !e.got.items && !e.got.cp) throw fail("collected"); // which item it was is not known
  const { cp, from } = e.paid;
  const purse = from !== "reserve" && findPerson(next, "character", from);
  if (purse === null) throw fail("noPerson"); // nobody left to give the coins back to
  e.status = "planned"; e.paid = null;
  if (purse) purse.coinsCp += cp;
  return { state: next, pay: { cp, from } };
}

/** Everything the screen shows, computed once. */
export function overview(state, reserveCp) {
  const rows = state.entries.map((e) => {
    const q = quote(state, e), why = refusals(state, e.id, reserveCp);
    return { entry: e, def: findActivity(state, e.act), check: checkOf(state, e), ...q, why, gain: gainOf(state, e), forGM: forGM(state, e), waits: e.status === "planned" && decided(state, e) && forGM(state, e), tooDear: why.some((w) => w.code === "tooDear"), tooLong: why.some((w) => w.code === "tooLong") };
  });
  const askedCp = rows.filter((r) => r.entry.status === "planned" && r.entry.payer === "reserve").reduce((s, r) => s + r.costCp, 0);
  const paidCp = rows.filter((r) => r.entry.paid?.from === "reserve").reduce((s, r) => s + r.entry.paid.cp, 0);
  const people = (list) => list.map((p) => ({ ...p, budget: budget(state, p.id), rows: rows.filter((r) => r.entry.who === p.id) }));
  return { rows, characters: people(state.characters), npcs: people(state.npcs), reserve: { nowCp: reserveCp ?? null, askedCp, afterCp: typeof reserveCp === "number" ? reserveCp - askedCp : null, paidCp, short: typeof reserveCp === "number" && askedCp > reserveCp } };
}
