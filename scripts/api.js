// The module's API: the same intermission for any other interface, with or without this module's own window.
// In Foundry it is game.modules.get("foundryrealm-intermission").api. A map module can show a building's services from
// `services({ building })` and draw the list from `list()`; every call goes through the same rules and the same store.
import { overview, activities, offers, rollRefusal, allowed } from "./core.js";
import { DAY } from "./rules.js";
import { activityName, entryText, skillName } from "./text.js";

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const refuse = (code) => { throw Object.assign(new Error(code), { code }); };

/** The store's change feed: `on(fn)` returns the function that stops it; a listener that breaks never fails a change. */
export function createFeed() {
  const listeners = new Set();
  return {
    on(fn) { const own = () => fn(); listeners.add(own); return () => { listeners.delete(own); }; },
    emit() { for (const fn of [...listeners]) try { fn(); } catch (err) { console.error("intermission: a listener failed", err); } },
  };
}

const rolling = new WeakMap(); // store → the entries whose dice are in the air: the screen and the API share it
/** Roll an entry's check through the store (its dice, or pf2e's) and record it. False when the roll was closed. */
export async function rollEntry(store, id) {
  if (!allowed(store.state(), store.user, "recordRoll", id)) refuse("notAllowed");
  const why = rollRefusal(store.state(), id);
  if (why) refuse(why);
  if (!rolling.has(store)) rolling.set(store, new Set());
  const air = rolling.get(store);
  if (air.has(id)) refuse("rolling");
  air.add(id);
  try {
    const result = await store.roll(id);
    if (result) await store.run("recordRoll", id, result);
    return !!result;
  } finally { air.delete(id); }
}

/** What this user may see of a check: a player gets neither the DC nor the result of a secret roll. */
export function seenCheck(check, user) {
  if (!check) return null;
  const hidden = check.secret && !user.isGM;
  return { skill: check.skill, dc: user.isGM ? check.dc : null, rolled: !!check.roll, total: hidden ? null : check.roll?.total ?? null, outcome: hidden ? null : check.outcome };
}

export function createApi(store, { t, lang }) {
  const row = (r) => {
    const check = seenCheck(r.check, store.user), e = r.entry;
    return { id: e.id, activity: e.act, name: activityName(r.def, t), what: entryText(e, t), kind: r.def?.kind ?? null, who: e.who, for: e.for, days: Math.round((r.minutes / DAY) * 100) / 100, of: store.state().days,
      costCp: r.costCp, payer: e.payer, affordable: !r.tooDear, paid: e.status === "confirmed", problems: r.why.map((w) => w.code),
      check: check && { skill: check.skill, label: skillName(check.skill, t, store.state().characters.find((c) => c.id === e.who)), dc: check.dc, rolled: check.rolled, total: check.total, outcome: check.outcome } };
  };
  return {
    version: 1,
    /** Every activity, or one character's: plain data, ready to draw. */
    list(character) {
      return overview(store.state(), store.reserveCp()).rows.filter((r) => character === undefined || r.entry.who === character).map(row);
    },
    /** The NPCs who offer something, all of them or those of one building (the id their GM linked them to). */
    services({ building } = {}) {
      const state = store.state();
      return state.npcs.filter((n) => building === undefined || n.buildingId === building)
        .map((n) => ({ id: n.id, name: n.name, building: n.building ?? "", buildingId: n.buildingId ?? null, activities: activities(state).filter((a) => offers(n, a)).map((a) => ({ id: a.id, name: activityName(a, t) })) }));
    },
    /** Plan an activity or ask for a service: { act, who, for?, params?, payer?, note? }. Resolves to its id. */
    async plan(request) {
      const id = newId();
      await store.run("addEntry", { ...request, id });
      return id;
    },
    remove: (id) => store.run("removeEntry", id),
    /** Roll its check. Resolves to what this user may see, { rolled, total, outcome }, or null when the roll was closed. */
    async roll(id) {
      if (!(await rollEntry(store, id))) return null;
      const { rolled, total, outcome } = seenCheck(overview(store.state(), store.reserveCp()).rows.find((r) => r.entry.id === id).check, store.user);
      return { rolled, total, outcome };
    },
    /** Call fn after every change; returns the function that stops it. */
    onChange: (fn) => store.onChange(fn),
  };
}
