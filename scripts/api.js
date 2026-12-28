// The module's API: the same intermission for any other interface, with or without this module's own window.
// In Foundry it is game.modules.get("foundryrealm-intermission").api. A map module can show a building's services from
// `services({ building })` and draw the list from `list()`; every call goes through the same rules and the same store.
import { overview, activities, offers, rollRefusal, allowed } from "./core.js";
import { DAY } from "./rules.js";
import { entryId } from "./store.js";
import { iconOf } from "./icons.js";
import { activityName, entryText, skillName } from "./text.js";

const refuse = (code) => { throw Object.assign(new Error(code), { code }); };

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

/** `open(target)` is given by whoever holds the window (main.js, the page). */
export function createApi(store, { t, lang, open = null }) {
  const row = (r) => {
    const check = seenCheck(r.check, store.user), e = r.entry;
    // « paying » is a stopped payment only for the client that pays; elsewhere it may be under way
    const interrupted = (["paying", "refunding"].includes(e.status) || e.got?.state === "giving") && !!store.user.isActiveGM && !store.moving(e.id);
    return { id: e.id, activity: e.act, icon: iconOf(e.act), result: !e.got ? null : { state: e.got.state, items: e.got.items ?? [], cp: e.got.cp ?? 0 }, waits: r.waits, name: activityName(r.def, t), what: entryText(e, t), kind: r.def?.kind ?? null, who: e.who, for: e.for, days: Math.round((r.minutes / DAY) * 100) / 100, of: store.state().days,
      costCp: r.costCp, payer: e.payer, affordable: !r.tooDear, paid: e.status === "confirmed", interrupted, problems: r.why.map((w) => w.code).filter((c) => c !== "interrupted" || interrupted),
      check: check && { skill: check.skill, label: skillName(check.skill, t, store.state().characters.find((c) => c.id === r.check.by)), dc: check.dc, rolled: check.rolled, total: check.total, outcome: check.outcome } };
  };
  return {
    version: 1,
    /** Every activity, or one character's: plain data, ready to draw. */
    list(character) {
      return overview(store.state(), store.reserveCp()).rows.filter((r) => character === undefined || r.entry.who === character).map(row);
    },
    /** The NPCs who offer something, all of them or those of one building (the id given to `link`, compared as it is; an empty one is nobody's). */
    services({ building } = {}) {
      const state = store.state();
      return state.npcs.filter((n) => building === undefined || (!!building && n.buildingId === building))
        .map((n) => ({ id: n.id, name: n.name, building: n.building ?? "", buildingId: n.buildingId ?? null, activities: activities(state).filter((a) => offers(n, a)).map((a) => ({ id: a.id, name: activityName(a, t) })) }));
    },
    /** Plan an activity or ask for a service: { act, who, for?, params?, payer?, note? }. Resolves to its id. */
    async plan(request) {
      const id = entryId(store.state(), request);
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
    /** GM only: say which building this NPC works in. The id is the caller's own text: this module only compares it. */
    async link(npc, building) {
      if (!store.user.isGM) refuse("notAllowed");
      if (!store.state().npcs.some((n) => n.id === npc)) refuse("noPerson");
      await store.run("setNpc", { id: npc, buildingId: building || null });
    },
    /** Open this module's own window: on a character's list, an NPC's « ask for a service » form, or a building's NPCs. */
    async open(target = {}) {
      if (!open) refuse("noWindow");
      return open(target);
    },
    /** Call fn after every change; returns the function that stops it. */
    onChange: (fn) => store.onChange(fn),
  };
}
