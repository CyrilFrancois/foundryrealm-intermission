// The Foundry side: reads actors, writes flags, moves coins, rolls skills, opens the window. No rule is here.
// Written against Foundry 14.371 and pf2e 8.7.2's code.
import { createStore } from "./store.js";
import { createApi } from "./api.js";
import { createFeed } from "./feed.js";
import { mount } from "./screen.js";
import { chatHtml } from "./chat.js";
import { esc } from "./text.js";
import { addScrollButton, compendiumSpells, deliver, scrollTemplates } from "./scrolls.js";

const ID = "foundryrealm-intermission";
const t = (key, data = {}) => (game.i18n.has(`FRINTER.${key}`) ? game.i18n.format(`FRINTER.${key}`, data) : key);
const lang = () => (game.i18n.lang === "fr" ? "fr" : "en");
const feed = createFeed();
let store = null, app = null;

const flagsOf = (actor) => foundry.utils.deepClone(actor.flags[ID] ?? {});
const members = () => (game.actors.party?.members ?? []).filter((a) => a.isOfType("character"));
const purseOf = (actor) => (actor?.inventory?.coins ? { uuid: actor.uuid, cp: actor.inventory.coins.copperValue } : null);
const chosenReserve = () => { const uuid = game.settings.get(ID, "reserve").trim(); return uuid ? fromUuidSync(uuid) : game.actors.party; };
const coins = (cp) => ({ gp: Math.floor(cp / 100), sp: Math.floor((cp % 100) / 10), cp: cp % 10 });
/** Who says it: the character, an NPC by name (without an actor Foundry would take the token the GM has selected), or the screen. */
function speakerOf({ entry, state }) {
  const actor = entry && game.actors.get(entry.who);
  return actor ? ChatMessage.getSpeaker({ actor }) : { alias: state?.npcs.find((n) => n.id === entry?.who)?.name ?? t("Title") };
}
const tag = (entryId) => `${ID}:${entryId}`;

export const io = {
  get user() { return { id: game.user.id, name: game.user.name, isGM: game.user.isGM, isActiveGM: game.user.isActiveGM, characters: members().filter((a) => a.isOwner).map((a) => a.id) }; },
  party: () => (game.actors.party ? { id: game.actors.party.id, flags: flagsOf(game.actors.party) } : null),
  characters: () => members().map((a) => {
    const skills = Object.values(a.skills ?? {});
    return { id: a.id, uuid: a.uuid, name: a.name, level: a.level, skills: Object.fromEntries(skills.map((s) => [s.slug, s.rank ?? 0])), skillNames: Object.fromEntries(skills.map((s) => [s.slug, s.label])),
      feats: a.itemTypes.feat.map((f) => f.slug), coinsCp: a.inventory.coins.copperValue, flags: flagsOf(a) };
  }),
  reserve: () => purseOf(chosenReserve()),
  purse: (uuid) => purseOf(uuid && fromUuidSync(uuid)),
  // each value replaces the old one whole (v14 operators), so no write merges into what was there
  write: (id, { set = {}, del = [] }) => game.actors.get(id).update(Object.fromEntries([
    ...Object.entries(set).map(([path, v]) => [`flags.${ID}.${path}`, v && typeof v === "object" ? _replace(v) : v]), ...del.map((path) => [`flags.${ID}.${path}`, _del])])),
  take: (uuid, cp) => fromUuidSync(uuid).inventory.removeCoins(coins(cp)),
  give: (uuid, cp) => fromUuidSync(uuid).inventory.addCoins(coins(cp)),
  /** The character's own pf2e skill. The DC is never passed (pf2e would store it in the message); a secret roll goes blind to the GM. */
  async roll(entry, check) {
    let message = null;
    const roll = await game.actors.get(check.by).skills[check.skill]?.roll({ extraRollOptions: [tag(entry.id)], ...(check.secret ? { messageMode: "blind", skipDialog: true } : {}), callback: (_roll, _outcome, m) => { message = m?.id ?? null; } });
    if (!roll) return null;
    return check.secret ? { die: null, total: null, message } : { die: roll.naturalResult, total: roll.total, message };
  },
  /** A secret roll's dice, read by the GM from its message, when that message is this entry's. */
  dice(id, entryId) {
    const m = game.user.isGM && id ? game.messages.get(id) : null, roll = m?.rolls?.[0];
    return roll && [...(m.flags.pf2e?.context?.options ?? [])].includes(tag(entryId)) ? { die: roll.naturalResult ?? roll.dice[0]?.total, total: roll.total } : null;
  },
  say: (kind, data) => ChatMessage.create({ content: chatHtml(kind, data, t, lang()), speaker: speakerOf(data) }),
  deliver,
  now: () => Date.now(),
  onChange: feed.on,
};

function windowClass() {
  return class IntermissionWindow extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = { id: ID, window: { title: "FRINTER.Title", icon: "fa-solid fa-campground", resizable: true }, position: { width: 820, height: 720 } };
    async _renderHTML() { return document.createElement("div"); }
    _replaceHTML(root, content) {
      this.screen?.destroy();
      content.replaceChildren(root);
      this.screen = mount(root, store, { t, lang: lang() });
    }
    _onClose(options) { super._onClose(options); this.screen?.destroy(); this.screen = null; }
  };
}
async function open(target = {}) {
  app ??= new (windowClass())();
  if (app.rendered) app.bringToFront(); else await app.render({ force: true });
  app.screen.openAt(target);
}

/** Does this actor's change show on the screen? */
const ours = (actor) => !!actor && (actor === game.actors.party || members().includes(actor) || actor.uuid === chosenReserve()?.uuid);

Hooks.once("init", () => {
  game.settings.register(ID, "reserve", { name: "FRINTER.Setting.ReserveName", hint: "FRINTER.Setting.ReserveHint", scope: "world", config: true, type: String, default: "", onChange: feed.emit });
});
Hooks.once("ready", () => {
  store = createStore(io);
  const api = createApi(store, { t, lang: lang(), open });
  game.modules.get(ID).api = api;
  Hooks.on("updateActor", (actor) => { if (ours(actor)) feed.emit(); });
  for (const hook of ["createItem", "updateItem", "deleteItem"]) Hooks.on(hook, (item) => { if (ours(item.actor)) feed.emit(); });
  for (const hook of ["userConnected", "deleteChatMessage"]) Hooks.on(hook, () => feed.emit());
  Hooks.callAll(`${ID}.ready`, api);
  scrollTemplates().then(compendiumSpells).catch((err) => console.warn(`${ID} | preload`, err));
  ui.actors?.render(); // its button needs the store
});
Hooks.on("renderCharacterSheetPF2e", (sheet, html) => { if (store) addScrollButton(sheet, html, { store, t, lang: lang() }); });
Hooks.on("renderActorDirectory", (_app, html) => {
  const root = html instanceof HTMLElement ? html : html?.[0], header = root?.querySelector(".directory-header");
  if (!store || !header || header.querySelector(".frinter-open")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "frinter-open";
  button.innerHTML = `<i class="fa-solid fa-campground"></i> ${esc(t("Title"))}`;
  button.addEventListener("click", () => open());
  header.append(button);
});
