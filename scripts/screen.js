// The intermission screen: state in, HTML out, and the clicks back to a store. No Foundry here: the module's window and
// the local page mount the same screen with their own store.
//
// store: { state(), reserveCp(), user: { isGM, characters: [id] }, run(action, ...args) → Promise,
//          onChange(fn) → stop (api.js's createFeed: fn runs after every change, whoever made it),
//          roll(entryId) → Promise<{ die, total } | null> (null: the roll was closed) }
//   `run` takes the names of core.js's state functions and must refuse what core.js's `allowed` refuses.
import { overview, activities, offers, quote, addEntry, allowed, rollRefusal, DAY } from "./core.js";
import { cleanParams } from "./rules.js";
import { formatCp, parsePrice } from "./money.js";
import { rollEntry, seenCheck } from "./api.js";
import { activityName, entryText, skillName } from "./text.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function translator(dict) {
  return (key, data = {}) => {
    const text = key.split(".").reduce((o, k) => o?.[k], dict.FRINTER);
    return typeof text === "string" ? text.replace(/\{(\w+)\}/g, (_, k) => data[k] ?? "") : key;
  };
}

export function timeText(minutes, t, lang) {
  if (!minutes) return t("Time.None");
  if (minutes >= DAY) {
    const n = Math.round((minutes / DAY) * 10) / 10;
    return n === 1 ? t("Time.Day") : t("Time.Days", { n: n.toLocaleString(lang) });
  }
  return minutes >= 60 ? t("Time.Hours", { n: Math.round(minutes / 6) / 10 }) : t("Time.Minutes", { n: minutes });
}

const price = (cp, t, lang) => (cp ? formatCp(cp, lang) : t("Free0"));
const priceOf = (r, t, lang) => (!r.costCp && r.why.some((w) => w.code === "noPrice") ? "?" : price(r.costCp, t, lang));
const dayNumber = (minutes, lang) => (Math.round((minutes / DAY) * 10) / 10).toLocaleString(lang);
/** « 2/7 days »: an activity's days out of the days available; work shorter than a day keeps its hours. */
const outOf = (minutes, state, t, lang) => (minutes > 0 && minutes < DAY ? timeText(minutes, t, lang) : t("OutOf", { n: dayNumber(minutes, lang), total: Number(state.days) || 0 }));

function whyText(w, t, lang) {
  return t(`Why.${w.code}`, { cp: formatCp(w.cp ?? 0, lang), time: timeText(w.minutes ?? 0, t, lang) });
}
const button = (action, id, label, extra = "") => `<button type="button" data-action="${action}" data-id="${esc(id)}" ${extra}>${esc(label)}</button>`;

/** The check of an activity: a small button that rolls it, the DC beside it for the GM, then the result. */
function checkHtml(r, ctx) {
  const { t, store, view } = ctx, c = r.check, e = r.entry;
  if (!c) return "";
  const { isGM } = store.user, seen = seenCheck(c, store.user), skill = skillName(c.skill, t, view.characters.find((p) => p.id === e.who));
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
  const facts = [r.def?.gm && r.def.description, asker && `${t("For")} ${asker}`, r.costCp && `${price(r.costCp, t, lang)}, ${t("Payer")} ${e.payer === "reserve" ? t("PayReserve") : asker ?? t("PayCharacter")}`,
    r.gainCp && t(r.check?.outcome ? "GainNow" : "Gain", { cp: formatCp(r.gainCp, lang) }), e.note].filter(Boolean).map(esc);
  if (r.def?.rule) facts.push(`<a href="${esc(r.def.rule.url)}" target="_blank" rel="noopener">${esc(r.def.rule.book)}</a>`);
  const paid = e.status === "confirmed";
  return `<div class="frinter-detail"><p>${facts.join(" · ")}</p><div class="frinter-actions">${store.user.isGM && !paid ? button("edit", e.id, t("Edit")) : ""}${!paid && allowed(ctx.state, store.user, "removeEntry", e.id) ? button("removeEntry", e.id, t("Remove")) : ""}</div></div>`;
}

