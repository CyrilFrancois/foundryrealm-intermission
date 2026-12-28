// The intermission screen: state in, HTML out, and the clicks back to a store. No Foundry here: the module's window and
// the local page mount the same screen with their own store.
//
// store: { state(), reserveCp(), user: { isGM, isActiveGM, characters: [id] }, run(action, ...args) → Promise,
//          onChange(fn) → stop, roll(entryId), missing(), moving(entryId) }: what store.js's createStore returns.
import { overview, activities, offers, quote, addEntry, allowed, rollRefusal, DAY } from "./core.js";
import { cleanParams } from "./rules.js";
import { formatCp, parsePrice } from "./money.js";
import { rollEntry, seenCheck } from "./api.js";
import { entryId } from "./store.js";
import { DAYS_ICON, GOLD_ICON, iconOf, PERSON_ICON } from "./icons.js";
import { activityName, entryText, gotText, skillName, timeText, esc } from "./text.js";

export function translator(dict) {
  return (key, data = {}) => {
    const text = key.split(".").reduce((o, k) => o?.[k], dict.FRINTER);
    return typeof text === "string" ? text.replace(/\{(\w+)\}/g, (_, k) => data[k] ?? "") : key;
  };
}

const price = (cp, t, lang) => (cp ? formatCp(cp, lang) : t("Free0"));
const priceOf = (r, t, lang) => (!r.costCp && r.why.some((w) => w.code === "noPrice") ? "?" : price(r.costCp, t, lang));
const dayNumber = (minutes, lang) => (Math.round((minutes / DAY) * 10) / 10).toLocaleString(lang);
/** « 2/7 days »: an activity's days out of the days available; work shorter than a day keeps its hours. */
const outOf = (minutes, state, t, lang) => (minutes > 0 && minutes < DAY ? timeText(minutes, t, lang) : t("OutOf", { n: dayNumber(minutes, lang), total: Number(state.days) || 0 }));

function whyText(w, t, lang) {
  return t(`Why.${w.code}`, { cp: formatCp(w.cp ?? 0, lang), time: timeText(w.minutes ?? 0, t, lang) });
}
const FA = { roll: "dice-d20", clearRoll: "rotate-left", confirm: "coins", refund: "rotate-left", collect: "box-open", edit: "pen-to-square", removeEntry: "trash", settleYes: "check", settleNo: "xmark", custom: "plus", new: "campground", npc: "user-plus", removeNpc: "trash", add: "plus" };
const fa = (name) => `<i class="fa-solid fa-${name}" inert></i> `;
const button = (action, id, label, extra = "") => `<button type="button" data-action="${action}" data-id="${esc(id)}" ${extra}>${FA[action] ? fa(FA[action]) : ""}${esc(label)}</button>`;
const icon = (src, cls = "frinter-icon") => `<img class="${cls}" src="${esc(src)}" alt="">`;
const goldText = (text) => `${icon(GOLD_ICON, "frinter-unit")} ${esc(text)}`;

/** The check of an activity: a small button that rolls it, the DC beside it for the GM, then the result. */
function checkHtml(r, ctx) {
  const { t, store, view } = ctx, c = r.check, e = r.entry;
  if (!c) return "";
  const { isGM } = store.user, seen = seenCheck(c, store.user), skill = skillName(c.skill, t, view.characters.find((p) => p.id === c.by));
  const dc = isGM ? `<label class="frinter-dc">${esc(t("Dc"))} <input type="number" min="1" max="99" step="1" value="${c.dc ?? ""}" data-change="setDc" data-id="${esc(e.id)}" aria-label="${esc(`${t("Dc")}: ${activityName(r.def, t)} ${entryText(e, t)}`)}"></label>` : "";
  const result = !seen.rolled ? "" : `<span class="frinter-result is-${esc(seen.outcome ?? "secret")}">${esc(seen.outcome ? t(`Outcome.${seen.outcome}`) : t("Outcome.secret"))}${seen.total === null ? "" : ` (${seen.total})`}</span>${isGM ? button("clearRoll", e.id, t("RollAgain")) : ""}`;
  const label = t("Roll", { skill: skill || "?" }), why = seen.rolled ? null : rollRefusal(ctx.state, e.id);
  const roll = seen.rolled || !allowed(ctx.state, store.user, "recordRoll", e.id) ? "" : button("roll", e.id, label, why ? `disabled title="${esc(t(`Why.${why}`))}"` : "");
  return `<span class="frinter-check-row">${roll || (seen.rolled ? "" : `<span>${esc(label)}</span>`)}${dc}${result}</span>`;
}

