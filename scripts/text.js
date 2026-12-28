// The words shared by the screen, the API and the chat.
import { DAY } from "./rules.js";
import { formatCp } from "./money.js";
export const activityName = (def, t) => (!def ? t("Why.noActivity") : def.gm ? def.name : t(`Act.${def.id}`));

/** « Fireball × 4 »: what the entry is about. */
export const entryText = (e, t) => [e.params.item, e.params.potion && t(`Choice.${e.params.potion}`), e.params.qty > 1 && `× ${e.params.qty}`, e.params.deal === "sell" && `(${t("ToSell")})`].filter(Boolean).join(" ");

/** « 4 × Scroll of Heal », « 12 gp »: what an activity gave, or nothing. */
export const gotText = (got, lang) => (got?.state !== "given" ? "" : got.cp ? formatCp(got.cp, lang) : (got.items ?? []).map((i) => (i.qty > 1 ? `${i.qty} × ${i.name}` : i.name)).join(", "));

/** A skill's name: the character's own (a Lore), the language file's, else the slug with a capital. */
export function skillName(slug, t, who) {
  if (!slug) return "";
  const own = who?.skillNames?.[slug], known = t(`Skill.${slug}`);
  return own ?? (known === `Skill.${slug}` ? slug[0].toUpperCase() + slug.slice(1) : known);
}

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function timeText(minutes, t, lang) {
  if (!minutes) return t("Time.None");
  if (minutes >= DAY) {
    const n = Math.round((minutes / DAY) * 10) / 10;
    return n === 1 ? t("Time.Day") : t("Time.Days", { n: n.toLocaleString(lang) });
  }
  return minutes >= 60 ? t("Time.Hours", { n: Math.round(minutes / 6) / 10 }) : t("Time.Minutes", { n: minutes });
}
