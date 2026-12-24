// One intermission: the days the GM gives, what each character and each NPC does with them, and what the team reserve
// pays. Pure functions on plain JSON (no Foundry, no DOM): each returns a new state and never changes the one given.
//
// State: { schema, title, days, characters: [{ id, name, level, skills: { slug: rank 0–4 }, feats: [slug], coinsCp }],
//   npcs: [{ id, name, building, buildingId, services: [activity id] }], custom: [activity made by the GM], entries }
// Entry: { id, act, who (character or NPC id), for (character id who asked, optional), params, payer: "reserve"|"character",
//   note, override: { days, costCp } (GM only), status: "planned"|"confirmed", paid: { cp, from, minutes } }
import { CATALOGUE, cleanParams, DAY } from "./rules.js";
export { DAY };
export const SCHEMA = 1;
export const MAX_DAYS = 3650;

const fail = (code, data = {}) => Object.assign(new Error(code), { code, data });
const clone = (x) => structuredClone(x);
const wholeDays = (v) => { const n = typeof v === "number" ? v : NaN; return Number.isInteger(n) && n >= 0 && n <= MAX_DAYS ? n : null; };
const validCp = (v) => Number.isSafeInteger(v) && v >= 0;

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
  return { ...c, gm: true, fields: [], quote: () => ({ minutes: c.days * DAY, costCp: c.costCp, problems: [] }) };
}

/** The GM adds an activity: a name, a short description, a gold cost, a day cost, optionally one NPC (and building). */
export function addCustom(state, { id, name, description = "", costCp = 0, days = 0, npc = null, building = "" }) {
  const label = String(name ?? "").trim();
  if (!label) throw fail("noName");
  if (!validCp(costCp)) throw fail("badPrice");
  if (wholeDays(days) === null) throw fail("badDays");
  if (npc && !findPerson(state, "npc", npc)) throw fail("noPerson");
  if (!id || findActivity(state, id)) throw fail("badId");
  const next = clone(state);
  next.custom.push({ id, kind: npc ? "npc" : "character", name: label.slice(0, 80), description: String(description).trim().slice(0, 400), costCp, days, npc, building: String(building).slice(0, 80) });
  return next;
}
export function removeCustom(state, id) {
  if (state.entries.some((e) => e.act === id)) throw fail("inUse");
  return { ...clone(state), custom: state.custom.filter((c) => c.id !== id) };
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
  const next = clone(state);
  next.entries.push({ id, act, who, for: asker, params: cleanParams(def, params), payer, note: String(note).slice(0, 400), override: null, status: "planned", paid: null });
  return next;
}
const entryOf = (state, id) => state.entries.find((e) => e.id === id) ?? (() => { throw fail("noEntry"); })();

export function removeEntry(state, id) {
  if (entryOf(state, id).status === "confirmed") throw fail("alreadyConfirmed");
  return { ...clone(state), entries: clone(state.entries.filter((e) => e.id !== id)) };
}

/** GM only: another price or duration for one entry (a discount, a slower smith); null gives the rule's back. */
export function overrideEntry(state, id, override) {
  if (entryOf(state, id).status === "confirmed") throw fail("alreadyConfirmed");
  if (override) {
    if (override.days != null && wholeDays(override.days) === null) throw fail("badDays");
    if (override.costCp != null && !validCp(override.costCp)) throw fail("badPrice");
  }
  const next = clone(state);
  entryOf(next, id).override = override ? { days: override.days ?? null, costCp: override.costCp ?? null } : null;
  return next;
}

/** What an entry costs now: { minutes, costCp, gainCp, problems }. A confirmed entry keeps what was paid. */
export function quote(state, entry) {
  const def = findActivity(state, entry.act);
  if (!def) return { minutes: 0, costCp: 0, gainCp: 0, problems: ["noActivity"] };
  const who = findPerson(state, def.kind, entry.who);
  const q = def.quote(cleanParams(def, entry.params), { who });
  const o = entry.override;
  if (entry.paid) return { minutes: entry.paid.minutes, costCp: entry.paid.cp, gainCp: q.gainCp ?? 0, problems: [] };
  const problems = q.problems.filter((p) => !(p === "noPrice" && o?.costCp != null));
  return { minutes: o?.days != null ? o.days * DAY : q.minutes, costCp: o?.costCp ?? q.costCp, gainCp: q.gainCp ?? 0, problems: who ? problems : [...problems, "noPerson"] };
}

/** Days of one person: { total, used, confirmed, left } in minutes of work (480 = one day). */
export function budget(state, who) {
  const total = state.days * DAY;
  let used = 0, confirmed = 0;
  for (const e of state.entries) {
    if (e.who !== who) continue;
    const m = quote(state, e).minutes;
    used += m;
    if (e.status === "confirmed") confirmed += m;
  }
  return { total, used, confirmed, left: total - used };
}

const payerOf = (entry, def) => (entry.payer === "reserve" ? "reserve" : def?.kind === "npc" ? entry.for : entry.who);
const purseCp = (state, from, reserveCp) => (from === "reserve" ? reserveCp : findPerson(state, "character", from)?.coinsCp ?? 0);

/** Why an entry cannot be confirmed now (empty list = it can). `reserveCp` is the live content of the team reserve. */
export function refusals(state, id, reserveCp) {
  const e = entryOf(state, id);
  if (e.status === "confirmed") return [{ code: "alreadyConfirmed" }];
  const q = quote(state, e);
  const out = q.problems.map((code) => ({ code }));
  const free = state.days * DAY - budget(state, e.who).confirmed;
  if (q.minutes > 0 && q.minutes > free) out.push({ code: "tooLong", minutes: q.minutes - free });
  const purse = purseCp(state, payerOf(e, findActivity(state, e.act)), reserveCp);
  if (q.costCp > 0 && !(q.costCp <= purse)) out.push({ code: "tooDear", cp: q.costCp - (Number(purse) || 0) });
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
    return { entry: e, def: findActivity(state, e.act), ...q, why, tooDear: why.some((w) => w.code === "tooDear"), tooLong: why.some((w) => w.code === "tooLong") };
  });
  const askedCp = rows.filter((r) => r.entry.status === "planned" && r.entry.payer === "reserve").reduce((s, r) => s + r.costCp, 0);
  const paidCp = rows.filter((r) => r.entry.paid?.from === "reserve").reduce((s, r) => s + r.entry.paid.cp, 0);
  const people = (list) => list.map((p) => ({ ...p, budget: budget(state, p.id), rows: rows.filter((r) => r.entry.who === p.id) }));
  return { rows, characters: people(state.characters), npcs: people(state.npcs), reserve: { nowCp: reserveCp, askedCp, afterCp: reserveCp - askedCp, paidCp, short: askedCp > reserveCp } };
}
