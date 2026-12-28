// Where an intermission is kept, and how it is paid: the actors' flags to core.js's state, an action to its writes.
// Pure: every read, write and coin goes through `io`, which main.js gives from Foundry and the tests from memory.
//
// Each person writes only on an actor they own (Foundry's server refuses anything else):
//   a character's actor  entries.<id>   the plan: id, round, act, who, for, params, payer, note, roll
//   the party's actor    entries.<id>   an NPC's service nobody in particular asked for
//                        table          { schema, round, title, days, npcs, custom }
//                        overrides.<id>, dcs.<id>   the GM's price and days, the GM's DC
//                        payments.<id>  { state: paying | paid | refunding, cp, from, purse, minutes, entry, by, at, got }
//                        turn.<token>   whose turn it is to move coins and items (turns.js)
//   got: what the activity gave. null = not yet; { state: giving | given | taking | failed | nothing, items: [{ uuid, name, qty }], cp, purse }.
//   The first version wrote no « got », or true: such a payment is never handed over by itself.
// An id starts with its holder's (« <actor id>-… » or « party-… »), so nobody can plan under another's id.
// « New intermission » starts a new round: a plan of another round counts for nothing, wherever its actor was.
//
// io: { user: { name, isGM, isActiveGM, characters: [id] }, party() → { id, flags } | null, characters() → [{ id, uuid, flags, … }],
//   reserve() → { uuid, cp } | null, purse(uuid) → { uuid, cp } | null, write(actorId, { set: { path: value }, del: [path] }),
//   take(uuid, cp) → false when the purse is short, give(uuid, cp), roll(entry, check) → { die, total, message } | null,
//   dice(message, entryId) → { die, total } | null, say(kind, data), now(),
//   deliver(entry, gain, character id or null = the party) → { items } | null when nothing was added, takeBack(got) → false when it is gone, exists(uuid),
//   turns(actorId), mark(actorId, token, count), wait(ms): turns.js's, onChange(fn) }
import * as C from "./core.js";
import { findActivity } from "./core.js";
import { createFeed } from "./feed.js";
import { createTurns } from "./turns.js";

const fail = (code, data = {}) => Object.assign(new Error(code), { code, data });
const STATUS = { paying: "paying", paid: "confirmed", refunding: "refunding" };
const NO_DICE = (roll) => roll && { die: null, total: null, message: roll.message ?? null };

/** Who keeps an entry: the character who does it or asks for it, else the party. */
export const holderOf = (kind, e) => (kind === "npc" ? e.for || "party" : e.who);
const goodId = (id, holder) => typeof id === "string" && id.startsWith(`${holder}-`) && /^[\w-]+$/.test(id);

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
/** A new id for this request, in its holder's name. */
export const entryId = (state, request) => `${holderOf(findActivity(state, request.act)?.kind, request)}-${newId()}`;

/** The plan as written down: never the dice of a secret check, only the message that holds them. */
function planOf(state, e) {
  const { id, act, who, for: asker, params, payer, note, roll } = e;
  return { id, round: state.round, act, who, for: asker, params, payer, note, roll: C.checkOf(state, e)?.secret ? NO_DICE(roll) : roll };
}

