// The intermission screen: state in, HTML out, and the clicks back to a store. No Foundry here: the module's window and
// the local page mount the same screen with their own store.
//
// store: { state(), reserveCp(), isGM, userCharacters: null (all) | [id], run(action, ...args) → Promise }
//   actions: setDays, addEntry, removeEntry, overrideEntry, addCustom, removeCustom, confirm, refund
import { overview, activities, offers, quote, addEntry, DAY } from "./core.js";
import { cleanParams } from "./rules.js";
import { formatCp, parsePrice } from "./money.js";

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

const actName = (def, t) => (!def ? t("Why.noActivity") : def.gm ? def.name : t(`Act.${def.id}`));
const price = (cp, t, lang) => (cp ? formatCp(cp, lang) : t("Free0"));
const priceOf = (r, t, lang) => (!r.costCp && r.why.some((w) => w.code === "noPrice") ? "?" : price(r.costCp, t, lang));
const mayPlan = (store, characterId) => store.isGM || !store.userCharacters || store.userCharacters.includes(characterId);

function whyText(w, t, lang) {
  return t(`Why.${w.code}`, { cp: formatCp(w.cp ?? 0, lang), time: timeText(w.minutes ?? 0, t, lang) });
}

function rowHtml(r, ctx) {
  const { t, lang, store, view } = ctx, e = r.entry, confirmed = e.status === "confirmed";
  const mine = mayPlan(store, e.for ?? e.who);
  const what = [e.params.item, e.params.potion && t(`Choice.${e.params.potion}`), e.params.qty > 1 && `× ${e.params.qty}`].filter(Boolean).join(" ");
  const asker = e.for && view.characters.find((c) => c.id === e.for)?.name;
  const meta = [r.def?.gm ? r.def.description : null, asker && `${t("For")} ${asker}`, r.costCp ? `${t("Payer")} ${e.payer === "reserve" ? t("PayReserve") : asker ?? t("PayCharacter")}` : null,
    r.gainCp ? t("Gain", { cp: formatCp(r.gainCp, lang) }) : null].filter(Boolean).map(esc).join(" · ");
  const why = confirmed ? [] : r.why;
  const btn = (action, label, extra = "") => `<button type="button" data-action="${action}" data-id="${esc(e.id)}" ${extra}>${esc(label)}</button>`;
  return `<li class="frinter-row${confirmed ? " is-confirmed" : ""}" data-entry="${esc(e.id)}">
  <div class="frinter-what"><strong>${esc(actName(r.def, t))}</strong>${what ? ` <span>${esc(what)}</span>` : ""}<small>${meta}</small></div>
  <div class="frinter-cost"><span class="frinter-price${r.tooDear && !confirmed ? " is-short" : ""}">${esc(priceOf(r, t, lang))}</span><span class="frinter-time${r.tooLong && !confirmed ? " is-short" : ""}">${esc(timeText(r.minutes, t, lang))}</span></div>
  ${why.length ? `<p class="frinter-why" id="why-${esc(e.id)}">${why.map((w) => esc(whyText(w, t, lang))).join(" ")}</p>` : ""}
  <div class="frinter-actions">${confirmed ? `<span class="frinter-done">${esc(t("Done"))}</span>${store.isGM ? btn("refund", t("Undo")) : ""}`
    : `${store.isGM ? btn("confirm", r.costCp ? t("Confirm") : t("ConfirmFree"), why.length ? `disabled aria-describedby="why-${esc(e.id)}"` : "") + btn("edit", t("Edit")) : ""}${mine ? btn("removeEntry", t("Remove")) : ""}`}</div>
</li>`;
}

function personHtml(p, kind, ctx) {
  const { t, lang, store } = ctx, d = (m) => (Math.round((m / DAY) * 10) / 10).toLocaleString(lang);
  const b = p.budget, over = b.left < 0;
  const canAdd = kind === "npc" ? activities(ctx.state).some((a) => offers(p, a)) : mayPlan(store, p.id);
  return `<section class="frinter-person">
  <header><h3>${esc(p.name)}${p.building ? ` <small>${esc(p.building)}</small>` : ""}</h3>
  <span class="frinter-budget${over ? " is-short" : ""}">${esc(over ? t("Over", { over: d(-b.left) }) : t("Free", { left: d(b.left), total: d(b.total) }))}</span></header>
  <div class="frinter-bar" aria-hidden="true"><i style="width:${b.total ? Math.min(100, (b.used / b.total) * 100) : 0}%"${over ? ' class="is-short"' : ""}></i></div>
  ${p.rows.length ? `<ul>${p.rows.map((r) => rowHtml(r, ctx)).join("")}</ul>` : `<p class="frinter-empty">${esc(t("Nothing"))}</p>`}
  ${canAdd ? `<button type="button" class="frinter-add" data-action="add" data-kind="${kind}" data-id="${esc(p.id)}">${esc(kind === "npc" ? t("Ask") : t("Add"))}</button>` : ""}
</section>`;
}

