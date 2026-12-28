// What an activity gives, as real pf2e items: the item dropped on its form, a scroll, a potion of the compendium, or, for a
// name typed by hand, a plain piece of equipment of that name, level and price. A formula goes to the character's formula book.
import { deliverScroll } from "./scrolls.js";
import { iconOf } from "./icons.js";

const PACK = "pf2e.equipment-srd";
const fail = (code) => Object.assign(new Error(code), { code });
const coins = (cp) => ({ gp: Math.floor(cp / 100), sp: Math.floor((cp % 100) / 10), cp: cp % 10 });
const physical = (doc) => !!doc?.isOfType?.("physical");

async function potion(size) {
  const pack = game.packs.get(PACK), index = await pack?.getIndex({ fields: ["system.slug"] });
  const found = [...(index ?? [])].find((e) => e.system?.slug === `healing-potion-${size}`), doc = found && await pack.getDocument(found._id);
  if (!doc) throw fail("notAdded");
  return doc.toObject();
}
async function source(entry, gain) {
  if (gain.kind === "potion") return potion(gain.potion);
  const doc = gain.uuid ? await fromUuid(gain.uuid).catch(() => null) : null;
  if (physical(doc) && doc.name === gain.name) return doc.toObject();
  return { type: "equipment", name: gain.name || game.i18n.localize(`FRINTER.Act.${entry.act}`), img: iconOf(entry.act), system: { level: { value: gain.level ?? 0 }, price: { value: coins(gain.priceCp ?? 0) } } };
}

/** Is there still a pf2e item of this uuid? */
export const exists = async (uuid) => physical(await fromUuid(uuid).catch(() => null));
/** The formula book as saved on the actor: [{ uuid }]. */
const bookOf = (actor) => actor.toObject().system.crafting?.formulas ?? [];
const saveBook = (actor, list) => actor.update({ "system.crafting.formulas": list });
/** Write the item in the formula book. Already there, it is not written twice. */
async function learn(actor, gain, still) {
  const doc = await fromUuid(gain.uuid).catch(() => null), known = () => bookOf(actor).some((f) => f.uuid === gain.uuid);
  if (!physical(doc)) throw fail("notAdded"); // by its uuid only: two clients may show its name in two languages
  await still();
  if (!known()) try { await saveBook(actor, [...bookOf(actor), { uuid: gain.uuid }]); } catch (err) { console.error("foundryrealm-intermission | formula", err); }
  return known() ? { items: [{ uuid: gain.uuid, name: game.i18n.format("FRINTER.FormulaOf", { name: doc.name }), qty: 1, book: actor.uuid }] } : null;
}

/** Put what an entry gives in an inventory (a character's, or the party's when `to` is null): { items: [{ uuid, name, qty }] }, or null
 * when nothing was added. `still()` is awaited right before adding and throws when another client went on. */
export async function deliver(entry, gain, to, still) {
  const actor = to === null ? game.actors.party : game.actors.get(to);
  if (!actor) return null;
  if (gain.kind === "formula") return learn(actor, gain, still);
  const src = { ...(gain.kind === "scroll" ? await deliverScroll(actor, gain) : await source(entry, gain)), _id: null };
  src.system = { ...src.system, quantity: gain.qty };
  // by the name written on the item: pf2e shows another one for a runed weapon (« +1 Striking Longsword ») or an unidentified item
  const held = () => new Map([...actor.items].filter((i) => i._source.name === src.name && i.quantity > 0).map((i) => [i.uuid, i.quantity])), before = held();
  await still(); // the compendium may have been slow
  try { await actor.inventory.add(src, { stack: true }); } catch (err) { console.error("foundryrealm-intermission | item", err); }
  // what the sheet holds, not what add() says: it can throw after creating them
  const items = [...held()].map(([uuid, n]) => ({ uuid, name: fromUuidSync(uuid)?.name ?? src.name, qty: n - (before.get(uuid) ?? 0) })).filter((i) => i.qty > 0);
  return items.length ? { items } : null;
}

/** Take back what was given; false, and nothing taken, when it is no longer all there. */
export async function takeBack({ items = [] }) {
  if (items[0]?.book) {
    const actor = fromUuidSync(items[0].book), list = actor ? bookOf(actor) : [], left = list.filter((f) => f.uuid !== items[0].uuid);
    if (left.length === list.length) return false;
    await saveBook(actor, left);
    return !bookOf(actor).some((f) => f.uuid === items[0].uuid);
  }
  const found = items.map(({ uuid, qty }) => ({ item: fromUuidSync(uuid), qty }));
  if (!found.length || found.some(({ item, qty }) => !item || item.quantity < qty)) return false;
  for (const { item, qty } of found) await (item.quantity === qty ? item.delete() : item.update({ "system.quantity": item.quantity - qty }));
  return true;
}

/** The item dropped on a form, as the form's fields; null when it is not an item. Ammunition is priced by the lot: « per » is its size. */
export async function readItem(text) {
  let doc = null;
  try { doc = await fromUuid(JSON.parse(text).uuid); } catch { /* not a document */ }
  if (!physical(doc)) return null;
  const traits = doc.system.traits?.value ?? [];
  return { uuid: doc.uuid, name: doc.name, priceCp: doc.system.price?.value?.copperValue ?? 0, per: doc.system.price?.per || 1, itemLevel: doc.level ?? 0, consumable: !!doc.isOfType("consumable"),
    magical: traits.some((x) => ["magical", "arcane", "divine", "occult", "primal"].includes(x)), alchemical: traits.includes("alchemical"), uncommon: !["common", undefined].includes(doc.rarity) };
}
