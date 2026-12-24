// Pure profit maths, shared by the server pages and the Profit check calculator in the browser.
import { fitsParcelType, PARCEL_TYPES } from "./basics";

export const FEE_KEYS = ["fee_pct", "fee_fixed", "payment_pct", "ads_pct", "postage_charge"] as const;
export type FeeKey = (typeof FEE_KEYS)[number];
export type Fees = Record<FeeKey, number>;

// Postage bands: Evri UK Standard delivery (drop-off), prices you pay. Editable on the Profit page.
export const POSTAGE_KEYS = [
  ["evri_postable", "Postable (fits a letterbox)"],
  ["evri_1kg_small", "0–1kg Small"],
  ["evri_1kg_standard", "0–1kg Standard"],
  ["evri_2kg_small", "1–2kg Small"],
  ["evri_5kg", "1–5kg"],
  ["evri_15kg", "5–15kg"],
  ["packaging_cost", "Packaging per order (bag, label, tape)"],
] as const;
export type PostageKey = (typeof POSTAGE_KEYS)[number][0];
// Royal Mail prices, used for products with a parcel type picked on Add product.
export const ROYAL_MAIL_KEYS = [
  ["rm_letter", "Letter, up to 100g"],
  ["rm_large_letter", "Large Letter, up to 750g"],
  ["rm_small_parcel", "Small Parcel, up to 2kg"],
  ["rm_medium_2kg", "Medium Parcel, up to 2kg"],
  ["rm_medium_10kg", "Medium Parcel, 2–10kg"],
  ["rm_medium_20kg", "Medium Parcel, 10–20kg"],
] as const;
export type RoyalMailKey = (typeof ROYAL_MAIL_KEYS)[number][0];
export type ParcelKey = Exclude<PostageKey, "packaging_cost"> | RoyalMailKey;
export const PARCEL_KEYS = POSTAGE_KEYS.filter(([k]) => k !== "packaging_cost") as unknown as [ParcelKey, string][];
export const isRoyalMail = (k: ParcelKey) => ROYAL_MAIL_KEYS.some(([x]) => x === k);
/** Postage prices, plus which band to use for parcels up to 1kg (they share a weight, so size decides). */
export type PostageTable = Record<PostageKey | RoyalMailKey, number> & { band1kg: ParcelKey; postableMax?: number[]; smallMax?: number[] };

/** "35x23x3" → [35, 23, 3] (cm, largest first). */
export const parseMax = (s: string | null | undefined, def: number[]) => {
  const n = String(s ?? "").split(/[x×*,\s]+/i).map(Number).filter((x) => x > 0);
  return n.length === 3 ? n.sort((a, b) => b - a) : def;
};
export const POSTABLE_MAX = [35, 23, 3];
export const SMALL_MAX = [45, 35, 16];

/** Size in cm from a value and unit (cm, mm or in). */
export const toCm = (v: number, unit: string) => (unit === "mm" ? v / 10 : unit === "in" ? v * 2.54 : v);

/** Royal Mail's price for a picked parcel type. Too big or too heavy for it: the next type that takes the parcel. Null when none does. */
function royalMailBand(weightG: number, dimsCm: number[] | null, type: string): RoyalMailKey | null {
  const from = PARCEL_TYPES.findIndex((t) => t.key === type);
  if (from < 0) return null;
  const sized = dimsCm && dimsCm.length === 3 && dimsCm.every((x) => x > 0) ? dimsCm : null;
  const t = PARCEL_TYPES.slice(from).find((x) => weightG <= x.maxG && (!sized || fitsParcelType(x, sized)));
  if (!t) return null;
  if (t.key === "medium_parcel") return weightG <= 2000 ? "rm_medium_2kg" : weightG <= 10000 ? "rm_medium_10kg" : "rm_medium_20kg";
  return `rm_${t.key}`;
}

