// One picture for each activity, for gold and for days: all from Foundry's own icon set, so nothing is drawn or shipped here.
const T = "icons/skills/trades", ICONS = {
  "craft": `${T}/smithing-anvil-silver-red.webp`, "craft-scroll": "icons/sundries/scrolls/scroll-runed-brown-purple.webp",
  "earn-income": "icons/commodities/currency/coins-plain-stack-gold.webp", "learn-spell": `${T}/academics-book-study-runes.webp`,
  "retrain-feat": `${T}/academics-study-reading-book.webp`, "retrain-skill": `${T}/academics-book-study-purple.webp`, "retrain-class": "icons/sundries/books/book-open-purple.webp",
  "transfer-rune": "icons/magic/symbols/rune-sigil-black-pink.webp", "treat-disease": "icons/tools/medical/bandages-gauze.webp",
  "forgery": "icons/sundries/documents/document-sealed-signatures-red.webp", "subsist": `${T}/farming-picking-basket-fruit-green.webp`,
  "rest": "icons/environment/settlement/tent.webp", "shopping": "icons/environment/settlement/market-stall.webp",
  "gather-information": `${T}/academics-investigation-study-blue.webp`, "repair": "icons/tools/hand/hammer-and-nail.webp",
  "npc-forge": "icons/tools/smithing/anvil.webp", "npc-potion": "icons/consumables/potions/bottle-round-corked-orante-red.webp",
  "npc-spell": "icons/magic/light/orb-hands-humanoid-yellow.webp", "npc-formula": "icons/sundries/documents/document-torn-diagram-tan.webp",
  "npc-errand": "icons/skills/movement/feet-winged-boots-brown.webp",
};
export const GOLD_ICON = "icons/commodities/currency/coin-embossed-crown-gold.webp";
export const DAYS_ICON = "icons/tools/navigation/hourglass-yellow.webp";
export const PERSON_ICON = "icons/svg/mystery-man.svg";
/** An activity's picture; one the GM made has the GM's book. */
export const iconOf = (id) => ICONS[id] ?? "icons/sundries/books/book-red-exclamation.webp";