/** One line of the list: the activity, « 2/7 days », and its check when it has one. */
function rowHtml(r, ctx) {
  const { t, lang, state } = ctx, e = r.entry, key = `entry:${e.id}`, open = ctx.open.has(key), what = entryText(e, t);
  const rules = e.status === "confirmed" ? [] : r.why.filter((w) => !["tooDear", "tooLong", "noPrice"].includes(w.code));
  return `<li class="frinter-row" data-entry="${esc(e.id)}"><button type="button" class="frinter-name" data-action="toggle" data-id="${esc(key)}" aria-expanded="${open}"><strong>${esc(activityName(r.def, t))}</strong>${what ? ` ${esc(what)}` : ""}</button>
  <span class="frinter-days">${esc(outOf(r.minutes, state, t, lang))}</span>${checkHtml(r, ctx)}
  ${rules.length ? `<p class="frinter-why">${rules.map((w) => esc(whyText(w, t, lang))).join(" ")}</p>` : ""}${open ? detailHtml(r, ctx) : ""}</li>`;
}

/** A priced entry, in the gold part: what, how much, and the GM's confirmation. */
function payHtml(r, ctx) {
  const { t, lang, store, view } = ctx, e = r.entry, paid = e.status === "confirmed", why = paid ? [] : r.why;
  const who = [...view.characters, ...view.npcs].find((p) => p.id === e.who)?.name ?? "";
  const from = e.payer === "reserve" ? "" : view.characters.find((c) => c.id === (e.for ?? e.who))?.name ?? "";
  return `<li class="frinter-pay" data-pay="${esc(e.id)}"><span><strong>${esc(activityName(r.def, t))}</strong> ${esc(entryText(e, t))} <small>${esc([who, from && `${t("Payer")} ${from}`].filter(Boolean).join(" · "))}</small></span>
  <span class="frinter-price${r.tooDear && !paid ? " is-short" : ""}">${esc(priceOf(r, t, lang))}</span>
  ${why.length ? `<p class="frinter-why" id="why-${esc(e.id)}">${why.map((w) => esc(whyText(w, t, lang))).join(" ")}</p>` : ""}
  ${paid ? `<span class="frinter-done">${esc(t("Done"))}</span>` : ""}${store.user.isGM ? (paid ? button("refund", e.id, t("Undo")) : button("confirm", e.id, t("Confirm"), why.length ? `disabled aria-describedby="why-${esc(e.id)}"` : "")) : ""}</li>`;
}

function personHtml(p, kind, ctx) {
  const { t, lang, store, state } = ctx, b = p.budget, over = b.left < 0;
  const canAdd = kind === "npc" ? activities(state).some((a) => offers(p, a)) : allowed(state, store.user, "addEntry", { who: p.id, act: "rest" });
  return `<section class="frinter-person"><header><h3>${esc(p.name)}${p.building ? ` <small>${esc(p.building)}</small>` : ""}</h3>
  <span class="frinter-budget${over ? " is-short" : ""}">${esc(over ? t("Over", { over: dayNumber(-b.left, lang) }) : t("Free", { left: dayNumber(b.left, lang) }))}</span></header>
  ${p.rows.length ? `<ul>${p.rows.map((r) => rowHtml(r, ctx)).join("")}</ul>` : `<p class="frinter-empty">${esc(t("Nothing"))}</p>`}
  ${canAdd ? `<button type="button" class="frinter-add" data-action="add" data-kind="${kind}" data-id="${esc(p.id)}">${esc(kind === "npc" ? t("Ask") : t("Add"))}</button>` : ""}
</section>`;
}

