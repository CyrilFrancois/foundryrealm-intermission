// « Craft scrolls » on the pf2e character sheet: rank, spell and count become an activity of the intermission. The price,
// days and DC are rules.js's; the payment is store.js's; here are only the choice of the spell and the scroll itself.
import { addEntry, overview } from "./core.js";
import { SCROLL_GP } from "./rules.js";
import { entryId } from "./store.js";
import { formatCp, GP } from "./money.js";
import { mountSpells } from "./spells.js";
import { esc, timeText } from "./text.js";

const ID = "foundryrealm-intermission";
const SPELL_PACK = "pf2e.spells-srd";
const fail = (code) => Object.assign(new Error(code), { code });

/** Can this spell go in a scroll? Not a cantrip, a focus spell or a ritual. */
export const scrollable = (spell) => !!spell?.isOfType?.("spell") && !spell.isCantrip && !spell.isFocusSpell && !spell.isRitual;

// Loaded once: the promise is cached, so a click during the load waits for it instead of starting a second one.
let templates = null, spells = null;
/** pf2e's ten « Scroll of Nth-rank Spell » items, by rank, in one query per pack. */
export function scrollTemplates() {
  return (templates ??= (async () => {
    const list = Object.entries(CONFIG.PF2E.spellcastingItems.scroll.compendiumUuids).map(([rank, uuid]) => ({ rank: Number(rank), uuid, ...foundry.utils.parseUuid(uuid) }));
    const docs = new Map();
    for (const pack of new Set(list.map((e) => e.collection))) for (const d of await pack.getDocuments({ _id__in: list.filter((e) => e.collection === pack).map((e) => e.id) })) docs.set(d.uuid, d);
    return new Map(list.map((e) => [e.rank, docs.get(e.uuid)]));
  })().catch((err) => { templates = null; throw err; }));
}
/** The compendium's scrollable spells: name, rank, rarity, uuid. */
export function compendiumSpells() {
  return (spells ??= (async () => {
    const index = await game.packs.get(SPELL_PACK)?.getIndex({ fields: ["system.level.value", "system.traits.value", "system.traits.rarity", "system.traits.traditions", "system.ritual", "img"] });
    return [...(index ?? [])].filter((e) => e.type === "spell" && !e.system?.ritual && !["cantrip", "focus"].some((x) => e.system?.traits?.value?.includes(x)))
      .map((e) => ({ name: e.name, rank: e.system.level.value, rarity: e.system.traits?.rarity, traditions: e.system.traits?.traditions ?? [], img: e.img, uuid: e.uuid ?? `Compendium.${SPELL_PACK}.Item.${e._id}` })).sort((a, b) => a.name.localeCompare(b.name));
  })().catch((err) => { spells = null; throw err; }));
}
const seen = (s) => ({ name: s.name, rank: s.baseRank, rarity: s.rarity, traditions: s.system?.traits?.traditions ?? [], img: s.img, own: s.parent?.documentName === "Actor", uuid: s.sourceId ?? s.uuid });
/** The spells of the sheet that can go in a scroll, one per source, lowest rank first. */
export const ownSpells = (actor) => [...new Map(actor.itemTypes.spell.filter(scrollable).map((s) => [s.sourceId ?? s.name, seen(s)])).values()].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));

/** The item pf2e itself builds from a spell (createConsumableFromSpell, pf2e 8.7.2, which it does not export). */
export function scrollSource(template, spell, rank, quantity) {
  const src = { ...template.toObject(), _id: null }, traditions = Object.keys(CONFIG.PF2E.magicTraditions);
  let traits = [...new Set([...src.system.traits.value, ...spell.system.traits.value])];
  if (traits.some((x) => traditions.includes(x))) traits = traits.filter((x) => x !== "magical");
  src.system.traits.value = traits.sort();
  src.system.traits.rarity = spell.rarity;
  src.system.quantity = quantity;
  src.name = game.i18n.format(CONFIG.PF2E.spellcastingItems.scroll.nameTemplate, { name: spell.name, level: rank });
  const link = spell.parent ? spell.sourceId : spell.uuid;
  src.system.description.value = `<p>${link ? `@UUID[${link}]{${esc(spell.name)}}` : spell.description}</p><hr />${src.system.description.value}`;
  src.system.spell = foundry.utils.mergeObject(spell._source, { _id: foundry.utils.randomID(), system: { location: { value: null, heightenedLevel: rank } } }, { inplace: false });
  return src;
}