/** The flags of the party and its characters → core.js's state. What is not well made, or not where it belongs, is left out. */
export function assemble(io) {
  const party = io.party(), flags = party?.flags ?? {}, people = party ? io.characters() : [], table = flags.table ?? {};
  let state = C.createIntermission({ days: 0, title: String(table.title ?? ""), npcs: table.npcs ?? [], custom: table.custom ?? [],
    characters: people.map(({ flags: _, ...c }) => c) });
  state.round = String(table.round ?? "");
  if (Number.isInteger(table.days)) try { state = C.setDays(state, table.days); } catch { /* unreadable: 0 day, the GM types it again */ }
  const payments = Object.fromEntries(Object.entries(flags.payments ?? {}).filter(([, p]) => STATUS[p?.state] && p.entry));
  const rolled = (e, roll) => {
    if (!roll) return;
    const secret = C.checkOf(state, e)?.secret, dice = secret ? io.dice(roll.message, e.id) : roll;
    const value = { die: dice?.die ?? null, total: dice?.total ?? null, message: roll.message ?? null };
    try { e.roll = C.recordRoll(state, e.id, value).entries.find((x) => x.id === e.id).roll; } catch { /* unreadable: not rolled */ }
  };
  const paid = (key, mine) => { // drawn from the copy: what the player changes afterwards counts for nothing
    const p = payments[key], e = { ...structuredClone(p.entry), id: key, override: null, dc: flags.dcs?.[key] ?? null, roll: null, got: p.got === true ? { state: "given" } : p.got ?? null, status: STATUS[p.state], paid: { cp: p.cp, from: p.from, minutes: p.minutes } };
    state.entries.push(e);
    rolled(e, p.entry.roll ?? mine?.roll);
    delete payments[key];
  };
  const live = [["party", flags.entries], ...people.map((c) => [c.id, c.flags?.entries])];
  for (const [holder, entries] of live) for (const [key, raw] of Object.entries(entries ?? {})) {
    if (!raw || typeof raw !== "object" || raw.id !== key || !goodId(key, holder) || String(raw.round ?? "") !== state.round) continue;
    if (payments[key]) { paid(key, raw); continue; }
    if (holderOf(findActivity(state, raw.act)?.kind, raw) !== holder) continue;
    try { state = C.addEntry(state, raw); } catch { continue; }
    const e = state.entries.at(-1);
    e.override = flags.overrides?.[key] ?? null;
    e.dc = flags.dcs?.[key] ?? null;
    rolled(e, raw.roll);
  }
  for (const key of Object.keys(payments)) paid(key, null);
  return state;
}

/** A payment whose result this version still has to hand over. */
const pending = (p) => p?.state === "paid" && "got" in p && p.got === null;
/** What everyone may read of a check. */
const shown = (c) => c && (c.secret ? { secret: true } : { skill: c.skill, by: c.by, total: c.roll?.total ?? null, outcome: c.outcome });