/** The whole screen as HTML: the simple list first, gold and services behind it. `open` holds what is unfolded. */
export function renderScreen(store, t, lang = "en", open = new Set()) {
  const state = store.state(), view = overview(state, store.reserveCp()), r = view.reserve, { isGM } = store.user, dayCount = Number(state.days) || 0;
  const ctx = { t, lang, store, state, view, open };
  const days = isGM ? `<input type="number" min="0" max="3650" step="1" value="${dayCount}" data-change="setDays" aria-label="${esc(t("Days"))}">` : `<strong>${dayCount}</strong>`;
  const fact = (label, cp, short) => `<div><dt>${esc(label)}</dt><dd${short ? ' class="is-short"' : ""}>${esc(formatCp(cp, lang))}</dd></div>`;
  const gold = open.has("gold"), priced = view.rows.filter((x) => x.costCp || x.why.some((w) => w.code === "noPrice"));
  return `<div class="frinter">
  <header class="frinter-top"><h2>${esc(state.title || t("Title"))}</h2><label>${esc(t("Days"))} ${days}</label></header>
  <p class="frinter-message" role="status" aria-live="polite"></p>
  ${view.characters.map((p) => personHtml(p, "character", ctx)).join("")}
  ${isGM ? `<div class="frinter-gm">${button("custom", "", t("NewActivity"))}${state.custom.map((c) => `<span class="frinter-chip">${esc(c.name)} (${esc(price(c.costCp, t, lang))}, ${esc(timeText(c.days * DAY, t, lang))}) <button type="button" data-action="removeCustom" data-id="${esc(c.id)}" aria-label="${esc(t("Remove"))} ${esc(c.name)}">×</button></span>`).join("")}</div>` : ""}
  <section class="frinter-gold"><button type="button" class="frinter-fold" data-action="toggle" data-id="gold" aria-expanded="${gold}"><strong>${esc(t("Gold"))}</strong> <span${r.short ? ' class="is-short"' : ""}>${esc(t("GoldLine", { reserve: formatCp(r.nowCp, lang), asked: formatCp(r.askedCp, lang) }))}</span></button>
  ${gold ? `<dl>${fact(t("Reserve"), r.nowCp)}${fact(t("Requested"), r.askedCp, r.short)}${fact(t("After"), r.afterCp, r.short)}</dl>${priced.length ? `<ul>${priced.map((x) => payHtml(x, ctx)).join("")}</ul>` : ""}
  <h2>${esc(t("Services"))}</h2>${view.npcs.map((p) => personHtml(p, "npc", ctx)).join("")}` : ""}</section>
</div>`;
}

/* ------------------------------------------------ Forms ------------------------------------------------ */