/** The spell of a batch: its origin, or, when that is gone, the one still on the crafter's sheet. */
export async function findSpell(actor, uuid) {
  const spell = await fromUuid(uuid).catch(() => null);
  return spell ?? actor?.itemTypes.spell.find((s) => s.sourceId === uuid || s.uuid === uuid) ?? null;
}

/** A batch as pf2e's own scroll item: its spell, read and checked again here; without a spell, the blank scroll of that rank. */
export async function deliverScroll(actor, { spell: uuid, rank, qty }) {
  const template = (await scrollTemplates()).get(rank);
  if (!template) throw fail("notAdded");
  if (!uuid) return template.toObject();
  const spell = await findSpell(actor, uuid);
  if (!scrollable(spell)) throw fail("badSpell");
  if (spell.baseRank > rank) throw fail("spellRank");
  return scrollSource(template, spell, rank, qty);
}

/** The activity the dialog's choices make, for core.js's addEntry. */
export const scrollRequest = (who, { rank, qty, spell, castings, formula, payer }) => ({ act: "craft-scroll", who, payer,
  params: { item: spell?.name ?? "", spell: spell?.uuid ?? "", base: spell?.rank ?? 1, rarity: spell?.rarity ?? "common", rank, qty, castings, formula } });

const openFor = new Set(); // one dialog per character
export async function scrollDialog(actor, { store, t, lang }) {
  if (openFor.has(actor.id)) return;
  openFor.add(actor.id);
  try { await dialog(actor, store, t, lang); } finally { openFor.delete(actor.id); }
}