/** The bigger of the parcel types of the items in one order, or null when any item has none. */
export function biggestType(types: (string | null | undefined)[]): string | null {
  const at = types.map((x) => PARCEL_TYPES.findIndex((t) => t.key === x));
  return at.length && at.every((i) => i >= 0) ? PARCEL_TYPES[Math.max(...at)].key : null;
}

/**
 * The postage band. With a Royal Mail parcel type picked, Royal Mail's price for it. Otherwise
 * the Evri band from weight and parcel size: fits a letterbox → Postable; fits the small
 * parcel size → Small; otherwise Standard by weight. Without a size, the weight alone decides.
 */
export function bandFor(weightG: number, dimsCm: number[] | null, t: PostageTable, type?: string | null): { key: ParcelKey; label: string; why: string } {
  const rm = type ? royalMailBand(weightG, dimsCm, type) : null;
  if (rm) {
    const size = dimsCm?.length === 3 ? `, ${dimsCm.map((x) => Math.round(x * 10) / 10).join(" × ")} cm` : "";
    return { key: rm, label: ROYAL_MAIL_KEYS.find(([x]) => x === rm)![1], why: `${Math.round(weightG)}g${size}` };
  }
  const lab = (k: ParcelKey) => PARCEL_KEYS.find(([x]) => x === k)?.[1] ?? k;
  if (!dimsCm || dimsCm.filter((x) => x > 0).length < 3) {
    const p = parcelFor(weightG, t.band1kg);
    return { ...p, why: "by weight (add the package size for a closer match)" };
  }
  const d = [...dimsCm].sort((a, b) => b - a);
  const fits = (max: number[]) => d.every((x, i) => x <= max[i]);
  let k: ParcelKey;
  if (weightG <= 1000 && fits(t.postableMax ?? POSTABLE_MAX)) k = "evri_postable";
  else if (fits(t.smallMax ?? SMALL_MAX) && weightG <= 2000) k = weightG <= 1000 ? "evri_1kg_small" : "evri_2kg_small";
  else k = weightG <= 1000 ? "evri_1kg_standard" : weightG <= 5000 ? "evri_5kg" : "evri_15kg";
  return { key: k, label: lab(k), why: `${Math.round(weightG)}g, ${d.map((x) => Math.round(x * 10) / 10).join(" × ")} cm` };
}

export function parcelFor(weightG: number, band1kg: ParcelKey = "evri_1kg_standard"): { key: ParcelKey; label: string } {
  const k: ParcelKey = weightG <= 1000 ? band1kg : weightG <= 2000 ? "evri_2kg_small" : weightG <= 5000 ? "evri_5kg" : "evri_15kg";
  return { key: k, label: POSTAGE_KEYS.find(([x]) => x === k)![1] };
}

