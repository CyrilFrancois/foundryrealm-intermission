// Where an intermission is kept, and how it is paid: the actors' flags to core.js's state, an action to its writes.
// Pure: every read, write and coin goes through `io`, which main.js gives from Foundry and the tests from memory.
//
// Each person writes only on an actor they own (Foundry's server refuses anything else):
//   a character's actor  entries.<id>   the plan: id, round, act, who, for, params, payer, note, roll
//   the party's actor    entries.<id>   an NPC's service nobody in particular asked for
//                        table          { schema, round, title, days, npcs, custom }
//                        overrides.<id>, dcs.<id>   the GM's price and days, the GM's DC
//                        payments.<id>  { state: paying | paid | refunding, cp, from, purse, minutes, entry, by, at, got (its scrolls were given) }
// An id starts with its holder's (« <actor id>-… » or « party-… »), so nobody can plan under another's id.
// « New intermission » starts a new round: a plan of another round counts for nothing, wherever its actor was.
//
// io: { user: { name, isGM, isActiveGM, characters: [id] }, party() → { id, flags } | null, characters() → [{ id, uuid, flags, … }],
//   reserve() → { uuid, cp } | null, purse(uuid) → { uuid, cp } | null, write(actorId, { set: { path: value }, del: [path] }),
//   take(uuid, cp) → false when the purse is short, give(uuid, cp), roll(entry, check) → { die, total, message } | null,
//   dice(message, entryId) → { die, total } | null, say(kind, data), deliver(entry) → false when nothing was added, now(), onChange(fn) }
import * as C from "./core.js";
import { findActivity } from "./core.js";
import { createFeed } from "./feed.js";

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
    const p = payments[key], e = { ...structuredClone(p.entry), id: key, override: null, dc: flags.dcs?.[key] ?? null, roll: null, got: !!p.got, status: STATUS[p.state], paid: { cp: p.cp, from: p.from, minutes: p.minutes } };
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