/** What is behind an activity's name: its description or rule, what blocks it, its price, and the edits. */
function detailHtml(r, ctx) {
  const { t, lang, store, view } = ctx, e = r.entry;
  const asker = e.for && view.characters.find((c) => c.id === e.for)?.name;
  const { deal, priceCp, per, qty } = e.params, asks = deal === "sell" && priceCp && `${t("ToSell")}: ${formatCp(Math.ceil((priceCp * qty) / per), lang)}`; // the GM settles it
  const facts = [r.def?.gm && r.def.description, asks, asker && `${t("For")} ${asker}`, r.costCp && `${price(r.costCp, t, lang)}, ${t("Payer")} ${e.payer === "reserve" ? t("PayReserve") : asker ?? t("PayCharacter")}`,
    r.gainCp && t(r.check?.outcome ? "GainNow" : "Gain", { cp: formatCp(r.gainCp, lang) }), e.note].filter(Boolean).map(esc);
  if (r.def?.rule) facts.push(`<a href="${esc(r.def.rule.url)}" target="_blank" rel="noopener">${esc(r.def.rule.book)}</a>`);
  const paid = e.status !== "planned";
  return `<div class="frinter-detail"><p>${facts.join(" · ")}</p><div class="frinter-actions">${store.user.isGM && !paid ? button("edit", e.id, t("Edit")) : ""}${!paid && allowed(ctx.state, store.user, "removeEntry", e.id) ? button("removeEntry", e.id, t("Remove")) : ""}</div></div>`;
}

/** What comes after the roll, on the line itself: it waits for the GM, or what it gave and what was paid. */
function resultHtml(r, ctx) {
  const e = r.entry, { t, lang, store } = ctx, { isGM } = store.user;
  if (r.waits) {
    const gold = r.gain?.kind === "gold", cp = gold ? `+ ${formatCp(r.gain.cp, lang)}` : priceOf(r, t, lang), why = r.why.map((w) => whyText(w, t, lang)).join(" ");
    return `<p class="frinter-wants">${isGM ? "" : `<span>${fa("hourglass-half")}${esc(t(gold ? "WantsGold" : "Wants"))}</span>`}<span class="frinter-price">${goldText(cp)}</span>${isGM ? button("confirm", e.id, t(gold ? "GiveGold" : "Confirm"), why ? "disabled" : notPayer(ctx)) : ""}</p>${why ? `<p class="frinter-why">${esc(why)}</p>` : ""}`;
  }
  if (["paying", "refunding"].includes(e.status) || e.got?.state === "giving") return goingHtml(e, ctx);
  if (e.status !== "confirmed") return "";
  const got = gotText(e.got, lang), lost = /ailure$/.test(r.check?.outcome ?? "");
  const gave = got ? `<span class="frinter-gave">${e.got.cp ? icon(GOLD_ICON, "frinter-unit") : fa("box-open")}${esc(`${t("Received")}: ${got}`)}</span>` : e.got?.state === "given" ? `<span class="frinter-gave">${esc(t("Collected"))}</span>` : e.got?.state === "nothing" && lost ? `<span>${esc(t("GaveNothing"))}</span>` : "";
  const again = r.gain && (!e.got || e.got.state === "failed") ? `${e.got ? `<span class="frinter-why">${esc(t("GaveFailed"))}</span>` : ""}${isGM ? button("collect", e.id, t(e.got ? "TryAgain" : "Collect"), notPayer(ctx)) : ""}` : "";
  const paid = e.paid?.cp ? `<span class="frinter-paid">${goldText(`${t("PaidFor")}: ${formatCp(e.paid.cp, lang)}`)}</span>` : "";
  return gave || again || paid ? `<p class="frinter-outcome">${gave}${again}${paid}</p>` : "";
}