/** The whole screen as HTML. */
export function renderScreen(store, t, lang = "en") {
  const state = store.state(), view = overview(state, store.reserveCp()), r = view.reserve, dayCount = Number(state.days) || 0;
  const ctx = { t, lang, store, state, view };
  const days = store.isGM ? `<input type="number" min="0" max="3650" step="1" value="${dayCount}" data-change="setDays" aria-label="${esc(t("Days"))}">` : `<strong>${dayCount}</strong>`;
  const fact = (label, cp, short) => `<div><dt>${esc(label)}</dt><dd${short ? ' class="is-short"' : ""}>${esc(formatCp(cp, lang))}</dd></div>`;
  return `<div class="frinter">
  <header class="frinter-top"><div class="frinter-title"><h2>${esc(state.title || t("Title"))}</h2><label>${esc(t("Days"))} ${days}</label></div>
  <dl>${fact(t("Reserve"), r.nowCp)}${fact(t("Requested"), r.askedCp, r.short)}${fact(t("After"), r.afterCp, r.short)}</dl></header>
  <p class="frinter-message" role="status" aria-live="polite"></p>
  <div class="frinter-columns"><div><h2>${esc(t("Characters"))}</h2>${view.characters.map((p) => personHtml(p, "character", ctx)).join("")}</div>
  <div><h2>${esc(t("Services"))}</h2>${view.npcs.map((p) => personHtml(p, "npc", ctx)).join("")}</div></div>
  ${store.isGM ? `<footer><button type="button" data-action="custom">${esc(t("NewActivity"))}</button>${state.custom.map((c) => `<span class="frinter-chip">${esc(c.name)} (${esc(price(c.costCp, t, lang))}, ${esc(timeText(c.days * DAY, t, lang))}) <button type="button" data-action="removeCustom" data-id="${esc(c.id)}" aria-label="${esc(t("Remove"))} ${esc(c.name)}">×</button></span>`).join("")}</footer>` : ""}
</div>`;
}

/* ------------------------------------------------ Forms ------------------------------------------------ */

function fieldHtml(x, value, who, t) {
  const label = esc(t(`Field.${x.key}`)), name = `name="${x.key}"`;
  if (x.type === "bool") return `<label class="frinter-check"><input type="checkbox" ${name}${value ? " checked" : ""}> ${label}</label>`;
  const options = (list) => list.map(([v, l]) => `<option value="${esc(v)}"${v === value ? " selected" : ""}>${esc(l)}</option>`).join("");
  if (x.type === "choice") return `<label>${label}<select ${name}>${options(x.choices.map((c) => [c, t(`Choice.${c}`)]))}</select></label>`;
  if (x.type === "skill") return `<label>${label}<select ${name}>${options(Object.entries(who?.skills ?? {}).filter(([, r]) => r > 0).map(([s]) => [s, who.skillNames?.[s] ?? s[0].toUpperCase() + s.slice(1)]))}</select></label>`;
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
  const askers = state.characters.filter((c) => mayPlan(store, c.id));
  const source = def.gm ? `${esc(t("GmMade"))}${def.description ? `: ${esc(def.description)}` : ""}` : `${esc(t("Rule"))}: <a href="${esc(def.rule.url)}" target="_blank" rel="noopener">${esc(def.rule.book)}</a>${def.place ? `, ${esc(t(`Need.${def.place}`))}` : ""}`;
  return `<form class="frinter-form" data-form="add" data-kind="${kind}" data-id="${esc(id)}"><h3>${esc(who.name)}</h3>
  <label>${esc(t("Activity"))}<select name="act" data-change="pickAct">${list.map((a) => `<option value="${esc(a.id)}"${a === def ? " selected" : ""}>${esc(actName(a, t))}</option>`).join("")}</select></label>
  <p class="frinter-source">${source}</p>
  ${def.fields.map((x) => fieldHtml(x, x.type === "price" ? "" : params[x.key], who, t)).join("")}
  ${kind === "npc" ? `<label>${esc(t("For"))}<select name="for">${askers.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}</select></label>` : ""}
  <label>${esc(t("Payer"))}<select name="payer"><option value="reserve">${esc(t("PayReserve"))}</option><option value="character">${esc(t("PayCharacter"))}</option></select></label>
  <p class="frinter-preview" aria-live="polite"></p><p class="frinter-error" role="alert"></p>
  <div class="frinter-actions"><button type="submit">${esc(t("Add"))}</button><button type="button" data-action="close">${esc(t("Cancel"))}</button></div></form>`;
}