export function createStore(io) {
  const party = () => io.party() ?? (() => { throw fail("noParty"); })();
  const entryIn = (state, id) => state.entries.find((e) => e.id === id) ?? (() => { throw fail("noEntry"); })();
  const actorOf = (state, e) => { const h = holderOf(findActivity(state, e.act)?.kind, e); return h === "party" ? party().id : h; };
  const say = (kind, data) => Promise.resolve().then(() => io.say(kind, data)).catch((err) => console.error("intermission: chat", err));
  /** Save a payment's record, and read it back: an update another module refuses fails with no error. */
  async function record(id, state, set = { [`payments.${id}.state`]: state }) {
    await io.write(party().id, { set });
    if (party().flags.payments?.[id]?.state !== state) throw fail("notSaved");
  }
  const unpay = (id) => io.write(party().id, { del: [`payments.${id}`] });

  // Payments, refunds and the clearing run one after the other, whoever asked on this client.
  const own = createFeed();
  let last = Promise.resolve();
  const moving = new Set();
  const inTurn = (id, work) => {
    const mine = last.then(async () => {
      if (!io.user.isActiveGM) throw fail("notActiveGM");
      if (id) moving.add(id);
      try { return await work(); } finally { moving.delete(id); own.emit(); }
    });
    last = mine.catch(() => {});
    return mine;
  };

  /** Move coins; false when it is certain that none moved. Any doubt throws « interrupted » and leaves the record as it is. */
  async function coins(uuid, cp, move) {
    if (!cp) return true;
    try {
      const before = io.purse(uuid)?.cp, ok = await move(uuid, cp);
      return ok !== false && io.purse(uuid)?.cp !== before;
    } catch (err) { console.error("intermission: coins", err); throw fail("interrupted"); }
  }
  const certain = (write) => write.catch((err) => { console.error("intermission: record", err); throw fail("interrupted"); });

  const confirm = (id) => inTurn(id, async () => {
    const state = assemble(io), e = entryIn(state, id), reserve = io.reserve();
    const { pay: due, state: next } = C.confirm(state, id, reserve?.cp ?? null);
    const purse = due.from === "reserve" ? reserve?.uuid ?? null : state.characters.find((c) => c.id === due.from)?.uuid ?? null;
    await record(id, "paying", { [`payments.${id}`]: { state: "paying", cp: due.cp, from: due.from, purse, minutes: entryIn(next, id).paid.minutes, entry: planOf(state, e), by: io.user.name, at: io.now() } });
    if (!(await coins(purse, due.cp, io.take))) { await certain(unpay(id)); throw fail("notTaken"); }
    await certain(record(id, "paid"));
    await say("paid", { state, entry: planOf(state, e), cp: due.cp, from: due.from, minutes: entryIn(next, id).paid.minutes });
  });

  const refund = (id) => inTurn(id, async () => {
    const state = assemble(io);
    C.refund(state, id); // refuses what is not paid, or already collected
    const { purse, cp } = party().flags.payments[id];
    if (cp && !io.purse(purse)) throw fail("noPerson");
    await record(id, "refunding");
    if (!(await coins(purse, cp, io.give))) { await certain(record(id, "paid")); throw fail("notGiven"); }
    await certain(unpay(id));
  });

  /** An interrupted payment: the GM looked at the purse and says whether the coins moved. */
  const settle = (id, moved) => inTurn(id, async () => {
    const p = party().flags.payments?.[id];
    if (!["paying", "refunding"].includes(p?.state)) throw fail("notInterrupted");
    if ((p.state === "paying") === !!moved) await record(id, "paid");
    else await unpay(id);
  });

  const newIntermission = () => inTurn(null, async () => {
    const state = assemble(io), { id, flags } = party();
    if (Object.values(flags.payments ?? {}).some((p) => p?.state !== "paid")) throw fail("interrupted");
    await io.say("summary", { ...state, entries: state.entries.map((e) => ({ ...e, roll: planOf(state, e).roll })) });
    // The round and the payments in one write, first: a paid entry never becomes payable again, even if we stop here.
    await io.write(id, { set: { "table.round": newId() }, del: ["entries", "overrides", "dcs", "payments"] });
    for (const c of io.characters()) if (Object.keys(c.flags?.entries ?? {}).length) await io.write(c.id, { del: ["entries"] });
  });

  /** The scrolls of a paid batch whose check succeeded go in the inventory, once: noted on the payment, where only the GM writes. */
  const collect = (id) => inTurn(id, async () => {
    const state = assemble(io), e = entryIn(state, id);
    if (e.act !== "craft-scroll" || !e.params.spell) throw fail("noSpell");
    if (e.got) throw fail("collected");
    if (e.status !== "confirmed") throw fail("notPaid");
    if (!["success", "criticalSuccess"].includes(C.checkOf(state, e).outcome)) throw fail("notMade");
    const mark = (got) => record(id, "paid", { [`payments.${id}.got`]: got });
    await mark(true); // written first: a stop halfway never gives them twice
    let added = false;
    try { added = await io.deliver(e); } finally { if (!added) await mark(false); }
    if (!added) throw fail("notAdded");
    await say("scrolls", { state, entry: planOf(state, e), minutes: e.paid.minutes });
  });

  const TABLE = ["setDays", "addCustom", "removeCustom", "setNpc", "removeNpc"];
  async function plan(action, args) {
    const state = assemble(io), id = action === "addEntry" ? args[0]?.id : args[0];
    if (action === "addEntry") {
      const holder = holderOf(findActivity(state, args[0]?.act)?.kind, args[0] ?? {});
      if (!goodId(id, holder)) throw fail("badId");
    }
    const next = C[action](state, ...args), gm = party();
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
      return io.write(gm.id, value === null ? { del: [path] } : { set: { [path]: value } });
    }
    if (action === "clearRoll" && gm.flags.payments?.[id]) await io.write(gm.id, { set: { [`payments.${id}.entry.roll`]: null } });
    return io.write(actorOf(next, e), { set: { [`entries.${id}`]: planOf(next, e) } }); // addEntry, recordRoll, clearRoll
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
    async roll(id) {
      const state = assemble(io), e = entryIn(state, id);
      return io.roll(planOf(state, e), C.checkOf(state, e));
    },
    async run(action, ...args) {
      if (!io.party()) throw fail("noParty");
      if (!OWN[action] && !PLAN.includes(action)) throw fail("noAction");
      if (!C.allowed(assemble(io), io.user, action, ...args)) throw fail("notAllowed");
      return OWN[action] ? OWN[action](...args) : plan(action, args);
    },
  };
}