/** One line of the list: the activity, « 2/7 days », and its check when it has one. */
function rowHtml(r, ctx) {
  const { t, lang, state } = ctx, e = r.entry, key = `entry:${e.id}`, open = ctx.open.has(key), what = entryText(e, t);
  const rules = e.status !== "planned" ? [] : r.why.filter((w) => !["tooDear", "tooLong", "noPrice"].includes(w.code) || r.waits);
  return `<li class="frinter-row" data-entry="${esc(e.id)}"><button type="button" class="frinter-name" data-action="toggle" data-id="${esc(key)}" aria-expanded="${open}">${icon(iconOf(e.act))}<span><strong>${esc(activityName(r.def, t))}</strong>${what ? ` ${esc(what)}` : ""}</span></button>
  <span class="frinter-days">${icon(DAYS_ICON, "frinter-unit")}${esc(outOf(r.minutes, state, t, lang))}</span>${checkHtml(r, ctx)}${resultHtml(r, ctx)}
  ${rules.length ? `<p class="frinter-why">${rules.map((w) => esc(whyText(w, t, lang))).join(" ")}</p>` : ""}${open ? detailHtml(r, ctx) : ""}</li>`;
}

/** Only one GM pays (Foundry's active GM): the others see the button and why it is off. */
const notPayer = ({ store, t }) => (store.user.isActiveGM ? "" : `disabled title="${esc(t("Why.notActiveGM"))}"`);
/** Coins on their way, or a payment that stopped halfway: the GM looks at the purse and says which. */
function goingHtml(e, { t, store }) {
  if (store.moving(e.id) || !store.user.isActiveGM) return `<span class="frinter-wait">${esc(t("Moving"))}</span>`;
  const back = e.status === "refunding" ? (e.got?.state === "taking" ? "Take" : "Back") : e.status === "confirmed" ? "Give" : "";
  return `<div class="frinter-why frinter-stopped"><p>${esc(t(`Stopped${back}`))}</p><div class="frinter-actions">${button("settleYes", e.id, t(`Moved${back}`))}${button("settleNo", e.id, t(`NotMoved${back}`))}</div></div>`;
}

/** A priced entry, in the gold part: what, how much, and the GM's confirmation. */
function payHtml(r, ctx) {
  const { t, lang, store, view } = ctx, e = r.entry, paid = e.status === "confirmed", going = ["paying", "refunding"].includes(e.status), why = paid || going ? [] : r.why;
  const who = [...view.characters, ...view.npcs].find((p) => p.id === e.who)?.name ?? "";
  const from = e.payer === "reserve" ? "" : view.characters.find((c) => c.id === (e.for ?? e.who))?.name ?? "";
  return `<li class="frinter-pay" data-pay="${esc(e.id)}">${icon(iconOf(e.act))}<span><strong>${esc(activityName(r.def, t))}</strong> ${esc(entryText(e, t))} <small>${esc([who, from && `${t("Payer")} ${from}`].filter(Boolean).join(" · "))}</small></span>
  <span class="frinter-price${r.tooDear || r.why.some((w) => w.code === "noReserve") ? " is-short" : ""}">${goldText(r.gain?.kind === "gold" ? `+ ${formatCp(r.gain.cp, lang)}` : priceOf(r, t, lang))}</span>
  ${why.length ? `<p class="frinter-why" id="why-${esc(e.id)}">${why.map((w) => esc(whyText(w, t, lang))).join(" ")}</p>` : ""}
  ${going ? goingHtml(e, ctx) : `${paid ? `<span class="frinter-done">${esc(t("Done"))}</span>` : ""}${store.user.isGM ? (paid ? button("refund", e.id, t("Undo"), notPayer(ctx)) : button("confirm", e.id, t(r.gain?.kind === "gold" ? "GiveGold" : "Confirm"), why.length ? `disabled aria-describedby="why-${esc(e.id)}"` : notPayer(ctx))) : ""}`}</li>`;
}

function personHtml(p, kind, ctx) {
  const { t, lang, store, state } = ctx, b = p.budget, over = b.left < 0;
  const canAdd = kind === "npc" ? activities(state).some((a) => offers(p, a)) : allowed(state, store.user, "addEntry", { who: p.id, act: "rest" });
  return `<section class="frinter-person" data-person="${esc(p.id)}"><header>${icon(p.img || PERSON_ICON, "frinter-face")}<h3>${esc(p.name)}${p.building ? ` <small>${esc(p.building)}</small>` : ""}</h3>
  <span class="frinter-budget${over ? " is-short" : ""}">${esc(over ? t("Over", { over: dayNumber(-b.left, lang) }) : t("Free", { left: dayNumber(b.left, lang) }))}</span></header>
  ${p.rows.length ? `<ul>${p.rows.map((r) => rowHtml(r, ctx)).join("")}</ul>` : `<p class="frinter-empty">${esc(t("Nothing"))}</p>`}
  <div class="frinter-gm frinter-add">${canAdd ? `<button type="button" data-action="add" data-kind="${kind}" data-id="${esc(p.id)}">${fa(kind === "npc" ? "bell-concierge" : "plus")}${esc(kind === "npc" ? t("Ask") : t("Add"))}</button>` : ""}${kind === "npc" && store.user.isGM ? button("npc", p.id, t("EditNpc")) + button("removeNpc", p.id, t("RemoveNpc")) : ""}</div>
</section>`;
}

