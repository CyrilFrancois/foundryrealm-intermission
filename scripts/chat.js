// What the module writes in the chat, as HTML: a payment, scrolls made, the summary of an intermission.
// Everyone reads the chat: a DC or the result of a secret check is never in it.
import { overview, checkOf, findActivity } from "./core.js";
import { activityName, entryText, timeText, esc } from "./text.js";
import { formatCp } from "./money.js";

const nameIn = (state, id) => [...state.characters, ...state.npcs].find((p) => p.id === id)?.name ?? "";

export function chatHtml(kind, data, t, lang) {
  if (kind === "summary") {
    const people = overview(data, null).rows.reduce((m, r) => m.set(r.entry.who, [...(m.get(r.entry.who) ?? []), r]), new Map());
    const line = (r) => {
      const c = checkOf(data, r.entry), outcome = c?.roll && !c.secret && c.outcome;
      return `<li>${esc([activityName(r.def, t), entryText(r.entry, t)].filter(Boolean).join(" "))}: ${esc([timeText(r.minutes, t, lang), r.entry.paid?.cp && t("Chat.PaidCp", { cp: formatCp(r.entry.paid.cp, lang) }), outcome && t(`Outcome.${outcome}`)].filter(Boolean).join(", "))}</li>`;
    };
    return `<p><strong>${esc(t("Chat.Summary", { days: timeText(data.days * 480, t, lang) }))}</strong></p>${[...people].map(([id, rows]) => `<p>${esc(nameIn(data, id))}</p><ul>${rows.map(line).join("")}</ul>`).join("") || `<p>${esc(t("Nothing"))}</p>`}`;
  }
  const { state, entry, minutes } = data, who = nameIn(state, entry.who), time = timeText(minutes, t, lang);
  if (kind === "scrolls") return `<p>${esc(t("Chat.Scrolls", { who, qty: entry.params.qty, item: entry.params.item, rank: entry.params.rank, time }))}</p>`;
  const what = [activityName(findActivity(state, entry.act), t), entryText(entry, t)].filter(Boolean).join(" ");
  return `<p>${esc(t("Chat.Paid", { who, what, time, cp: formatCp(data.cp, lang), purse: data.from === "reserve" ? t("PayReserve") : nameIn(state, data.from) }))}</p>`;
}
