// What the module writes in the chat, as HTML: a payment, the result of an activity, the summary of an intermission.
// Everyone reads the chat: a DC or the result of a secret check is never in it.
import { overview, checkOf, findActivity } from "./core.js";
import { activityName, entryText, gotText, skillName, timeText, esc } from "./text.js";
import { iconOf } from "./icons.js";
import { formatCp } from "./money.js";

const nameIn = (state, id) => [...state.characters, ...state.npcs].find((p) => p.id === id)?.name ?? "";

export function chatHtml(kind, data, t, lang) {
  if (kind === "summary") {
    const people = overview(data, null).rows.reduce((m, r) => m.set(r.entry.who, [...(m.get(r.entry.who) ?? []), r]), new Map());
    const line = (r) => {
      const c = checkOf(data, r.entry), outcome = c?.roll && !c.secret && c.outcome;
      return `<li>${esc([activityName(r.def, t), entryText(r.entry, t)].filter(Boolean).join(" "))}: ${esc([timeText(r.minutes, t, lang), r.entry.paid?.cp && t("Chat.PaidCp", { cp: formatCp(r.entry.paid.cp, lang) }), outcome && t(`Outcome.${outcome}`), gotText(r.entry.got, lang)].filter(Boolean).join(", "))}</li>`;
    };
    return `<p><strong>${esc(t("Chat.Summary", { days: timeText(data.days * 480, t, lang) }))}</strong></p>${[...people].map(([id, rows]) => `<p>${esc(nameIn(data, id))}</p><ul>${rows.map(line).join("")}</ul>`).join("") || `<p>${esc(t("Nothing"))}</p>`}`;
  }
  const { state, entry, minutes } = data, who = nameIn(state, entry.who), time = timeText(minutes, t, lang), purse = data.from === "reserve" ? t("PayReserve") : nameIn(state, data.from);
  const what = [activityName(findActivity(state, entry.act), t), entryText(entry, t)].filter(Boolean).join(" ");
  const head = (text) => `<div class="frinter-chat"><img src="${esc(iconOf(entry.act))}" alt=""><div><p>${esc(text)}</p>`;
  if (kind === "paid") return `${head(t("Chat.Paid", { who, what, time, cp: formatCp(data.cp, lang), purse }))}</div></div>`;
  const { check: c, got } = data, failed = /ailure$/.test(c?.outcome ?? "");
  const roll = c && t("Chat.Check", { skill: skillName(c.skill ?? checkOf(state, entry)?.skill, t, state.characters.find((p) => p.id === c.by)), outcome: c.secret ? t("Outcome.secret") : `${t(`Outcome.${c.outcome}`)} (${c.total})` });
  const gave = gotText(got, lang) ? `${t("Received")}: ${gotText(got, lang)}` : got?.state === "failed" ? t("GaveFailed") : failed ? t("GaveNothing") : "";
  const cost = [time, data.cp && t("Chat.PaidBy", { cp: formatCp(data.cp, lang), purse })].filter(Boolean).join(", ");
  return `${head(`${who}: ${what}`)}${roll ? `<p>${esc(roll)}</p>` : ""}${gave ? `<p><strong>${esc(gave)}</strong></p>` : ""}<p>${esc(cost)}</p></div></div>`;
}