/** The whole screen as HTML: the simple list first, gold and services behind it. `open` holds what is unfolded. */
export function renderScreen(store, t, lang = "en", open = new Set()) {
  const none = store.missing();
  if (none) return `<div class="frinter"><h2>${esc(t("Title"))}</h2><p class="frinter-message" role="status">${esc(t(`Why.${none}`))}</p></div>`;
  const state = store.state(), view = overview(state, store.reserveCp()), r = view.reserve, { isGM } = store.user, dayCount = Number(state.days) || 0;
  const ctx = { t, lang, store, state, view, open };
  const days = isGM ? `<input type="number" min="0" max="3650" step="1" value="${dayCount}" data-change="setDays" aria-label="${esc(t("Days"))}">` : `<strong>${dayCount}</strong>`;
  const fact = (label, cp, short) => `<div><dt>${esc(label)}</dt><dd${short ? ' class="is-short"' : ""}>${icon(GOLD_ICON, "frinter-unit")}${cp === null ? "?" : esc(formatCp(cp, lang))}</dd></div>`;
  const gold = open.has("gold"), found = r.nowCp !== null, priced = view.rows.filter((x) => x.forGM || x.entry.status !== "planned" || x.why.some((w) => w.code === "noPrice"));
  return `<div class="frinter">
  <header class="frinter-top"><h2>${esc(state.title || t("Title"))}</h2><label>${esc(t("Days"))} ${days}</label></header>
  <p class="frinter-message" role="status" aria-live="polite"></p>
  ${view.characters.map((p) => personHtml(p, "character", ctx)).join("")}
  ${isGM ? `<div class="frinter-gm">${button("custom", "", t("NewActivity"))}${button("new", "", t("NewIntermission"))}${state.custom.map((c) => `<span class="frinter-chip">${icon(iconOf(c.id), "frinter-unit")}${esc(c.name)} (${esc(price(c.costCp, t, lang))}, ${esc(timeText(c.days * DAY, t, lang))}) <button type="button" data-action="removeCustom" data-id="${esc(c.id)}" aria-label="${esc(t("Remove"))} ${esc(c.name)}">×</button></span>`).join("")}</div>` : ""}
  <section class="frinter-gold"><button type="button" class="frinter-fold" data-action="toggle" data-id="gold" aria-expanded="${gold}">${icon(GOLD_ICON)}<strong>${esc(t("Gold"))}</strong> <span${r.short || !found ? ' class="is-short"' : ""}>${esc(found ? t("GoldLine", { reserve: formatCp(r.nowCp, lang), asked: formatCp(r.askedCp, lang) }) : t("Why.noReserve"))}</span></button>
  ${gold ? `<dl>${fact(t("Reserve"), r.nowCp)}${fact(t("Requested"), r.askedCp, r.short)}${fact(t("After"), r.afterCp, r.short)}</dl>${priced.length ? `<ul>${priced.map((x) => payHtml(x, ctx)).join("")}</ul>` : ""}
  <h2>${esc(t("Services"))}</h2>${isGM ? `<div class="frinter-gm">${button("npc", "", t("AddNpc"))}</div>` : ""}${view.npcs.map((p) => personHtml(p, "npc", ctx)).join("")}` : ""}</section>
</div>`;
}

/* ------------------------------------------------ Forms ------------------------------------------------ */

/** Foundry's own form line: a label, its field. */
const group = (label, key, field) => `<div class="form-group"><label for="frinter-${esc(key)}">${esc(label)}</label><div class="form-fields">${field.replace(/<(input|select|textarea)/, `<$1 id="frinter-${esc(key)}"`)}</div></div>`;
const footer = (t, submit, sign = "check") => `<p class="frinter-error" role="alert"></p><footer class="form-footer"><button type="submit">${fa(sign)}${esc(t(submit))}</button><button type="button" data-action="dismiss">${fa("xmark")}${esc(t("Cancel"))}</button></footer></form>`;
const DROP = (t) => `<p class="frinter-drop" data-drop>${fa("hand-holding")}<span>${esc(t("ToDrop"))}</span></p><input type="hidden" name="uuid" value=""><input type="hidden" name="per" value="1">`;

