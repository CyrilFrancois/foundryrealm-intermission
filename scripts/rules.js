// The PF2e Remaster activities of an intermission: what each costs in days and gold, and what it needs.
// Every entry names its rule; figures were read on Archives of Nethys on 2026-12-24. An entry's `quote(params, ctx)`
// returns { minutes, costCp, gainCp?, problems: [code] }; its `check(params)`, when the activity rolls, { skill, dc, secret? }
// (dc null: only the GM knows it). No rules text is copied: names, numbers and links only.
import { GP } from "./money.js";

export const DAY = 480; // one downtime day of work = 8 hours (Treat Disease and Subsist count a day's work as 8 hours)
const HOUR = 60;
const WEEK = 7 * DAY;
export const MONTH_DAYS = 30; // « at least a month » (Rules 2450): the GM can change it on the entry
const AON = "https://2e.aonprd.com";
const rule = (path, book) => ({ url: AON + path, book });

// Table 4-2 Income Earned, in copper: [failed, trained, expert, master, legendary]. Row 21 = level 20 critical success.
export const INCOME = [
  [1, 5, 5, 5, 5], [2, 20, 20, 20, 20], [4, 30, 30, 30, 30], [8, 50, 50, 50, 50], [10, 70, 80, 80, 80],
  [20, 90, 100, 100, 100], [30, 150, 200, 200, 200], [40, 200, 250, 250, 250], [50, 250, 300, 300, 300],
  [60, 300, 400, 400, 400], [70, 400, 500, 600, 600], [80, 500, 600, 800, 800], [90, 600, 800, 1000, 1000],
  [100, 700, 1000, 1500, 1500], [150, 800, 1500, 2000, 2000], [200, 1000, 2000, 2800, 2800],
  [250, 1300, 2500, 3600, 4000], [300, 1500, 3000, 4500, 5500], [400, 2000, 4500, 7000, 9000],
  [600, 3000, 6000, 10000, 13000], [800, 4000, 7500, 15000, 20000], [0, 5000, 9000, 17500, 30000],
];
export const LEARN_SPELL_GP = [2, 2, 6, 16, 36, 70, 140, 300, 650, 1500, 7000]; // Table 4-3, by rank (0 = cantrip)
export const FORMULA_CP = [50, ...[1, 2, 3, 5, 8, 13, 18, 25, 35, 50, 70, 100, 150, 225, 325, 500, 750, 1200, 2000, 3500].map((g) => g * GP)]; // Table 6-13
export const SPELLCASTING_GP = [0, 3, 7, 18, 40, 80, 160, 360, 720, 1800]; // Spellcasting Services, by rank
export const SCROLL_GP = [0, 4, 12, 30, 70, 150, 300, 600, 1300, 3000, 8000]; // Magic Scroll, by spell rank; its item level is 2 × rank − 1
export const LEARN_SPELL_DC = [15, 15, 18, 20, 23, 26, 28, 31, 34, 36, 41]; // Table 4-3, by rank
export const DC_BY_LEVEL = [14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40]; // GM Core 52, Rules 2629
const RARITY_DC = { common: 0, uncommon: 2, rare: 5, unique: 10 }; // pf2e 8.7.2 rarityToDCAdjustment; the GM edits any DC
const UNCOMMON_DC = RARITY_DC.uncommon;
const TRAINED_DC = 15; // Simple DCs, Rules 2628
export const HEALING_POTIONS = [{ id: "minor", level: 1, gp: 4 }, { id: "lesser", level: 3, gp: 12 }, { id: "moderate", level: 6, gp: 50 }, { id: "greater", level: 12, gp: 400 }, { id: "major", level: 18, gp: 5000 }];