function fieldHtml(x, value, who, t) {
  const label = esc(t(`Field.${x.key}`)), name = `name="${x.key}"`;
  if (x.type === "bool") return `<label class="frinter-check"><input type="checkbox" ${name}${value ? " checked" : ""}> ${label}</label>`;
  const options = (list) => list.map(([v, l]) => `<option value="${esc(v)}"${v === value ? " selected" : ""}>${esc(l)}</option>`).join("");
  if (x.type === "choice") return `<label>${label}<select ${name}>${options(x.choices.map((c) => [c, t(`Choice.${c}`)]))}</select></label>`;
  if (x.type === "skill") return `<label>${label}<select ${name}>${options((x.only ?? Object.keys(who?.skills ?? {}).filter((s) => who.skills[s] > 0)).map((s) => [s, skillName(s, t, who)]))}</select></label>`;
  if (x.type === "int") return `<label>${label}<input type="number" ${name} min="${x.min}" max="${x.max}" step="1" value="${value}"></label>`;
  return `<label>${label}<input type="text" ${name} value="${esc(value)}"${x.type === "price" ? ` placeholder="${esc(t("PriceHint"))}"` : ""}></label>`;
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
  <label>${esc(t("Activity"))}<select name="act" data-change="pickAct">${list.map((a) => `<option value="${esc(a.id)}"${a === def ? " selected" : ""}>${esc(activityName(a, t))}</option>`).join("")}</select></label>
  <p class="frinter-source">${source}</p>
  ${def.fields.map((x) => fieldHtml(x, x.type === "price" ? "" : params[x.key], who, t)).join("")}
  ${kind === "npc" ? `<label>${esc(t("For"))}<select name="for">${askers.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}</select></label>` : ""}
  <label>${esc(t("Payer"))}<select name="payer"><option value="reserve">${esc(t("PayReserve"))}</option><option value="character">${esc(t("PayCharacter"))}</option></select></label>
  <p class="frinter-preview" aria-live="polite"></p><p class="frinter-error" role="alert"></p>
  <div class="frinter-actions"><button type="submit">${esc(t("Add"))}</button><button type="button" data-action="close">${esc(t("Cancel"))}</button></div></form>`;
}

const SKILLS = ["acrobatics", "arcana", "athletics", "crafting", "deception", "diplomacy", "intimidation", "medicine", "nature", "occultism", "performance", "religion", "society", "stealth", "survival", "thievery"];
export function customForm(store, t) {
  return `<form class="frinter-form" data-form="custom"><h3>${esc(t("NewActivity"))}</h3>
  <label>${esc(t("Name"))}<input type="text" name="name" maxlength="80" required></label><label>${esc(t("Description"))}<textarea name="description" maxlength="400" rows="2"></textarea></label>
  <label>${esc(t("Price"))}<input type="text" name="cost" value="0" placeholder="${esc(t("PriceHint"))}"></label><label>${esc(t("DayCost"))}<input type="number" name="days" min="0" max="3650" step="1" value="1"></label>
  <label>${esc(t("Npc"))}<select name="npc"><option value="">${esc(t("ByCharacter"))}</option>${store.state().npcs.map((n) => `<option value="${esc(n.id)}">${esc(n.name)}</option>`).join("")}</select></label>
  <label>${esc(t("CheckSkill"))}<select name="skill"><option value="">${esc(t("NoCheck"))}</option>${SKILLS.map((k) => `<option value="${k}">${esc(skillName(k, t))}</option>`).join("")}</select></label><label>${esc(t("Dc"))}<input type="number" name="dc" min="1" max="99" step="1" value="15"></label>
  <p class="frinter-error" role="alert"></p><div class="frinter-actions"><button type="submit">${esc(t("Create"))}</button><button type="button" data-action="close">${esc(t("Cancel"))}</button></div></form>`;
}

export function editForm(store, id, t, lang) {
  const state = store.state(), e = state.entries.find((x) => x.id === id), q = quote(state, e), o = e.override ?? {};
  return `<form class="frinter-form" data-form="edit" data-id="${esc(id)}"><h3>${esc(t("Edit"))}</h3>
  <label>${esc(t("Price"))}<input type="text" name="cost" value="${o.costCp == null ? "" : esc(formatCp(o.costCp, lang))}" placeholder="${esc(formatCp(q.costCp, lang))}"></label><label>${esc(t("DayCost"))}<input type="number" name="days" min="0" max="3650" step="1" value="${o.days ?? ""}" placeholder="${esc(timeText(q.minutes, t, lang))}"></label>
  <label class="frinter-check"><input type="checkbox" name="rule"> ${esc(t("RulePrice"))}</label>
  <p class="frinter-error" role="alert"></p><div class="frinter-actions"><button type="submit">${esc(t("Save"))}</button><button type="button" data-action="close">${esc(t("Cancel"))}</button></div></form>`;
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

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

/** Put the screen in `root` and keep it in step with the store. Returns { render, destroy }. */
export function mount(root, store, { t, lang = "en" }) {
  const doc = root.ownerDocument;
  root.innerHTML = `<div class="frinter-body"></div><dialog class="frinter-dialog"></dialog>`;
  const body = root.querySelector(".frinter-body"), dialog = root.querySelector("dialog");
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
    if (!err?.code) throw err;
    return err.data?.why ? err.data.why.map((w) => whyText(w, t, lang)).join(" ") : t(`Why.${err.code}`);
  };
  const show = (html) => { dialog.innerHTML = html; preview(); if (!dialog.open) dialog.showModal(); };
  const values = (form) => Object.fromEntries(new (doc.defaultView.FormData)(form));

  function preview() {
    const form = dialog.querySelector('[data-form="add"]');
    if (!form) return;
    const out = form.querySelector(".frinter-preview"), error = form.querySelector(".frinter-error");
    error.textContent = "";
    try {
      const probe = addEntry(store.state(), { id: "\u0000preview", ...readAdd(store, form.dataset.kind, form.dataset.id, values(form)) });
      const row = overview(probe, store.reserveCp()).rows.at(-1);
      out.innerHTML = `<span class="${row.tooDear ? "is-short" : ""}">${esc(priceOf(row, t, lang))}</span>, <span class="${row.tooLong ? "is-short" : ""}">${esc(timeText(row.minutes, t, lang))}</span>${row.why.length ? `<br><small>${row.why.map((w) => esc(whyText(w, t, lang))).join(" ")}</small>` : ""}`;
    } catch (err) { out.textContent = ""; error.textContent = explain(err); }
  }

  /** One action at a time: a double click never pays twice. */
  const run = (action, ...args) => perform(() => store.run(action, ...args));
  async function perform(work) {
    if (busy) return false;
    busy = true;
    try { await work(); render(); return true; } catch (err) { const text = explain(err); render(); say(text); return text; } finally { busy = false; }
  }
  async function onClick(ev) {
    const b = ev.target.closest("[data-action]");
    if (!b || b.disabled) return;
    const { action, id, kind } = b.dataset;
    if (action === "close") dialog.close();
    else if (action === "add") show(addForm(store, kind, id, null, t));
    else if (action === "custom") show(customForm(store, t));
    else if (action === "edit") show(editForm(store, id, t, lang));
    else if (action === "toggle") { if (!open.delete(id)) open.add(id); render(); }
    else if (action === "roll") await perform(() => rollEntry(store, id));
    else await run(action, id);
  }
  async function onChange(ev) {
    const x = ev.target;
    if (x.dataset.change === "setDays") await run("setDays", x.value === "" ? null : Number(x.value));
    else if (x.dataset.change === "setDc") await run("setDc", x.dataset.id, x.value === "" ? null : Number(x.value));
    else if (x.dataset.change === "pickAct") { const f = x.form; show(addForm(store, f.dataset.kind, f.dataset.id, x.value, t)); }
  }
  async function onSubmit(ev) {
    ev.preventDefault();
    const form = ev.target, v = values(form);
    let result;
    try {
      if (form.dataset.form === "add") result = await run("addEntry", { id: newId(), ...readAdd(store, form.dataset.kind, form.dataset.id, v) });
      else if (form.dataset.form === "custom") result = await run("addCustom", { id: `gm-${newId()}`, name: v.name, description: v.description, costCp: v.cost.trim() ? parsePrice(v.cost) : 0, days: v.days === "" ? null : Number(v.days), npc: v.npc || null, check: v.skill ? { skill: v.skill, dc: Number(v.dc) } : null });
      else result = await run("overrideEntry", form.dataset.id, readEdit(v));
    } catch (err) { result = explain(err); }
    if (result === true) dialog.close();
    else if (result) form.querySelector(".frinter-error").textContent = result;
  }
  const on = [["click", onClick], ["change", onChange], ["input", preview], ["submit", onSubmit]];
  for (const [name, fn] of on) root.addEventListener(name, fn);
  render();
  const stop = store.onChange(() => { if (!busy) render(true); }); // a change made elsewhere: the API, another player
  return { render, destroy() { stop(); for (const [name, fn] of on) root.removeEventListener(name, fn); root.innerHTML = ""; } };
}