function fieldHtml(x, value, who, t) {
  const label = t(`Field.${x.key}`), name = `name="${x.key}"`;
  if (x.type === "bool") return group(label, x.key, `<input type="checkbox" ${name}${value ? " checked" : ""}>`);
  const options = (list) => list.map(([v, l]) => `<option value="${esc(v)}"${v === value ? " selected" : ""}>${esc(l)}</option>`).join("");
  if (x.type === "choice") return group(label, x.key, `<select ${name}>${options(x.choices.map((c) => [c, t(`Choice.${c}`)]))}</select>`);
  if (x.type === "skill") return group(label, x.key, `<select ${name}>${options((x.only ?? Object.keys(who?.skills ?? {}).filter((s) => who.skills[s] > 0)).map((s) => [s, skillName(s, t, who)]))}</select>`);
  if (x.type === "int") return group(label, x.key, `<input type="number" ${name} min="${x.min}" max="${x.max}" step="1" value="${value}">`);
  return group(label, x.key, `<input type="text" ${name} value="${esc(value)}"${x.type === "price" ? ` placeholder="${esc(t("PriceHint"))}"` : ""}>`);
}

/** The « add an activity » form for one person; `act` is the chosen activity. */
export function addForm(store, kind, id, act, t) {
  const state = store.state();
  const who = (kind === "npc" ? state.npcs : state.characters).find((p) => p.id === id);
  const list = activities(state).filter((a) => (kind === "npc" ? offers(who, a) : a.kind === "character"));
  const def = list.find((a) => a.id === act) ?? list[0];
  const params = cleanParams(def, {});
  const askers = state.characters.filter((c) => store.user.isGM || store.user.characters?.includes(c.id));
  const source = def.gm ? `${esc(t("GmMade"))}${def.description ? `: ${esc(def.description)}` : ""}` : `${esc(t("Rule"))}: <a href="${esc(def.rule.url)}" target="_blank" rel="noopener">${esc(def.rule.book)}</a>${def.place ? `, ${esc(t(`Need.${def.place}`))}` : ""}`;
  return `<form class="frinter-form" data-form="add" data-kind="${kind}" data-id="${esc(id)}"><h3>${esc(who.name)}</h3>
  <div class="frinter-what">${icon(iconOf(def.id))}<div>${group(t("Activity"), "act", `<select name="act" data-change="pickAct">${list.map((a) => `<option value="${esc(a.id)}"${a === def ? " selected" : ""}>${esc(activityName(a, t))}</option>`).join("")}</select>`)}
  <p class="hint">${source}</p></div></div>
  ${def.fields.some((x) => x.key === "uuid") ? DROP(t) : ""}
  ${def.fields.filter((x) => !x.hidden).map((x) => fieldHtml(x, x.type === "price" ? "" : params[x.key], who, t)).join("")}
  ${def.id === "shopping" ? `<p class="hint">${esc(t("SaleHint"))}</p>` : ""}
  ${kind === "npc" ? group(t("For"), "for", `<select name="for">${askers.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}</select>`) : ""}
  ${def.id === "earn-income" ? "" : group(t("Payer"), "payer", `<select name="payer"><option value="reserve">${esc(t("PayReserve"))}</option><option value="character">${esc(t("PayCharacter"))}</option></select>`)}
  <p class="frinter-preview" aria-live="polite"></p>${footer(t, "Add", "plus")}`;
}

const SKILLS = ["acrobatics", "arcana", "athletics", "crafting", "deception", "diplomacy", "intimidation", "medicine", "nature", "occultism", "performance", "religion", "society", "stealth", "survival", "thievery"];
export function customForm(store, t) {
  return `<form class="frinter-form" data-form="custom"><h3>${esc(t("NewActivity"))}</h3>
  ${group(t("Name"), "name", `<input type="text" name="name" maxlength="80" required>`)}${group(t("Description"), "description", `<textarea name="description" maxlength="400" rows="2"></textarea>`)}
  ${group(t("Price"), "cost", `<input type="text" name="cost" value="0" placeholder="${esc(t("PriceHint"))}">`)}${group(t("DayCost"), "days", `<input type="number" name="days" min="0" max="3650" step="1" value="1">`)}
  ${group(t("Npc"), "npc", `<select name="npc"><option value="">${esc(t("ByCharacter"))}</option>${store.state().npcs.map((n) => `<option value="${esc(n.id)}">${esc(n.name)}</option>`).join("")}</select>`)}
  ${group(t("CheckSkill"), "skill", `<select name="skill"><option value="">${esc(t("NoCheck"))}</option>${SKILLS.map((k) => `<option value="${k}">${esc(skillName(k, t))}</option>`).join("")}</select>`)}${group(t("Dc"), "dc", `<input type="number" name="dc" min="1" max="99" step="1" value="15">`)}
  ${footer(t, "Create", "plus")}`;
}

