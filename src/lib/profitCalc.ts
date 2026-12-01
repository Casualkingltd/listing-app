// Pure profit maths, shared by the server pages and the Profit check calculator in the browser.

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
export type ParcelKey = Exclude<PostageKey, "packaging_cost">;
export const PARCEL_KEYS = POSTAGE_KEYS.filter(([k]) => k !== "packaging_cost") as unknown as [ParcelKey, string][];
/** Postage prices, plus which band to use for parcels up to 1kg (they share a weight, so size decides). */
export type PostageTable = Record<PostageKey, number> & { band1kg: ParcelKey };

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