export function createStore(io) {
  const party = () => io.party() ?? (() => { throw fail("noParty"); })();
  const entryIn = (state, id) => state.entries.find((e) => e.id === id) ?? (() => { throw fail("noEntry"); })();
  const actorOf = (state, e) => { const h = holderOf(findActivity(state, e.act)?.kind, e); return h === "party" ? party().id : h; };
  const say = (kind, data) => Promise.resolve().then(() => io.say(kind, data)).catch((err) => console.error("intermission: chat", err));
  /** Save a payment's record, and read it back: an update another module refuses fails with no error. */
  let mine = async () => true; // has this client still its turn? One work at a time, so one answer
  const still = async () => { if (!(await mine())) throw fail("interrupted"); };
  async function record(id, state, set = { [`payments.${id}.state`]: state }) {
    await still();
    await io.write(party().id, { set });
    if (party().flags.payments?.[id]?.state !== state) throw fail("notSaved");
  }
  const unpay = async (id) => { await still(); return io.write(party().id, { del: [`payments.${id}`] }); };

  // Payments, refunds and the clearing run one after the other: on this client, then over all of them (a GM may have two tabs).
  const own = createFeed(), turn = createTurns(io);
  let last = Promise.resolve();
  const moving = new Set();
  const inTurn = (id, work, may = () => io.user.isActiveGM) => {
    const done = last.then(async () => {
      if (!may()) throw fail("notActiveGM");
      if (id) moving.add(id);
      try {
        return await turn(party().id, (has) => { mine = has; if (!may()) throw fail("notActiveGM"); return work(); });
      } finally { moving.delete(id); own.emit(); }
    });
    last = done.catch(() => {});
    return done;
  };

  /** Move coins; false when it is certain that none moved. Any doubt throws « interrupted » and leaves the record as it is. */
  async function coins(uuid, cp, move) {
    if (!cp) return true;
    try {
      const before = io.purse(uuid)?.cp, ok = await move(uuid, cp, still);
      return ok !== false && io.purse(uuid)?.cp !== before;
    } catch (err) { console.error("intermission: coins", err); throw fail("interrupted"); }
  }
  const certain = (write) => write.catch((err) => { console.error("intermission: record", err); throw fail("interrupted"); });

  const confirm = (id) => inTurn(id, async () => {
    const state = assemble(io), e = entryIn(state, id), reserve = io.reserve();
    const { pay: due, state: next } = C.confirm(state, id, reserve?.cp ?? null);
    const gain = C.gainOf(next, entryIn(next, id));
    if (gain?.kind === "formula" && !(await io.exists(gain.uuid))) throw fail("formulaItem"); // before any coin: it could never be handed over
    const purse = due.from === "reserve" ? reserve?.uuid ?? null : state.characters.find((c) => c.id === due.from)?.uuid ?? null;
    await record(id, "paying", { [`payments.${id}`]: { state: "paying", cp: due.cp, from: due.from, purse, minutes: entryIn(next, id).paid.minutes, entry: planOf(state, e), by: io.user.name, at: io.now(), got: null } });
    if (!(await coins(purse, due.cp, io.take))) { await certain(unpay(id)); throw fail("notTaken"); }
    await certain(record(id, "paid"));
    if (!(await resolve(id))) await say("paid", { state, entry: planOf(state, e), cp: due.cp, from: due.from, minutes: entryIn(next, id).paid.minutes });
  });

  /** A paid activity whose result is known: hand over what it gave, once, and say it. False when there is nothing to do yet. */
  async function resolve(id, again = false) {
    const state = assemble(io), e = entryIn(state, id), p = party().flags.payments?.[id];
    if (!(again || pending(p)) || !C.decided(state, e)) return false;
    const gain = C.gainOf(state, e), mark = (got) => record(id, "paid", { [`payments.${id}.got`]: got });
    const kind = findActivity(state, e.act)?.kind, to = kind === "npc" ? e.for || null : e.who;
    let got = { state: "nothing" };
    // written first, with the dice that decided it: a stop halfway never gives it twice
    await record(id, "paid", { [`payments.${id}.got`]: gain ? { state: "giving" } : got, [`payments.${id}.entry.roll`]: planOf(state, e).roll });
    if (gain?.kind === "gold") {
      const purse = state.characters.find((c) => c.id === to)?.uuid ?? null;
      got = purse && (await coins(purse, gain.cp, io.give)) ? { state: "given", cp: gain.cp, purse } : { state: "failed" };
    } else if (gain) {
      let made = null;
      await still();
      try { made = await io.deliver(planOf(state, e), gain, to, still); } catch (err) { console.error("intermission: item", err); }
      got = made ? { state: "given", items: made.items } : { state: "failed" };
    }
    if (gain) await certain(mark(got));
    await say("result", { state, entry: planOf(state, e), check: shown(C.checkOf(state, e)), got, cp: e.paid.cp, from: e.paid.from, minutes: e.paid.minutes });
    return true;
  }

  const refund = (id) => inTurn(id, async () => {
    const state = assemble(io);
    C.refund(state, id); // refuses what is not paid, or already collected
    const { purse, cp } = party().flags.payments[id];
    if (cp && !io.purse(purse)) throw fail("noPerson");
    const { got } = entryIn(state, id), given = got?.state === "given";
    await record(id, "refunding", { [`payments.${id}.state`]: "refunding", ...(given && { [`payments.${id}.got`]: { ...got, state: "taking" } }) });
    if (given) { // what it gave comes back first
      let back = false;
      await still();
      try { back = got.cp ? await coins(got.purse, got.cp, io.take) : await io.takeBack(got); } catch (err) { console.error("intermission: item", err); throw fail("interrupted"); }
      if (!back) { await certain(record(id, "paid", { [`payments.${id}.got`]: got, [`payments.${id}.state`]: "paid" })); throw fail("notTakenBack"); }
      await certain(record(id, "refunding", { [`payments.${id}.got`]: { state: "failed" } }));
    }
    await giveBack(id, purse, cp);
  });
  async function giveBack(id, purse, cp) {
    if (!(await coins(purse, cp, io.give))) { await certain(record(id, "paid")); throw fail("notGiven"); }
    await certain(unpay(id));
  }

  /** An interrupted payment: the GM looked at the purse, or at the inventory, and says whether the coins or the item moved. */
  const settle = (id, moved) => inTurn(id, async () => {
    const p = party().flags.payments?.[id];
    if (p?.state === "paid" && p.got?.state === "giving") return void await record(id, "paid", { [`payments.${id}.got`]: moved ? { state: "given" } : null });
    if (p?.state === "refunding" && p.got?.state === "taking") { // stopped before any coin came back
      const at = (state, got) => record(id, state, { [`payments.${id}.got`]: got, [`payments.${id}.state`]: state });
      if (!moved) return void await at("paid", { ...p.got, state: "given" });
      await at("refunding", { state: "failed" });
      return giveBack(id, p.purse, p.cp);
    }
    if (!["paying", "refunding"].includes(p?.state)) throw fail("notInterrupted");
    if ((p.state === "paying") === !!moved) await record(id, "paid");
    else await unpay(id);
  });

  const newIntermission = () => inTurn(null, async () => {
    const state = assemble(io), { id, flags } = party();
    if (Object.values(flags.payments ?? {}).some((p) => p?.state !== "paid" || p.got?.state === "giving")) throw fail("interrupted");
    await io.say("summary", { ...state, entries: state.entries.map((e) => ({ ...e, roll: planOf(state, e).roll })) });
    // The round and the payments in one write, first: a paid entry never becomes payable again, even if we stop here.
    await io.write(id, { set: { "table.round": newId() }, del: ["entries", "overrides", "dcs", "payments"] });
    for (const c of io.characters()) if (Object.keys(c.flags?.entries ?? {}).length) await io.write(c.id, { del: ["entries"] });
  });

  /** The GM hands over what was not: the item could not be made, or the payment is of the first version. */
  const collect = (id) => inTurn(id, async () => {
    const state = assemble(io), e = entryIn(state, id);
    if (e.got?.state === "giving") throw fail("interrupted");
    if (e.got?.state === "given") throw fail("collected");
    if (e.status !== "confirmed") throw fail("notPaid");
    if (!C.gainOf(state, e)) throw fail("notMade");
    await resolve(id, true);
    if (entryIn(assemble(io), id).got?.state !== "given") throw fail("notAdded");
  });

  /** On the active GM's client: hand over what a roll made after the payment decides, whenever the table changes. Returns the function that stops it. */
  function watch() {
    const queued = new Set();
    const sweep = () => {
      const flags = io.user.isActiveGM && io.party()?.flags;
      if (!flags || !Object.values(flags.payments ?? {}).some(pending)) return;
      const state = assemble(io);
      for (const e of state.entries) if (!queued.has(e.id) && pending(flags.payments[e.id]) && C.decided(state, e)) {
        queued.add(e.id);
        inTurn(e.id, () => resolve(e.id)).then(() => queued.delete(e.id), (err) => console.error("intermission: result", err)); // not tried again by itself: « Collect » is there
      }
    };
    const stop = io.onChange(sweep);
    sweep();
    return stop;
  }

  const TABLE = ["setDays", "addCustom", "removeCustom", "setNpc", "removeNpc"];
  async function plan(action, args) {
    const state = assemble(io), id = action === "addEntry" ? args[0]?.id : args[0];
    if (action === "addEntry") {
      const holder = holderOf(findActivity(state, args[0]?.act)?.kind, args[0] ?? {});
      if (!goodId(id, holder)) throw fail("badId");
    }
    const next = C[action](state, ...args), gm = party(), p = gm.flags.payments?.[id];
    const decides = action === "setDc" || action === "clearRoll", again = {};
    if (decides && p && p.state !== "paid") throw fail("interrupted"); // the GM first says what moved
    if (decides && (p?.got === true || ["given", "giving"].includes(p?.got?.state))) throw fail("collected");
    if (decides && p?.got) again[`payments.${id}.got`] = null; // it gave nothing: decided again
    if (TABLE.includes(action)) {
      const { days, title, npcs, custom } = next;
      return io.write(gm.id, { set: { table: { schema: C.SCHEMA, round: state.round, title, days, npcs, custom } } });
    }
    if (action === "removeEntry") {
      await io.write(actorOf(state, entryIn(state, id)), { del: [`entries.${id}`] });
      const left = ["overrides", "dcs"].filter((k) => gm.flags[k]?.[id] !== undefined).map((k) => `${k}.${id}`);
      if (io.user.isGM && left.length) await io.write(gm.id, { del: left });
      return;
    }
    const e = entryIn(next, id);
    if (action === "overrideEntry" || action === "setDc") {
      const [path, value] = action === "setDc" ? [`dcs.${id}`, e.dc] : [`overrides.${id}`, e.override];
      return io.write(gm.id, value === null ? { set: again, del: [path] } : { set: { ...again, [path]: value } });
    }
    if (action === "clearRoll") { // the plan first: the payment's own dice gone, the old ones there would decide again
      await io.write(actorOf(next, e), { set: { [`entries.${id}`]: planOf(next, e) } });
      return p && io.write(gm.id, { set: { ...again, [`payments.${id}.entry.roll`]: null } });
    }
    await io.write(actorOf(next, e), { set: { [`entries.${id}`]: planOf(next, e) } }); // addEntry, recordRoll
    // nothing to pay, nothing to hand over: the one who rolled says the result
    const c = C.checkOf(next, e);
    if (action === "recordRoll" && e.status === "planned" && c.outcome && !c.secret && !C.forGM(next, e)) await say("result", { state: next, entry: planOf(next, e), check: shown(c), got: { state: "nothing" }, cp: 0, from: null, minutes: C.quote(next, e).minutes });
  }

  const OWN = { confirm, refund, settle, newIntermission, collect };
  const PLAN = ["addEntry", "recordRoll", "clearRoll", "removeEntry", "overrideEntry", "setDc", ...TABLE];
  return {
    state: () => assemble(io),
    reserveCp: () => io.reserve()?.cp ?? null,
    /** Why there is nothing to show, or null: « noParty ». */
    missing: () => (io.party() ? null : "noParty"),
    /** Is this client moving this entry's coins right now? (else « paying » means it was interrupted) */
    moving: (id) => moving.has(id),
    get user() { return io.user; },
    onChange(fn) { const stops = [io.onChange(fn), own.on(fn)]; return () => { for (const stop of stops) stop(); }; },
    watch,
    async roll(id) {
      if (io.cut()) throw fail("cut"); // before the dice: a result that cannot be kept would be a free second try
      const state = assemble(io), e = entryIn(state, id);
      return io.roll(planOf(state, e), C.checkOf(state, e));
    },
    async run(action, ...args) {
      if (!io.party()) throw fail("noParty");
      if (io.cut()) throw fail("cut"); // what this page shows may be old: a changed DC would hand an item over again
      if (!OWN[action] && !PLAN.includes(action)) throw fail("noAction");
      if (!C.allowed(assemble(io), io.user, action, ...args)) throw fail("notAllowed");
      if (OWN[action]) return OWN[action](...args);
      // another result decides again what a payment gives: in a turn, so that a page just out of sleep first hears from the server
      if (["setDc", "clearRoll"].includes(action) && io.user.isGM && party().flags.payments?.[args[0]]) return inTurn(null, () => plan(action, args), () => io.user.isGM);
      return plan(action, args);
    },
  };
}