export function editForm(store, id, t, lang) {
  const state = store.state(), e = state.entries.find((x) => x.id === id), q = quote(state, e), o = e.override ?? {};
  return `<form class="frinter-form" data-form="edit" data-id="${esc(id)}"><h3>${esc(t("Edit"))}</h3>
  ${group(t("Price"), "cost", `<input type="text" name="cost" value="${o.costCp == null ? "" : esc(formatCp(o.costCp, lang))}" placeholder="${esc(formatCp(q.costCp, lang))}">`)}${group(t("DayCost"), "days", `<input type="number" name="days" min="0" max="3650" step="1" value="${o.days ?? ""}" placeholder="${esc(timeText(q.minutes, t, lang))}">`)}
  ${group(t("RulePrice"), "rule", `<input type="checkbox" name="rule">`)}
  ${footer(t, "Save")}`;
}

/** The edit form's values to an override: an empty box keeps the rule's figure; null = the rule's price and days. */
export function readEdit(v) {
  if (v.rule) return null;
  const costCp = String(v.cost ?? "").trim() ? parsePrice(v.cost) : null, days = v.days === "" ? null : Number(v.days);
  if (costCp === null && String(v.cost ?? "").trim()) throw Object.assign(new Error("badPrice"), { code: "badPrice" });
  return costCp === null && days === null ? null : { costCp, days };
}

/** Form values to an addEntry request. A price that cannot be read throws « badPrice » instead of counting as zero. */
export function readAdd(store, kind, id, raw) {
  const def = activities(store.state()).find((a) => a.id === raw.act), params = { ...raw };
  for (const x of def.fields) if (x.type === "price") {
    const typed = String(raw[x.key] ?? "").trim(), cp = typed ? parsePrice(typed) : 0;
    if (cp === null) throw Object.assign(new Error("badPrice"), { code: "badPrice" });
    params[x.key] = cp;
  }
  return { act: raw.act, who: id, for: kind === "npc" ? raw.for || null : null, payer: raw.payer, params };
}

/** The GM's form for an NPC: a name, a building, and what they offer. */
export function npcForm(store, id, t) {
  const n = store.state().npcs.find((x) => x.id === id), offered = activities({ custom: [] }).filter((a) => a.kind === "npc");
  return `<form class="frinter-form" data-form="npc" data-id="${esc(n?.id ?? "")}"><h3>${esc(t(n ? "EditNpc" : "AddNpc"))}</h3>
  ${group(t("Name"), "name", `<input type="text" name="name" maxlength="80" required value="${esc(n?.name)}">`)}${group(t("Building"), "building", `<input type="text" name="building" maxlength="80" value="${esc(n?.building)}">`)}
  <fieldset><legend>${esc(t("Offers"))}</legend>${offered.map((a) => `<label class="frinter-offer"><input type="checkbox" name="offer:${esc(a.id)}"${n?.services.includes(a.id) ? " checked" : ""}> ${icon(iconOf(a.id))} ${esc(activityName(a, t))}</label>`).join("")}</fieldset>
  ${footer(t, "Save")}`;
}
export const readNpc = (id, v) => ({ id: id || `npc-${newId()}`, name: v.name, building: v.building, services: Object.keys(v).filter((k) => k.startsWith("offer:")).map((k) => k.slice(6)) });

export function newForm(t) {
  return `<form class="frinter-form" data-form="new"><h3>${esc(t("NewIntermission"))}</h3><p>${esc(t("NewHint"))}</p>
  ${footer(t, "NewStart", "campground")}`;
}

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

/** Where the forms show: here a <dialog> in the page; in Foundry main.js gives a window of its own, so an item can be dragged to it. */
const inPage = (root) => {
  const el = root.querySelector("dialog");
  return { el, show() { if (!el.open) el.showModal(); }, close() { el.close(); }, destroy() {} };
};

