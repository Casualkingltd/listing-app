// Pure profit maths, shared by the server pages and the Profit check calculator in the browser.

export const FEE_KEYS = ["fee_pct", "fee_fixed", "payment_pct", "ads_pct", "postage_charge"] as const;
export type FeeKey = (typeof FEE_KEYS)[number];
export type Fees = Record<FeeKey, number>;

export const POSTAGE_KEYS = [
  ["postage_letter", "Letter (up to 100g)"],
  ["postage_large_letter", "Large letter (up to 750g)"],
  ["postage_small_parcel", "Small parcel (up to 2kg)"],
  ["postage_medium_parcel", "Medium parcel (up to 20kg)"],
  ["postage_large_parcel", "Large parcel"],
  ["packaging_cost", "Packaging per order (bag, label, tape)"],
] as const;
export type PostageKey = (typeof POSTAGE_KEYS)[number][0];
export function parcelFor(weightG: number): { key: PostageKey; label: string } {
  const k: PostageKey = weightG <= 100 ? "postage_letter" : weightG <= 750 ? "postage_large_letter" : weightG <= 2000 ? "postage_small_parcel" : weightG <= 20000 ? "postage_medium_parcel" : "postage_large_parcel";
  return { key: k, label: POSTAGE_KEYS.find(([x]) => x === k)![1].replace(/ \(.*/, "") };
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

export function calcProfit(o: { price: number; postageCharged: number; cost: number | null; weightG: number; fees: Fees & { vat: number }; postage: Record<PostageKey, number> }): ProfitLine {
  const revenue = o.price + o.postageCharged;
  const vat = o.fees.vat > 0 ? revenue - revenue / (1 + o.fees.vat / 100) : 0;
  const fees = (revenue * (o.fees.fee_pct + o.fees.payment_pct + o.fees.ads_pct)) / 100 + o.fees.fee_fixed;
  const postage = o.postage[parcelFor(o.weightG).key];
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
