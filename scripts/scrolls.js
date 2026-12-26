// « Craft scrolls » on the pf2e character sheet: rank, spell and count become an activity of the intermission. The price,
// days and DC are rules.js's; the payment is store.js's; here are only the choice of the spell and the scroll itself.
import { addEntry, overview } from "./core.js";
import { SCROLL_GP } from "./rules.js";
import { entryId } from "./store.js";
import { formatCp, GP } from "./money.js";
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
    const index = await game.packs.get(SPELL_PACK)?.getIndex({ fields: ["system.level.value", "system.traits.value", "system.traits.rarity", "system.ritual"] });
    return [...(index ?? [])].filter((e) => e.type === "spell" && !e.system?.ritual && !["cantrip", "focus"].some((x) => e.system?.traits?.value?.includes(x)))
      .map((e) => ({ name: e.name, rank: e.system.level.value, rarity: e.system.traits?.rarity, uuid: e.uuid ?? `Compendium.${SPELL_PACK}.Item.${e._id}` })).sort((a, b) => a.name.localeCompare(b.name));
  })().catch((err) => { spells = null; throw err; }));
}
const seen = (s) => ({ name: s.name, rank: s.baseRank, rarity: s.rarity, uuid: s.sourceId ?? s.uuid });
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

/** Put a batch in its crafter's inventory; false when nothing was added. The spell is read and checked again here. */
export async function deliver(entry) {
  const { spell: uuid, rank, qty } = entry.params, actor = game.actors.get(entry.who), spell = await findSpell(actor, uuid);
  if (!scrollable(spell)) throw fail("badSpell");
  if (spell.baseRank > rank) throw fail("spellRank");
  const template = (await scrollTemplates()).get(rank);
  if (!actor || !template) return false;
  const src = scrollSource(template, spell, rank, qty), count = () => actor.itemTypes.consumable.filter((i) => i.name === src.name).reduce((n, i) => n + i.quantity, 0), before = count();
  try { await actor.inventory.add(src, { stack: true }); } catch (err) { console.error(`${ID} | scrolls`, err); }
  return count() >= before + qty; // what the sheet holds, not what add() says: it can throw after creating them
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
  const known = new Map(), own = ownSpells(actor), option = (s) => { known.set(s.uuid, s); return `<option value="${esc(s.uuid)}">${esc(`${s.name} (${s.rank})`)}</option>`; };
  const formulas = new Set(((await actor.crafting?.getFormulas?.().catch(() => [])) ?? []).map((f) => f.uuid));
  const most = store.user.isGM ? 10 : Math.min(10, Math.max(1, Math.ceil((actor.level ?? 1) / 2)));
  const ranks = Array.from({ length: most }, (_, i) => i + 1);
  const content = `<div class="frinter-body frinter-form">
    <label>${esc(t("Scroll.Rank"))}<select name="rank">${ranks.map((r) => `<option value="${r}">${esc(t("Scroll.RankOption", { rank: r, level: 2 * r - 1, price: formatCp(SCROLL_GP[r] * GP, lang) }))}</option>`).join("")}</select></label>
    <label>${esc(t("Scroll.Search"))}<input type="search" name="filter" placeholder="${esc(t("Scroll.SearchHint"))}"></label>
    <label>${esc(t("Scroll.Spell"))}<select name="spell"><option value="">${esc(t("Scroll.NoSpell"))}</option>${own.length ? `<optgroup label="${esc(t("Scroll.OwnSpells"))}">${own.map(option).join("")}</optgroup>` : ""}<optgroup label="${esc(t("Scroll.Compendium"))}" data-pack><option value="" disabled>${esc(t("Scroll.Loading"))}</option></optgroup></select></label>
    <p class="frinter-drop" data-drop>${esc(t("Scroll.DropHint"))}</p>
    <label>${esc(t("Scroll.Quantity"))}<input type="number" name="qty" value="4" min="1" max="99" step="1"></label>
    <label>${esc(t("Payer"))}<select name="payer"><option value="reserve">${esc(t("PayReserve"))}</option><option value="character">${esc(t("PayCharacter"))}</option></select></label>
    <label class="frinter-check"><input type="checkbox" name="castings"> <span data-castings></span></label>
    <p class="frinter-preview" data-cost aria-live="polite"></p><p class="frinter-error" data-why role="alert"></p></div>`;
  const read = (form, uuids) => {
    const f = form.elements, rank = Number(f.rank.value);
    return scrollRequest(actor.id, { rank, qty: Number(f.qty.value), spell: known.get(f.spell.value), castings: f.castings.checked, payer: f.payer.value, formula: formulas.has(uuids?.get(rank)?.uuid) });
  };
  const items = await scrollTemplates();
  const refresh = (form) => {
    const f = form.elements, rank = Number(f.rank.value), typed = f.filter.value.trim().toLowerCase();
    for (const o of f.spell.options) if (o.value) { o.disabled = known.get(o.value)?.rank > rank; o.hidden = !!typed && !o.textContent.toLowerCase().includes(typed); }
    if (f.spell.selectedOptions[0]?.disabled) f.spell.value = "";
    const ask = read(form, items);
    form.querySelector("[data-castings]").textContent = t("Scroll.Castings", { quantity: ask.params.qty, spell: ask.params.item || "…", rank });
    const why = form.querySelector("[data-why]"), cost = form.querySelector("[data-cost]");
    try {
      const row = overview(addEntry(store.state(), { ...ask, id: "preview" }), store.reserveCp()).rows.at(-1);
      cost.textContent = t("Scroll.Cost", { price: formatCp(row.costCp, lang), time: timeText(row.minutes, t, lang) });
      why.textContent = row.why.filter((w) => w.code !== "needsCastings").map((w) => t(`Why.${w.code}`, { cp: formatCp(w.cp ?? 0, lang), time: timeText(w.minutes ?? 0, t, lang) })).join(" ");
    } catch (err) { cost.textContent = ""; why.textContent = t(`Why.${err.code ?? "unknown"}`); }
  };
  const ask = await foundry.applications.api.DialogV2.wait({
    window: { title: t("Scroll.Title", { actor: actor.name }), icon: "fa-solid fa-scroll" }, position: { width: 460 }, content, rejectClose: false,
    render: (_event, app) => {
      const form = app.element.querySelector("form") ?? app.element, group = form.querySelector("[data-pack]");
      form.addEventListener("input", () => refresh(form));
      const drop = form.querySelector("[data-drop]");
      drop.addEventListener("dragover", (e) => e.preventDefault());
      drop.addEventListener("drop", async (e) => {
        e.preventDefault();
        let doc = null;
        try { doc = await fromUuid(JSON.parse(e.dataTransfer.getData("text/plain")).uuid); } catch { /* not a document */ }
        if (!scrollable(doc)) return ui.notifications.warn(t("Why.badSpell"));
        const s = seen(doc);
        if (!known.has(s.uuid)) form.elements.spell.insertAdjacentHTML("beforeend", option(s));
        form.elements.spell.value = s.uuid;
        drop.textContent = t("Scroll.Dropped", { name: s.name });
        refresh(form);
      });
      compendiumSpells().then((list) => { group.innerHTML = list.filter((s) => !known.has(s.uuid)).map(option).join(""); refresh(form); })
        .catch((err) => { group.label = t("Scroll.LoadFailed"); group.replaceChildren(); console.warn(`${ID} | compendium`, err); });
      refresh(form);
    },
    buttons: [{ action: "plan", label: t("Scroll.Plan"), icon: "fa-solid fa-scroll", default: true, callback: (_e, button) => read(button.form, items) }, { action: "cancel", label: t("Cancel") }],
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