export function customForm(store, t) {
  return `<form class="frinter-form" data-form="custom"><h3>${esc(t("NewActivity"))}</h3>
  <label>${esc(t("Name"))}<input type="text" name="name" maxlength="80" required></label><label>${esc(t("Description"))}<textarea name="description" maxlength="400" rows="2"></textarea></label>
  <label>${esc(t("Gold"))}<input type="text" name="cost" value="0" placeholder="${esc(t("PriceHint"))}"></label><label>${esc(t("DayCost"))}<input type="number" name="days" min="0" max="3650" step="1" value="1"></label>
  <label>${esc(t("Npc"))}<select name="npc"><option value="">${esc(t("ByCharacter"))}</option>${store.state().npcs.map((n) => `<option value="${esc(n.id)}">${esc(n.name)}</option>`).join("")}</select></label>
  <p class="frinter-error" role="alert"></p><div class="frinter-actions"><button type="submit">${esc(t("Create"))}</button><button type="button" data-action="close">${esc(t("Cancel"))}</button></div></form>`;
}

export function editForm(store, id, t, lang) {
  const state = store.state(), e = state.entries.find((x) => x.id === id), q = quote(state, e), o = e.override ?? {};
  return `<form class="frinter-form" data-form="edit" data-id="${esc(id)}"><h3>${esc(t("Edit"))}</h3>
  <label>${esc(t("Gold"))}<input type="text" name="cost" value="${o.costCp == null ? "" : esc(formatCp(o.costCp, lang))}" placeholder="${esc(formatCp(q.costCp, lang))}"></label><label>${esc(t("DayCost"))}<input type="number" name="days" min="0" max="3650" step="1" value="${o.days ?? ""}" placeholder="${esc(timeText(q.minutes, t, lang))}"></label>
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
  const render = () => { body.innerHTML = renderScreen(store, t, lang); };
  const say = (text) => { body.querySelector(".frinter-message").textContent = text; };
  const explain = (err) => {
    if (!err?.code) throw err;
    return err.data?.why ? err.data.why.map((w) => whyText(w, t, lang)).join(" ") : t(`Why.${err.code}`);
  };
  const open = (html) => { dialog.innerHTML = html; preview(); if (!dialog.open) dialog.showModal(); };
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
  async function run(action, ...args) {
    if (busy) return false;
    busy = true;
    try { await store.run(action, ...args); render(); return true; } catch (err) { const text = explain(err); render(); say(text); return text; } finally { busy = false; }
  }
  async function onClick(ev) {
    const b = ev.target.closest("[data-action]");
    if (!b || b.disabled) return;
    const { action, id, kind } = b.dataset;
    if (action === "close") dialog.close();
    else if (action === "add") open(addForm(store, kind, id, null, t));
    else if (action === "custom") open(customForm(store, t));
    else if (action === "edit") open(editForm(store, id, t, lang));
    else await run(action, id);
  }
  async function onChange(ev) {
    const x = ev.target;
    if (x.dataset.change === "setDays") await run("setDays", x.value === "" ? null : Number(x.value));
    else if (x.dataset.change === "pickAct") { const f = x.form; open(addForm(store, f.dataset.kind, f.dataset.id, x.value, t)); }
  }
  async function onSubmit(ev) {
    ev.preventDefault();
    const form = ev.target, v = values(form);
    let result;
    try {
      if (form.dataset.form === "add") result = await run("addEntry", { id: newId(), ...readAdd(store, form.dataset.kind, form.dataset.id, v) });
      else if (form.dataset.form === "custom") result = await run("addCustom", { id: `gm-${newId()}`, name: v.name, description: v.description, costCp: v.cost.trim() ? parsePrice(v.cost) : 0, days: v.days === "" ? null : Number(v.days), npc: v.npc || null });
      else result = await run("overrideEntry", form.dataset.id, readEdit(v));
    } catch (err) { result = explain(err); }
    if (result === true) dialog.close();
    else if (result) form.querySelector(".frinter-error").textContent = result;
  }
  const on = [["click", onClick], ["change", onChange], ["input", preview], ["submit", onSubmit]];
  for (const [name, fn] of on) root.addEventListener(name, fn);
  render();
  return { render, destroy() { for (const [name, fn] of on) root.removeEventListener(name, fn); root.innerHTML = ""; } };
}