async function dialog(actor, store, t, lang) {
  const own = ownSpells(actor), field = (label, name, html) => `<div class="form-group"><label>${esc(label)}</label><div class="form-fields">${html}</div></div>`;
  const formulas = new Set(((await actor.crafting?.getFormulas?.().catch(() => [])) ?? []).map((f) => f.uuid));
  const most = store.user.isGM ? 10 : Math.min(10, Math.max(1, Math.ceil((actor.level ?? 1) / 2)));
  const ranks = Array.from({ length: most }, (_, i) => i + 1), items = await scrollTemplates();
  const content = document.createElement("div"); // a bare <div>: Foundry copies its markup as it is; listeners come at render
  content.innerHTML = `<div class="frinter-scroll">
    ${field(t("Scroll.Rank"), "rank", `<select name="rank">${ranks.map((r) => `<option value="${r}">${esc(t("Scroll.RankOption", { rank: r, level: 2 * r - 1, price: formatCp(SCROLL_GP[r] * GP, lang) }))}</option>`).join("")}</select>`)}
    <div data-spells></div><p class="frinter-drop" data-drop></p>
    ${field(t("Scroll.Quantity"), "qty", `<input type="number" name="qty" value="4" min="1" max="99" step="1">`)}
    ${field(t("Payer"), "payer", `<select name="payer"><option value="reserve">${esc(t("PayReserve"))}</option><option value="character">${esc(t("PayCharacter"))}</option></select>`)}
    <label class="frinter-castings"><input type="checkbox" name="castings"> <span data-castings></span></label>
    <p class="frinter-preview" data-cost aria-live="polite"></p><p class="frinter-error" data-why role="alert"></p></div>`;
  let form = null, picker = null;
  const at = (name) => form.querySelector(`[name="${name}"]`);
  const read = () => {
    const rank = Number(at("rank").value);
    return scrollRequest(actor.id, { rank, qty: Number(at("qty").value), spell: picker.chosen(), castings: at("castings").checked, payer: at("payer").value, formula: formulas.has(items.get(rank)?.uuid) });
  };
  const refresh = () => {
    const rank = Number(at("rank").value);
    picker.set((picker.chosen()?.rank ?? 0) > rank ? { rank, chosen: null } : { rank });
    const ask = read(), why = form.querySelector("[data-why]"), cost = form.querySelector("[data-cost]");
    form.querySelector("[data-drop]").textContent = ask.params.spell ? t("Scroll.Chosen", { spell: ask.params.item, rank }) : t("Scroll.NoSpell");
    form.querySelector("[data-castings]").textContent = t("Scroll.Castings", { quantity: ask.params.qty, spell: ask.params.item || "…", rank });
    try {
      const row = overview(addEntry(store.state(), { ...ask, id: "preview" }), store.reserveCp()).rows.at(-1);
      cost.textContent = t("Scroll.Cost", { price: formatCp(row.costCp, lang), time: timeText(row.minutes, t, lang) });
      why.textContent = row.why.filter((w) => w.code !== "needsCastings").map((w) => t(`Why.${w.code}`, { cp: formatCp(w.cp ?? 0, lang), time: timeText(w.minutes ?? 0, t, lang) })).join(" ");
    } catch (err) { cost.textContent = ""; why.textContent = t(`Why.${err.code ?? "unknown"}`); }
  };
  const wire = (root) => {
    form = root;
    picker = mountSpells(form.querySelector("[data-spells]"), { spells: own, rank: 1, max: most, loading: true, price: (rank) => formatCp(SCROLL_GP[rank] * GP, lang),
      words: { rank: (rank) => t("Scroll.RankShort", { rank }), tradition: (x) => game.i18n.localize(CONFIG.PF2E.magicTraditions[x] ?? x), own: t("Scroll.OwnSpells"), tooHigh: t("Scroll.TooHigh"), none: t("Scroll.None"), search: t("Scroll.SearchHint"), list: t("Scroll.Spell"), loading: t("Scroll.Loading"), count: (n) => t("Scroll.Count", { n }) },
      // a spell above the scroll's rank raises the rank to its own
      onPick: (s) => { if (Number(at("rank").value) < s.rank) at("rank").value = String(s.rank); queueMicrotask(refresh); } });
    for (const n of ["rank", "qty", "payer", "castings"]) at(n).addEventListener("input", refresh);
    form.addEventListener("dragover", (e) => e.preventDefault());
    form.addEventListener("drop", async (e) => {
      e.preventDefault();
      let doc = null;
      try { doc = await fromUuid(JSON.parse(e.dataTransfer.getData("text/plain")).uuid); } catch { /* not a document */ }
      if (!scrollable(doc)) return ui.notifications.warn(t("Why.badSpell"));
      if (doc.baseRank > most) return ui.notifications.warn(t("Scroll.TooHigh"));
      picker.add(seen(doc));
    });
    const mine = new Set(own.map((s) => s.uuid));
    compendiumSpells().then((list) => { picker.set({ loading: false, spells: [...own, ...list.filter((s) => !mine.has(s.uuid))] }); refresh(); })
      .catch((err) => { picker.set({ loading: false }); ui.notifications.warn(t("Scroll.LoadFailed")); console.warn(`${ID} | compendium`, err); });
    refresh();
  };
  const ask = await foundry.applications.api.DialogV2.wait({
    window: { title: t("Scroll.Title", { actor: actor.name }), icon: "fa-solid fa-scroll" }, position: { width: 660 }, content, rejectClose: false,
    render: (_event, app) => wire(app.element.querySelector(".frinter-scroll")),
    buttons: [{ action: "plan", label: t("Scroll.Plan"), icon: "fa-solid fa-campground", default: true, callback: read }, { action: "cancel", label: t("Cancel"), icon: "fa-solid fa-xmark" }],
  });
  if (!ask?.act) return;
  try {
    if (!ask.params.spell) throw fail("noSpell");
    if (!ask.params.castings) throw fail("needsCastings");
    await store.run("addEntry", { ...ask, id: entryId(store.state(), ask) });
    ui.notifications.info(t("Scroll.Planned"));
  } catch (err) {
    if (!err.code) console.error(ID, err);
    ui.notifications.warn(t(`Why.${err.code ?? "unknown"}`));
  }
}

/** The button at the top of the sheet's Crafting tab. When the scroll module is active its own button is there and offers
 * « Add to the intermission », so this one stays away. Only for a character of the party: the others have no intermission. */
export function addScrollButton(app, html, { store, t, lang }) {
  if (game.modules.get("foundryrealm-scrolls")?.active) return;
  const actor = app.actor;
  if (!actor?.isOfType?.("character") || !actor.isOwner || !store.state().characters.some((c) => c.id === actor.id)) return;
  const root = html instanceof HTMLElement ? html : html?.[0] ?? app.element?.[0] ?? app.element, tab = root?.querySelector?.('.tab[data-tab="crafting"]');
  if (!tab || tab.querySelector(".frinter-scrolls")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "frinter-scrolls";
  button.innerHTML = `<i class="fa-solid fa-scroll"></i> ${esc(t("Scroll.Button"))}`;
  button.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); scrollDialog(actor, { store, t, lang }); });
  tab.prepend(button);
}