const int = (v, lo, hi, def = lo) => {
  const n = v === "" || v == null ? NaN : Math.trunc(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
};
/** Income for one day at a task level and proficiency rank (1 trained … 4 legendary). */
export const incomeCp = (level, rank) => INCOME[int(level, 0, 21)][int(rank, 1, 4)];
/** What a day earns once the check is known (before it, a success is supposed). */
const earnedCp = (level, rank, outcome) => (outcome === "criticalFailure" ? 0 : outcome === "failure" ? INCOME[level][0] : incomeCp(outcome === "criticalSuccess" ? level + 1 : level, rank));
/** Is this item's formula in the character's pf2e formula book? */
const knows = (who, uuid) => !!uuid && !!who?.formulas?.includes(uuid);
export const craftRankNeeded = (level) => (level >= 17 ? 4 : level >= 9 ? 3 : 1);

/**
 * Craft (Actions 2385), planned on a success: set-up 2 days (1 with the formula); half the Price at once; the other
 * half paid, or lowered by the Income Earned value of the crafter's own level for each extra day.
 * A batch of up to four of the same consumable takes one set-up (Skills 37).
 */
export function craftQuote({ priceCp = 0, per = 1, itemLevel = 0, qty = 1, formula = false, consumable = false, extraDays = 0, magical = false, alchemical = false, uncommon = false, uuid = "" }, who = {}) {
  const problems = [];
  formula ||= knows(who, uuid);
  const rank = who.skills?.crafting ?? 0;
  const n = int(qty, 1, 99);
  const batches = consumable ? Math.ceil(n / 4) : n;
  const total = share(priceCp, n, per);
  const half = Math.ceil(total / 2);
  const extra = int(extraDays, 0, 3650);
  const lower = extra * (rank ? incomeCp(who.level ?? 0, rank) : 0);
  if (rank < craftRankNeeded(itemLevel)) problems.push("craftRank");
  if (itemLevel > (who.level ?? 0)) problems.push("itemLevel");
  if (magical && !who.feats?.includes("magical-crafting")) problems.push("magicalCrafting");
  if (alchemical && !who.feats?.includes("alchemical-crafting")) problems.push("alchemicalCrafting");
  if (uncommon && !formula) problems.push("needsFormula"); // « common, or you must otherwise have access to it »; a formula gives access (Rules 2214)
  if (!total) problems.push("noPrice");
  return { minutes: (batches * (formula ? 1 : 2) + extra) * DAY, costCp: half + Math.max(0, total - half - lower), problems };
}

/**
 * Craft scrolls, a common house rule: half the Price of the batch, 2 days for up to four
 * (1 with the formula), and a Crafting check at the scroll's own level, not the spell's rank.
 */
export function scrollQuote({ rank = 1, qty = 4, formula = false, spell = "", base = 1, castings = false }, who = {}) {
  const level = 2 * rank - 1, problems = [];
  if ((who.skills?.crafting ?? 0) < craftRankNeeded(level)) problems.push("craftRank");
  if (level > (who.level ?? 0)) problems.push("itemLevel");
  if (!who.feats?.includes("magical-crafting")) problems.push("magicalCrafting");
  if (spell && base > rank) problems.push("spellRank"); // Rules 3197: a scroll holds the spell at the scroll's rank
  if (spell && !castings) problems.push("needsCastings"); // Rules 3201: one casting per scroll, declared by the player
  return { minutes: Math.ceil(qty / 4) * (formula ? 1 : 2) * DAY, costCp: (SCROLL_GP[rank] * GP * qty) / 2, problems };
}

const f = (key, type, extra = {}) => ({ key, type, ...extra });
const days = (max = 365) => f("days", "int", { min: 1, max, def: 1 });
const PER = f("per", "int", { min: 1, max: 1000, def: 1, hidden: true }); // the price is for this many: pf2e prices ammunition by ten
const share = (priceCp, qty, per = 1) => Math.ceil(Math.max(0, Math.round(priceCp)) * qty / per);
const ITEM = f("uuid", "text", { hidden: true }); // the pf2e item dropped on the form: what lands in the inventory
const RANK = f("rank", "int", { min: 1, max: 10, def: 1 });

/** kind « character »: spends a character's days. kind « npc »: an NPC does it, on their own days. */
export const CATALOGUE = [
  { id: "craft", kind: "character", skill: "crafting", place: "workshop", rule: rule("/Actions.aspx?ID=2385", "Player Core 237"),
    fields: [f("item", "text"), ITEM, PER, f("priceCp", "price", { required: true }), f("itemLevel", "int", { min: 0, max: 20, def: 1 }), f("qty", "int", { min: 1, max: 99, def: 1 }), f("extraDays", "int", { min: 0, max: 365, def: 0 }), f("formula", "bool"), f("consumable", "bool"), f("magical", "bool"), f("alchemical", "bool"), f("uncommon", "bool")],
    check: (p) => ({ skill: "crafting", dc: DC_BY_LEVEL[p.itemLevel] + (p.uncommon ? UNCOMMON_DC : 0) }), quote: (p, c) => craftQuote(p, c.who) },
  { id: "craft-scroll", kind: "character", skill: "crafting", rule: rule("/Equipment.aspx?ID=2962", "GM Core 262"),
    // the hidden fields come from the sheet's « Craft scrolls » button: the spell, its own rank and rarity, its castings
    fields: [f("item", "text"), RANK, f("qty", "int", { min: 1, max: 99, def: 4 }), f("formula", "bool"), f("spell", "text", { hidden: true }), f("base", "int", { min: 1, max: 10, def: 1, hidden: true }), f("rarity", "choice", { choices: ["common", "uncommon", "rare", "unique"], def: "common", hidden: true }), f("castings", "bool", { hidden: true })],
    check: (p) => ({ skill: "crafting", dc: DC_BY_LEVEL[2 * p.rank - 1] + RARITY_DC[p.rarity] }), quote: (p, c) => scrollQuote(p, c.who) },
  { id: "earn-income", kind: "character", rule: rule("/Actions.aspx?ID=2364", "Player Core 228"),
    fields: [days(), f("taskLevel", "int", { min: 0, max: 20, def: 1 }), f("skill", "skill")],
    check: (p) => ({ skill: p.skill, dc: DC_BY_LEVEL[p.taskLevel] }),
    quote: (p, c) => {
      const rank = c.who?.skills?.[p.skill] ?? 0;
      return { minutes: p.days * DAY, costCp: 0, gainCp: rank ? p.days * earnedCp(p.taskLevel, rank, c.outcome) : 0, problems: rank ? [] : ["skillUntrained"] };
    } },
  { id: "learn-spell", kind: "character", place: "teacher", rule: rule("/Actions.aspx?ID=2366", "Player Core 230"),
    fields: [f("item", "text"), RANK, f("skill", "skill", { only: ["arcana", "nature", "occultism", "religion"] })],
    check: (p) => ({ skill: p.skill, dc: LEARN_SPELL_DC[p.rank] }), quote: (p) => ({ minutes: p.rank * HOUR, costCp: LEARN_SPELL_GP[p.rank] * GP, problems: [] }) },
  { id: "retrain-feat", kind: "character", place: "teacher", rule: rule("/Rules.aspx?ID=2448", "Player Core 441"), fields: [f("item", "text")], quote: () => ({ minutes: WEEK, costCp: 0, problems: [] }) },
  { id: "retrain-skill", kind: "character", place: "teacher", rule: rule("/Rules.aspx?ID=2449", "Player Core 441"), fields: [f("item", "text")], quote: () => ({ minutes: WEEK, costCp: 0, problems: [] }) },
  { id: "retrain-class", kind: "character", place: "teacher", rule: rule("/Rules.aspx?ID=2450", "Player Core 441"), fields: [f("item", "text"), f("major", "bool")], quote: (p) => ({ minutes: p.major ? MONTH_DAYS * DAY : WEEK, costCp: 0, problems: [] }) },
  { id: "transfer-rune", kind: "character", skill: "crafting", place: "workshop", rule: rule("/Rules.aspx?ID=3166", "GM Core 225"),
    fields: [f("item", "text"), f("priceCp", "price", { required: true }), f("itemLevel", "int", { min: 0, max: 20, def: 1 }), f("runestone", "bool")],
    check: (p) => ({ skill: "crafting", dc: DC_BY_LEVEL[p.itemLevel] }),
    quote: (p, c) => ({ minutes: DAY, costCp: p.runestone ? 0 : Math.ceil(p.priceCp / 10), problems: [...(p.priceCp || p.runestone ? [] : ["noPrice"]), ...(c.who?.feats?.includes("magical-crafting") ? [] : ["magicalCrafting"])] }) },
  { id: "treat-disease", kind: "character", skill: "medicine", rule: rule("/Actions.aspx?ID=2397", "Player Core 242"), fields: [days()], check: () => ({ skill: "medicine", dc: null }), quote: (p, c) => ({ minutes: p.days * DAY, costCp: 0, problems: c.who?.skills?.medicine ? [] : ["skillUntrained"] }) },
  { id: "forgery", kind: "character", skill: "society", rule: rule("/Actions.aspx?ID=2402", "Player Core 244"), fields: [f("item", "text"), f("days", "int", { min: 1, max: 7, def: 1 })], check: () => ({ skill: "society", dc: 20, secret: true }), quote: (p, c) => ({ minutes: p.days * DAY, costCp: 0, problems: c.who?.skills?.society ? [] : ["skillUntrained"] }) },
  { id: "subsist", kind: "character", rule: rule("/Actions.aspx?ID=2368", "Player Core 232"), fields: [days(), f("skill", "skill", { only: ["society", "survival"] })], check: (p) => ({ skill: p.skill, dc: TRAINED_DC }), quote: (p) => ({ minutes: p.days * DAY, costCp: 0, problems: [] }) },
  { id: "rest", kind: "character", rule: rule("/Actions.aspx?ID=2633", "Player Core 440"), fields: [days()], quote: (p) => ({ minutes: p.days * DAY, costCp: 0, problems: [] }) },
  { id: "shopping", kind: "character", place: "shop", rule: rule("/Rules.aspx?ID=2451", "Player Core 441"),
    // what is bought is handed over once paid; a sale moves nothing: the GM settles it
    fields: [f("deal", "choice", { choices: ["buy", "sell"], def: "buy" }), f("item", "text"), ITEM, PER, f("priceCp", "price"), f("itemLevel", "int", { min: 0, max: 20, def: 0 }), f("qty", "int", { min: 1, max: 99, def: 1 })], quote: (p) => ({ minutes: DAY, costCp: p.deal === "sell" ? 0 : share(p.priceCp, p.qty, p.per), problems: p.deal === "buy" && p.item.trim() && !p.priceCp ? ["noPrice"] : [] }) },
  { id: "gather-information", kind: "character", skill: "diplomacy", rule: rule("/Actions.aspx?ID=2391", "Player Core 239"), fields: [f("item", "text")], check: () => ({ skill: "diplomacy", dc: TRAINED_DC, secret: true }), quote: () => ({ minutes: 2 * HOUR, costCp: 0, problems: [] }) },
  { id: "repair", kind: "character", skill: "crafting", rule: rule("/Actions.aspx?ID=2384", "Player Core 236"), fields: [f("item", "text"), f("itemLevel", "int", { min: 0, max: 20, def: 1 })], check: (p) => ({ skill: "crafting", dc: DC_BY_LEVEL[p.itemLevel] }), quote: (p, c) => ({ minutes: 10, costCp: 0, problems: c.who?.skills?.crafting ? [] : ["skillUntrained"] }) },

  // An NPC's item is bought at its full Price (Rules 2146, 2617). The rules give no time for an NPC's work: the default
  // is Craft's own set-up of 2 days, which the GM changes on the entry.
  { id: "npc-forge", kind: "npc", place: "workshop", rule: rule("/Rules.aspx?ID=2617", "GM Core 48"),
    fields: [f("item", "text"), ITEM, PER, f("priceCp", "price", { required: true }), f("qty", "int", { min: 1, max: 99, def: 1 }), f("days", "int", { min: 1, max: 365, def: 2 })],
    quote: (p) => ({ minutes: p.days * DAY, costCp: share(p.priceCp, p.qty, p.per), problems: p.priceCp ? [] : ["noPrice"] }) },
  { id: "npc-potion", kind: "npc", place: "alchemist", rule: rule("/Equipment.aspx?ID=2943", "GM Core 259"),
    fields: [f("potion", "choice", { choices: HEALING_POTIONS.map((x) => x.id), def: "minor" }), f("qty", "int", { min: 1, max: 99, def: 1 }), f("days", "int", { min: 0, max: 365, def: 0 })],
    quote: (p) => ({ minutes: p.days * DAY, costCp: (HEALING_POTIONS.find((x) => x.id === p.potion)?.gp ?? 0) * GP * p.qty, problems: [] }) },
  { id: "npc-spell", kind: "npc", place: "temple", rule: rule("/Rules.aspx?ID=2217", "Player Core 295"),
    fields: [f("item", "text"), { ...RANK, max: 9 }, f("extraCp", "price")], quote: (p) => ({ minutes: 0, costCp: SPELLCASTING_GP[p.rank] * GP + (p.extraCp || 0), problems: [] }) },
  { id: "npc-formula", kind: "npc", place: "workshop", rule: rule("/Rules.aspx?ID=2214", "Player Core 294"),
    fields: [f("item", "text"), ITEM, f("itemLevel", "int", { min: 0, max: 20, def: 1 })],
    // pf2e's formula book holds compendium or world items, on a character: not a typed name, nor an item somebody carries
    quote: (p, c) => ({ minutes: HOUR, costCp: FORMULA_CP[p.itemLevel], problems: [...(!p.uuid || /^(Actor|Scene)\./.test(p.uuid) ? ["formulaItem"] : knows(c.asker, p.uuid) ? ["formulaKnown"] : []), ...(c.asker ? [] : ["noReader"])] }) },
  { id: "npc-errand", kind: "npc", rule: rule("/Equipment.aspx?ID=67", "Core Rulebook 294 (legacy)"),
    fields: [f("item", "text"), days(), f("skilled", "bool"), f("danger", "bool")],
    quote: (p) => ({ minutes: p.days * DAY, costCp: p.days * (p.skilled ? 50 : 10) * (p.danger ? 2 : 1), problems: [] }) },
];

/** Raw form or stored values to the typed parameters a quote expects (missing or absurd values become the default). */
export function cleanParams(def, raw = {}) {
  const out = {};
  for (const x of def.fields ?? []) {
    const v = raw[x.key];
    if (x.type === "int") out[x.key] = int(v, x.min, x.max, x.def ?? x.min);
    else if (x.type === "bool") out[x.key] = v === true || v === "on" || v === "true";
    else if (x.type === "price") out[x.key] = Math.max(0, Math.round(Number(v) || 0));
    else if (x.type === "choice") out[x.key] = x.choices.includes(v) ? v : x.def;
    else out[x.key] = String(v ?? "").slice(0, 200);
  }
  return out;
}
