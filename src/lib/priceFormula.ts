/** What a price box accepts: 19.99, +10%, -5%, +2, -1.50 or x1.2. */
export const isPriceFormula = (v: string) => /^([+-]\d+(\.\d+)?%?|[x*]\d+(\.\d+)?|\d+(\.\d+)?)$/i.test(v.replace(/[£\s]/g, ""));

/** "19.99" sets the price, "+10%" or "-5%" changes it by a percentage, "+2" or "-1.50" adds or takes off pounds, "x1.2" multiplies. */
export function applyPriceFormula(current: string, formula: string): string | null {
  const f = formula.replace(/[£\s]/g, "");
  const cur = Number(current);
  let m: RegExpMatchArray | null;
  let out: number;
  if ((m = f.match(/^([+-])(\d+(?:\.\d+)?)%$/))) {
    if (!Number.isFinite(cur) || current === "") return null;
    out = cur * (1 + (m[1] === "-" ? -1 : 1) * Number(m[2]) / 100);
  } else if ((m = f.match(/^([+-])(\d+(?:\.\d+)?)$/))) {
    if (!Number.isFinite(cur) || current === "") return null;
    out = cur + (m[1] === "-" ? -1 : 1) * Number(m[2]);
  } else if ((m = f.match(/^[x*](\d+(?:\.\d+)?)$/i))) {
    if (!Number.isFinite(cur) || current === "") return null;
    out = cur * Number(m[1]);
  } else if (/^\d+(\.\d+)?$/.test(f)) out = Number(f);
  else return null;
  return Math.max(0, Math.round(out * 100) / 100).toFixed(2);
}