/**
 * Put the screen in `root` and keep it in step with the store. Returns { render, openAt, destroy }.
 * `host`: { el, show(title), close(), destroy() }, where the forms go. `readItem(text)` → the item dropped on a form, { uuid, name, priceCp, itemLevel, … } or null.
 */
export function mount(root, store, { t, lang = "en", host = null, readItem = null }) {
  const doc = root.ownerDocument;
  root.innerHTML = `<div class="frinter-body"></div><dialog class="frinter-dialog"></dialog>`;
  const body = root.querySelector(".frinter-body"), place = host ?? inPage(root), dialog = place.el;
  let busy = false;
  const open = new Set();
  const render = (keepTyped = false) => {
    const at = doc.activeElement?.closest?.("[data-action], [data-change]"), was = at && body.contains(at) ? { ...at.dataset } : null;
    const typed = keepTyped === true && was?.change && at.value !== at.defaultValue ? at.value : null;
    body.innerHTML = renderScreen(store, t, lang, open);
    // the keyboard stays where it was: same action, same line
    const now = was && [...body.querySelectorAll("[data-action], [data-change]")].find((x) => x.dataset.action === was.action && x.dataset.change === was.change && x.dataset.id === was.id && x.dataset.kind === was.kind);
    if (now && typed !== null) now.value = typed;
    now?.focus();
  };
  const say = (text) => { body.querySelector(".frinter-message").textContent = text; };
  const explain = (err) => {
    if (!err?.code) { console.error("intermission", err); return t("Why.unknown"); }
    return err.data?.why ? err.data.why.map((w) => whyText(w, t, lang)).join(" ") : t(`Why.${err.code}`);
  };
  const show = (html, focus = "select, input:not([type=hidden]), button") => {
    dialog.innerHTML = html;
    if (!readItem) dialog.querySelector("[data-drop]")?.remove();
    preview();
    place.show(dialog.querySelector("h3")?.textContent ?? "");
    dialog.querySelector(focus)?.focus();
  };
  async function onDrop(ev) {
    const zone = ev.target.closest?.("[data-drop]");
    if (!zone) return;
    ev.preventDefault(); ev.stopPropagation();
    const form = zone.closest("form"), item = await readItem?.(ev.dataTransfer.getData("text/plain"));
    if (!item) { form.querySelector(".frinter-error").textContent = t("Why.notAnItem"); return; }
    for (const [key, v] of Object.entries({ ...item, item: item.name, priceCp: item.priceCp ? formatCp(item.priceCp, lang) : "" })) {
      const x = form.elements.namedItem(key); // « elements.item » is a method, not the field
      if (x?.type === "checkbox") x.checked = !!v; else if (x && key !== "name") x.value = v;
    }
    zone.querySelector("span").textContent = t(item.per > 1 ? "DroppedLot" : "Dropped", { name: item.name, per: item.per });
    preview();
  }
  /** A name typed over a dropped item is another item. */
  function onInput(ev) {
    const x = ev.target, uuid = x.name === "item" && x.form?.elements.namedItem("uuid");
    if (uuid?.value) { uuid.value = ""; x.form.elements.namedItem("per").value = 1; const said = x.form.querySelector("[data-drop] span"); if (said) said.textContent = t("ToDrop"); }
    preview();
  }
  const values = (form) => Object.fromEntries(new (doc.defaultView.FormData)(form));

  function preview() {
    const form = dialog.querySelector('[data-form="add"]');
    if (!form) return;
    const out = form.querySelector(".frinter-preview"), error = form.querySelector(".frinter-error");
    error.textContent = "";
    try {
      const probe = addEntry(store.state(), { id: "\u0000preview", ...readAdd(store, form.dataset.kind, form.dataset.id, values(form)) });
      const row = overview(probe, store.reserveCp()).rows.at(-1);
      out.innerHTML = `${icon(GOLD_ICON, "frinter-unit")}<span class="${row.tooDear ? "is-short" : ""}">${esc(priceOf(row, t, lang))}</span> ${icon(DAYS_ICON, "frinter-unit")}<span class="${row.tooLong ? "is-short" : ""}">${esc(timeText(row.minutes, t, lang))}</span>${row.why.length ? `<br><small>${row.why.map((w) => esc(whyText(w, t, lang))).join(" ")}</small>` : ""}`;
    } catch (err) { out.textContent = ""; error.textContent = explain(err); }
  }

  /** One action at a time: a double click never pays twice. */
  const run = (action, ...args) => perform(() => store.run(action, ...args));
  async function perform(work) {
    if (busy) return false;
    busy = true;
    // a wait is said: the server answers in a moment, or the line shows what is going on
    const wait = setTimeout(() => { const m = body.querySelector(".frinter-message"); if (m) { m.textContent = t("Working"); m.classList.add("frinter-wait"); } }, 250);
    try { await work(); render(); return true; } catch (err) { const text = explain(err); render(); say(text); return text; } finally { clearTimeout(wait); busy = false; }
  }
  async function onClick(ev) {
    const b = ev.target.closest("[data-action]");
    if (!b || b.disabled) return;
    const { action, id, kind } = b.dataset;
    if (action === "dismiss") place.close();
    else if (action === "add") show(addForm(store, kind, id, null, t));
    else if (action === "custom") show(customForm(store, t));
    else if (action === "npc") show(npcForm(store, id, t));
    else if (action === "new") show(newForm(t));
    else if (action === "settleYes" || action === "settleNo") await run("settle", id, action === "settleYes");
    else if (action === "edit") show(editForm(store, id, t, lang));
    else if (action === "toggle") { if (!open.delete(id)) open.add(id); render(); }
    else if (action === "roll") await perform(() => rollEntry(store, id));
    else await run(action, id);
  }
  async function onChange(ev) {
    const x = ev.target;
    if (x.dataset.change === "setDays") await run("setDays", x.value === "" ? null : Number(x.value));
    else if (x.dataset.change === "setDc") await run("setDc", x.dataset.id, x.value === "" ? null : Number(x.value));
    else if (x.dataset.change === "pickAct") { const f = x.form; show(addForm(store, f.dataset.kind, f.dataset.id, x.value, t), "[name=act]"); }
  }
  async function onSubmit(ev) {
    ev.preventDefault();
    const form = ev.target, v = values(form);
    let result;
    try {
      if (form.dataset.form === "add") { const asked = readAdd(store, form.dataset.kind, form.dataset.id, v); result = await run("addEntry", { ...asked, id: entryId(store.state(), asked) }); }
      else if (form.dataset.form === "custom") result = await run("addCustom", { id: `gm-${newId()}`, name: v.name, description: v.description, costCp: v.cost.trim() ? parsePrice(v.cost) : 0, days: v.days === "" ? null : Number(v.days), npc: v.npc || null, check: v.skill ? { skill: v.skill, dc: Number(v.dc) } : null });
      else if (form.dataset.form === "npc") result = await run("setNpc", readNpc(form.dataset.id, v));
      else if (form.dataset.form === "new") result = await run("newIntermission");
      else result = await run("overrideEntry", form.dataset.id, readEdit(v));
    } catch (err) { result = explain(err); }
    if (result === true) place.close();
    else if (result) form.querySelector(".frinter-error").textContent = result;
  }
  const on = [["click", onClick], ["change", onChange], ["input", onInput], ["submit", onSubmit], ["drop", onDrop], ["dragover", (ev) => { if (ev.target.closest?.("[data-drop]")) ev.preventDefault(); }]];
  const heard = host ? [root, dialog] : [root]; // a form in its own window is outside the screen
  for (const el of heard) for (const [name, fn] of on) el.addEventListener(name, fn);
  render();
  const stop = store.onChange(() => { if (!busy) render(true); }); // a change made elsewhere: the API, another player
  /** Show a character's list, an NPC's form (for one activity), or the NPCs of a building. */
  function openAt({ character, npc, act, building } = {}) {
    const state = store.state(), here = building ? state.npcs.filter((n) => n.buildingId === building) : [];
    const who = npc ?? (here.length === 1 ? here[0].id : null), found = who && state.npcs.find((n) => n.id === who);
    if (npc && !found) throw Object.assign(new Error("noPerson"), { code: "noPerson" });
    if (who || here.length) open.add("gold");
    render();
    const target = character ?? who ?? here[0]?.id;
    if (target) [...body.querySelectorAll("[data-person]")].find((x) => x.dataset.person === target)?.scrollIntoView?.({ block: "start" });
    if (found && activities(state).some((a) => offers(found, a))) show(addForm(store, "npc", who, act ?? null, t));
  }
  return { render, openAt, destroy() { stop(); for (const el of heard) for (const [name, fn] of on) el.removeEventListener(name, fn); place.destroy(); root.innerHTML = ""; } };
}
