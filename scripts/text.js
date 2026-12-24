// The words shared by the screen and the API.
export const activityName = (def, t) => (!def ? t("Why.noActivity") : def.gm ? def.name : t(`Act.${def.id}`));

/** « Fireball × 4 »: what the entry is about. */
export const entryText = (e, t) => [e.params.item, e.params.potion && t(`Choice.${e.params.potion}`), e.params.qty > 1 && `× ${e.params.qty}`].filter(Boolean).join(" ");

/** A skill's name: the character's own (a Lore), the language file's, else the slug with a capital. */
export function skillName(slug, t, who) {
  if (!slug) return "";
  const own = who?.skillNames?.[slug], known = t(`Skill.${slug}`);
  return own ?? (known === `Skill.${slug}` ? slug[0].toUpperCase() + slug.slice(1) : known);
}
