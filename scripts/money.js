// Money in whole copper pieces, so no price is ever a rounded fraction. 1 pp = 10 gp = 100 sp = 1000 cp
// (Player Core, https://2e.aonprd.com/Rules.aspx?ID=2146).
export const GP = 100;
const UNITS = { pp: 1000, gp: 100, sp: 10, cp: 1 };
const FR = { pp: "pp", po: "gp", pa: "sp", pc: "cp" }; // French sheet letters

/** { pp, gp, sp, cp } (pf2e's Coins shape) to copper. */
export function coinsToCp(coins = {}) {
  return Object.entries(UNITS).reduce((sum, [u, v]) => sum + Math.trunc(Number(coins?.[u]) || 0) * v, 0);
}

/** « 1 gp, 5 sp », « 12,5 po », « 40 » (gold) to copper; null when the text is not a price. */
export function parsePrice(text) {
  if (typeof text === "number") return Number.isFinite(text) && text >= 0 ? Math.round(text * GP) : null;
  // a separator before exactly three digits groups thousands (« 1,500 gp », « 1 500 po »)
  const s = String(text ?? "").trim().toLowerCase().replace(/(\d)[\s,](?=\d{3}(?!\d))/g, "$1");
  if (!s) return null;
  if (/^\d+([.,]\d{1,2})?$/.test(s)) return Math.round(Number(s.replace(",", ".")) * GP);
  let total = 0;
  const rest = s.replace(/(\d+(?:[.,]\d{1,2})?)\s*(pp|gp|sp|cp|po|pa|pc)\b/g, (_, n, unit) => {
    total += Number(n.replace(",", ".")) * UNITS[FR[unit] ?? unit];
    return "";
  });
  if (rest.replace(/[\s,+]/g, "") || rest === s) return null;
  return Math.round(total);
}

/** Copper to « 12 gp 5 sp » (« 12 po 5 pa » in French); platinum is written as gold, as Prices are. */
export function formatCp(cp, lang = "en") {
  const names = lang === "fr" ? ["po", "pa", "pc"] : ["gp", "sp", "cp"];
  const n = Math.abs(Math.round(cp));
  const parts = [Math.floor(n / 100), Math.floor((n % 100) / 10), n % 10];
  const group = (v) => String(v).replace(/\B(?=(\d{3})+$)/g, lang === "fr" ? "\u202f" : ",");
  const out = parts.map((v, i) => (v ? `${group(v)} ${names[i]}` : "")).filter(Boolean).join(" ") || `0 ${names[0]}`;
  return (cp < 0 ? "−" : "") + out;
}