export type ProfitLine = {
  revenue: number; // what the buyer pays incl. postage
  vat: number;
  fees: number;
  cost: number | null;
  postage: number;
  packaging: number;
  profit: number | null;
  margin: number | null; // profit / revenue, %
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function calcProfit(o: {
  price: number;
  postageCharged: number;
  cost: number | null;
  weightG: number;
  fees: Fees & { vat: number };
  postage: PostageTable;
  /** A chosen band instead of working it out from the weight. */
  parcel?: ParcelKey;
  /** A postage price typed by hand: wins over the bands. */
  postageCost?: number | null;
}): ProfitLine {
  const revenue = o.price + o.postageCharged;
  const vat = o.fees.vat > 0 ? revenue - revenue / (1 + o.fees.vat / 100) : 0;
  const fees = (revenue * (o.fees.fee_pct + o.fees.payment_pct + o.fees.ads_pct)) / 100 + o.fees.fee_fixed;
  const postage = o.postageCost != null ? o.postageCost : o.postage[o.parcel ?? parcelFor(o.weightG, o.postage.band1kg).key];
  const packaging = o.postage.packaging_cost;
  const profit = o.cost == null ? null : revenue - vat - fees - o.cost - postage - packaging;
  return {
    revenue: r2(revenue),
    vat: r2(vat),
    fees: r2(fees),
    cost: o.cost == null ? null : r2(o.cost),
    postage: r2(postage),
    packaging: r2(packaging),
    profit: profit == null ? null : r2(profit),
    margin: profit == null || revenue <= 0 ? null : Math.round((profit / revenue) * 1000) / 10,
  };
}


// ---------- Category fees ----------
// Amazon UK referral fees by category (late 2026, FBM). A guide only: check Seller Central's fee page.
// Other marketplaces use the fee set on each account.

export type Category = { key: string; label: string; amazon: (price: number) => number; note?: string };
const flat = (n: number) => () => n;
export const CATEGORIES: Category[] = [
  { key: "clothing", label: "Clothing and fashion", amazon: (p) => (p <= 15 ? 5 : p <= 20 ? 10 : 15), note: "Amazon clothing: 5% up to £15, 10% £15–£20, 15% above" },
  { key: "shoes", label: "Shoes", amazon: flat(15) },
  { key: "bags", label: "Bags, luggage and accessories", amazon: flat(15) },
  { key: "jewellery", label: "Jewellery", amazon: (p) => (p <= 250 ? 20 : 5) },
  { key: "watches", label: "Watches", amazon: (p) => (p <= 250 ? 15 : 5) },
  { key: "home", label: "Home and kitchen", amazon: flat(15) },
  { key: "toys", label: "Toys and games", amazon: flat(15) },
  { key: "baby", label: "Baby", amazon: (p) => (p <= 10 ? 8 : 15) },
  { key: "beauty", label: "Beauty and health", amazon: (p) => (p <= 10 ? 8 : 15) },
  { key: "sports", label: "Sports and outdoors", amazon: flat(15) },
  { key: "electronics", label: "Electronics", amazon: flat(7) },
  { key: "electronics_acc", label: "Electronics accessories", amazon: (p) => (p <= 100 ? 15 : 8) },
  { key: "pet", label: "Pet supplies", amazon: flat(15) },
  { key: "garden", label: "Garden and DIY", amazon: flat(15) },
  { key: "other", label: "Other", amazon: flat(15) },
];

/** An account's price from your selling price: markup %, then a fixed amount, then the price ending. */
export function markupPrice(base: number, m: { pct?: number; add?: number; ending?: string; addVat?: number }): number {
  let p = base * (1 + (m.pct || 0) / 100) + (m.add || 0);
  // Account set to "prices do not include VAT": VAT goes on top.
  if (m.addVat) p *= 1 + m.addVat / 100;
  if (m.ending) {
    const cents = Number(m.ending);
    const whole = Math.floor(p);
    p = whole + cents >= p - 1e-9 ? whole + cents : whole + 1 + cents;
  }
  return Math.round(p * 100) / 100;
}

/** The item price that gives a target profit (pct of what the buyer pays, or pounds) on one account.
 *  profit = R x k - C, where R = price + postage charged, k = what is left of each pound after VAT and % fees. */
export function priceForTarget(
  target: { pct?: number | null; gbp?: number | null },
  fees: Fees & { vat: number },
  cost: number,
  postAndPack: number,
): number | null {
  const f = (fees.fee_pct + fees.payment_pct + fees.ads_pct) / 100;
  const k = (fees.vat > 0 ? 1 / (1 + fees.vat / 100) : 1) - f;
  const C = fees.fee_fixed + cost + postAndPack;
  let R: number | null = null;
  if (target.pct != null && Number.isFinite(target.pct)) R = k - target.pct / 100 > 0 ? C / (k - target.pct / 100) : null;
  else if (target.gbp != null && Number.isFinite(target.gbp)) R = k > 0 ? (target.gbp + C) / k : null;
  if (R == null) return null;
  return Math.ceil((R - fees.postage_charge) * 100) / 100;
}
