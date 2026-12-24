import { db, type Account } from "./db";
import { applyPrice, getAccountSettings, getTargetOverrides } from "./accountSettings";
import { marketplaceLabel, shapeOf } from "./channels";
import { getSettings } from "./settings";
import { parcelType, parseJson, type Package } from "./basics";
import { bandFor, biggestType, calcProfit, priceForTarget, parcelFor, parseMax, POSTABLE_MAX, SMALL_MAX, toCm } from "./profitCalc";
export { calcProfit, parcelFor, FEE_KEYS, POSTAGE_KEYS, ROYAL_MAIL_KEYS } from "./profitCalc";
import { FEE_KEYS, PARCEL_KEYS, POSTAGE_KEYS, ROYAL_MAIL_KEYS, type Fees, type FeeKey, type ParcelKey, type PostageKey, type PostageTable, type RoyalMailKey } from "./profitCalc";
export type { Fees, FeeKey, PostageKey, ParcelKey, PostageTable, RoyalMailKey } from "./profitCalc";
export { PARCEL_KEYS } from "./profitCalc";
export type { ProfitLine } from "./profitCalc";

// Profit = what the buyer pays (less VAT, if the account charges VAT)
//          - marketplace and payment fees - advertising
//          - product cost - postage label - packaging.
// Fees are set on each selling account (with typical starting values per marketplace);
// postage costs by parcel size are set once on the Profit page.

/** Typical UK seller fees (late 2026). A starting point only: change them on each account to match your invoices. */
export const FEE_DEFAULTS: Record<string, Fees & { note: string }> = {
  ebay: { fee_pct: 12.8, fee_fixed: 0.3, payment_pct: 0, ads_pct: 0, postage_charge: 0, note: "eBay business seller: final value fee on the total incl. postage, plus 30p per order. Some categories differ." },
  amazon: { fee_pct: 15, fee_fixed: 0, payment_pct: 0, ads_pct: 0, postage_charge: 0, note: "Amazon referral fee. Clothing is 5% up to £15, 10% £15–£20 and 15% above, so set what fits your prices. Add your monthly plan fee spread per order as a fixed fee if you like." },
  etsy: { fee_pct: 6.5, fee_fixed: 0.36, payment_pct: 4, ads_pct: 0, postage_charge: 0, note: "Etsy transaction fee 6.5% + payment processing 4% + 20p, plus the 16p listing fee." },
  tiktok: { fee_pct: 9, fee_fixed: 0, payment_pct: 0, ads_pct: 0, postage_charge: 0, note: "TikTok Shop UK commission. Add affiliate commission under advertising if you use creators." },
  temu: { fee_pct: 0, fee_fixed: 0, payment_pct: 0, ads_pct: 0, postage_charge: 0, note: "The price here is what Temu pays you for the item (its \"base price\"), not what the buyer sees, so there is no commission to take off. Check your first payout and correct this if Temu takes anything." },
  onbuy: { fee_pct: 13.5, fee_fixed: 0, payment_pct: 0, ads_pct: 0, postage_charge: 0, note: "OnBuy commission for clothing, shoes and accessories (at least 25p an item). Electronics are 7%, DIY 12%. OnBuy adds VAT to its fees: if you cannot claim that back, use 16.2%." },
  other: { fee_pct: 0, fee_fixed: 0, payment_pct: 0, ads_pct: 0, postage_charge: 0, note: "Set this marketplace's fees." },
};

// Evri UK Standard delivery, Level 2 (inc. VAT), from Arif's Evri price list.
const POSTAGE_DEFAULTS: Record<PostageKey, number> = {
  evri_postable: 2.63,
  evri_1kg_small: 2.64,
  evri_1kg_standard: 2.69,
  evri_2kg_small: 3.47,
  evri_5kg: 4.34,
  evri_15kg: 5.94,
  packaging_cost: 0.15,
};

// Royal Mail Tracked 48, public online prices from 5 October 2026 (inc. VAT): royalmail.com/sending/uk/tracked-48.
// Tracked 48 has no Letter price, so a Letter goes at the Large Letter one. A business account's own prices are typed over them.
const ROYAL_MAIL_DEFAULTS: Record<RoyalMailKey, number> = {
  rm_letter: 2.9,
  rm_large_letter: 2.9,
  rm_small_parcel: 3.75,
  rm_medium_2kg: 5.7,
  rm_medium_10kg: 7.55,
  rm_medium_20kg: 12.25,
};

export function postageCosts(): PostageTable {
  const keys = [...POSTAGE_KEYS.map(([k]) => k), ...ROYAL_MAIL_KEYS.map(([k]) => k), "postage_band_1kg", "evri_postable_max", "evri_small_max"];
  const rows = db().prepare(`SELECT key, value FROM settings WHERE key IN (${keys.map(() => "?").join(",")})`).all(...keys) as { key: string; value: string }[];
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const defaults = { ...POSTAGE_DEFAULTS, ...ROYAL_MAIL_DEFAULTS };
  const prices = Object.fromEntries(
    [...POSTAGE_KEYS, ...ROYAL_MAIL_KEYS].map(([k]) => [k, m[k] != null && m[k] !== "" ? Number(m[k]) : defaults[k]]),
  ) as Record<PostageKey | RoyalMailKey, number>;
  const band = PARCEL_KEYS.some(([k]) => k === m.postage_band_1kg) ? (m.postage_band_1kg as ParcelKey) : "evri_1kg_standard";
  return { ...prices, band1kg: band, postableMax: parseMax(m.evri_postable_max, POSTABLE_MAX), smallMax: parseMax(m.evri_small_max, SMALL_MAX) };
}

export function savePostageCosts(v: Partial<Record<PostageKey | RoyalMailKey | "postage_band_1kg" | "evri_postable_max" | "evri_small_max", string>>) {
  const st = db().prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
  for (const [k] of [...POSTAGE_KEYS, ...ROYAL_MAIL_KEYS]) if (v[k] != null) st.run(k, String(v[k]).replace(/[^0-9.]/g, ""));
  for (const k of ["evri_postable_max", "evri_small_max"] as const) if (v[k]) st.run(k, parseMax(v[k], k === "evri_small_max" ? SMALL_MAX : POSTABLE_MAX).join("x"));
  if (v.postage_band_1kg && ["evri_postable", "evri_1kg_small", "evri_1kg_standard"].includes(v.postage_band_1kg)) st.run("postage_band_1kg", v.postage_band_1kg);
}

export function feesFor(account: { id: number; channel: string }): Fees & { vat: number; custom: boolean } {
  const s = getAccountSettings(account.id) as Record<string, string | undefined>;
  const base = FEE_DEFAULTS[account.channel] ?? FEE_DEFAULTS[shapeOf(account.channel)] ?? FEE_DEFAULTS.other;
  const num = (k: FeeKey) => (s[k] != null && s[k] !== "" ? Number(s[k]) : base[k]);
  return {
    fee_pct: num("fee_pct"),
    fee_fixed: num("fee_fixed"),
    payment_pct: num("payment_pct"),
    ads_pct: num("ads_pct"),
    postage_charge: num("postage_charge"),
    vat: Number(s.vat_rate) || 0,
    custom: FEE_KEYS.some((k) => s[k] != null && s[k] !== ""),
  };
}

type ProductLite = { id: number; sell_price: number | null; cost_price: number | null; weight_g: number | null; ship_cost?: number | null; package?: string | null };

/** Package size in cm from the product's Shipping & compliance details, if all three are set. */
function packageCm(pkg: string | null | undefined): number[] | null {
  if (!pkg) return null;
  try {
    const p = JSON.parse(pkg) as { l: string; w: string; h: string; unit: string };
    const d = [p.l, p.w, p.h].map(Number);
    return d.every((x) => x > 0) ? d.map((x) => toCm(x, p.unit)) : null;
  } catch {
    return null;
  }
}

/** The Royal Mail parcel type picked for a product, if any. */
export function packageType(pkg: string | null | undefined): string | null {
  return parcelType(parseJson<Package>(pkg)?.type)?.key ?? null;
}

export function activeAccounts() {
  return db().prepare(`SELECT * FROM accounts ORDER BY active DESC, channel, name COLLATE NOCASE`).all() as Account[];
}

/** Profit for one product on every selling account. */
export function productProfit(p: ProductLite, accounts = activeAccounts()) {
  const postage = postageCosts();
  const defW = Number(getSettings().default_weight_g) || 100;
  return accounts.map((a) => {
    const f = feesFor(a);
    const over = getTargetOverrides(p.id, a.id) as { price?: string; target_pct?: string; target_gbp?: string };
    // The price from the account's markup; a price typed for this product on this account wins over it,
    // and a target profit (% or £) wins over both, as it does when the listing is sent.
    const markup = applyPrice(p.sell_price, getAccountSettings(a.id));
    const price = targetPriceFor(p.id, a, p) ?? (over.price ? Number(over.price) : markup);
    // Everything calcProfit needs besides the price, so the browser can work out profit as a price is typed.
    const calc = { postageCharged: f.postage_charge, cost: p.cost_price, weightG: p.weight_g ?? defW, fees: f, postage, postageCost: p.ship_cost ?? null, parcel: bandFor(p.weight_g ?? defW, packageCm(p.package), postage, packageType(p.package)).key };
    return {
      account: a,
      label: `${marketplaceLabel(a.channel)}: ${a.name}`,
      price,
      markup,
      typed: !!over.price,
      mode: (over.target_pct ? "pct" : over.target_gbp ? "gbp" : over.price ? "price" : "markup") as "pct" | "gbp" | "price" | "markup",
      target: over.target_pct || over.target_gbp || "",
      calc,
      line: price == null ? null : calcProfit({ price, ...calc }),
    };
  });
}

// ---------- Sales profit report ----------

export type Period = "day" | "week" | "month";
export type ReportRow = { key: string; label: string; orders: number; units: number; sales: number; vat: number; fees: number; cost: number; postage: number; profit: number; missingCost: number };

const TZ = "Europe/London";
function londonDate(d: Date) {
  const [dd, mm, yy] = d.toLocaleDateString("en-GB", { timeZone: TZ }).split("/");
  return `${yy}-${mm}-${dd}`;
}
function periodKey(day: string, p: Period) {
  if (p === "day") return day;
  if (p === "month") return day.slice(0, 7);
  const d = new Date(`${day}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(d.getTime() - dow * 864e5).toISOString().slice(0, 10);
}
function periodLabel(key: string, p: Period) {
  const fmt = (s: string, o: Intl.DateTimeFormatOptions) => new Date(`${s}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", ...o });
  if (p === "day") return fmt(key, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  if (p === "month") return fmt(`${key}-01`, { month: "long", year: "numeric" });
  const end = new Date(new Date(`${key}T12:00:00Z`).getTime() + 6 * 864e5).toISOString().slice(0, 10);
  return `${fmt(key, { day: "numeric", month: "short" })} – ${fmt(end, { day: "numeric", month: "short", year: "numeric" })}`;
}

const parseOrderDate = (s: string) => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(" ", "T") + "Z");

export function profitReport(opts: { period: Period; from: string; to: string; accountId?: number }) {
  const d = db();
  const postage = postageCosts();
  const defW = Number(getSettings().default_weight_g) || 100;
  // A day either side, then exact London dates below.
  const orders = d
    .prepare(
      `SELECT o.id, o.order_date, o.total, o.account_id, a.channel AS channel, a.name AS account_name FROM orders o LEFT JOIN accounts a ON a.id = o.account_id
       WHERE o.status NOT IN ('cancelled','deleted') AND o.order_date >= date(?, '-1 day') AND o.order_date < date(?, '+2 day') ${opts.accountId ? "AND o.account_id = ?" : ""}`,
    )
    .all(opts.from, opts.to, ...(opts.accountId ? [opts.accountId] : [])) as { id: number; order_date: string; total: number | null; account_id: number | null; channel: string | null; account_name: string | null }[];
  const items = orders.length
    ? (d
        .prepare(
          `SELECT oi.order_id, oi.qty, oi.price, oi.sku, oi.title, oi.product_id,
             COALESCE(oi.unit_cost, p.cost_price, pp.cost_price) AS cost, COALESCE(p.weight_g, pp.weight_g) AS weight_g, COALESCE(p.ship_cost, pp.ship_cost) AS ship_cost, COALESCE(p.package, pp.package) AS package
           FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id LEFT JOIN products pp ON pp.id = p.parent_id
           WHERE oi.order_id IN (${orders.map(() => "?").join(",")})`,
        )
        .all(...orders.map((o) => o.id)) as { order_id: number; qty: number; price: number | null; sku: string | null; title: string | null; product_id: number | null; cost: number | null; weight_g: number | null; ship_cost: number | null; package: string | null }[])
    : [];
  const byOrder = new Map<number, typeof items>();
  for (const i of items) (byOrder.get(i.order_id) ?? byOrder.set(i.order_id, []).get(i.order_id)!).push(i);
  const feeCache = new Map<number, ReturnType<typeof feesFor>>();
  const rows = new Map<string, ReportRow>();
  const byAccount = new Map<string, ReportRow>();
  const missing = new Map<string, { sku: string; title: string; productId: number | null; units: number }>();
  const add = (m: Map<string, ReportRow>, key: string, label: string, v: Omit<ReportRow, "key" | "label">) => {
    const r = m.get(key) ?? { key, label, orders: 0, units: 0, sales: 0, vat: 0, fees: 0, cost: 0, postage: 0, profit: 0, missingCost: 0 };
    for (const k of ["orders", "units", "sales", "vat", "fees", "cost", "postage", "profit", "missingCost"] as const) r[k] += v[k];
    m.set(key, r);
  };
  for (const o of orders) {
    const day = londonDate(parseOrderDate(o.order_date));
    if (day < opts.from || day > opts.to) continue;
    const its = byOrder.get(o.id) ?? [];
    const sales = o.total ?? its.reduce((t, i) => t + (i.price ?? 0) * i.qty, 0);
    const fees = o.account_id ? (feeCache.get(o.account_id) ?? feeCache.set(o.account_id, feesFor({ id: o.account_id, channel: o.channel ?? "other" })).get(o.account_id)!) : { ...FEE_DEFAULTS.other, vat: 0, custom: false };
    const weight = its.reduce((t, i) => t + (i.weight_g ?? defW) * i.qty, 0);
    const vat = fees.vat > 0 ? sales - sales / (1 + fees.vat / 100) : 0;
    const fee = (sales * (fees.fee_pct + fees.payment_pct + fees.ads_pct)) / 100 + fees.fee_fixed;
    let cost = 0;
    let miss = 0;
    for (const i of its) {
      if (i.cost == null) {
        miss += i.qty;
        const k = i.sku || i.title || "?";
        const m = missing.get(k) ?? { sku: i.sku ?? "", title: i.title ?? "", productId: i.product_id, units: 0 };
        m.units += i.qty;
        missing.set(k, m);
      } else cost += i.cost * i.qty;
    }
    // A product's own shipping cost (typed by hand) wins for one-product orders; otherwise the band by weight.
    const own = its.length === 1 && its[0].qty === 1 ? its[0].ship_cost : null;
    // Every item has a Royal Mail parcel type: the biggest one's price for the whole weight. Otherwise Evri's band.
    const rm = biggestType(its.map((i) => packageType(i.package)));
    const one = its.length === 1 && its[0].qty === 1 ? packageCm(its[0].package) : null;
    const post = (own ?? postage[rm ? bandFor(weight, one, postage, rm).key : parcelFor(weight, postage.band1kg).key]) + postage.packaging_cost;
    const v = { orders: 1, units: its.reduce((t, i) => t + i.qty, 0), sales, vat, fees: fee, cost, postage: post, profit: sales - vat - fee - cost - post, missingCost: miss };
    const pk = periodKey(day, opts.period);
    add(rows, pk, periodLabel(pk, opts.period), v);
    add(byAccount, String(o.account_id ?? 0), o.account_id ? `${marketplaceLabel(o.channel ?? "other")}: ${o.account_name}` : "Imported (no account)", v);
  }
  const list = [...rows.values()].sort((a, b) => b.key.localeCompare(a.key));
  const total = list.reduce(
    (t, r) => {
      for (const k of ["orders", "units", "sales", "vat", "fees", "cost", "postage", "profit", "missingCost"] as const) t[k] += r[k];
      return t;
    },
    { key: "total", label: "Total", orders: 0, units: 0, sales: 0, vat: 0, fees: 0, cost: 0, postage: 0, profit: 0, missingCost: 0 } as ReportRow,
  );
  return { rows: list, total, accounts: [...byAccount.values()].sort((a, b) => b.profit - a.profit), missing: [...missing.values()].sort((a, b) => b.units - a.units) };
}

/** Products (not variations' parents) still without a cost price. */
export function productsMissingCost(limit = 200) {
  return db()
    .prepare(
      `SELECT p.id, p.sku, p.title, p.sell_price, p.images, p.supplier_id,
         (SELECT COALESCE(SUM(oi.qty), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.product_id = p.id AND o.status NOT IN ('cancelled','deleted')) AS sold
       FROM products p
       WHERE p.cost_price IS NULL AND NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id)
         AND (p.parent_id IS NULL OR (SELECT cost_price FROM products x WHERE x.id = p.parent_id) IS NULL)
       ORDER BY sold DESC, p.id DESC LIMIT ?`,
    )
    .all(limit) as { id: number; sku: string; title: string | null; sell_price: number | null; images: string; supplier_id: number | null; sold: number }[];
}

/** A channel's price for one SKU from the product's target margin on that channel (saved from Add product).
 *  Uses that SKU's own cost, so each variation gets its own price. Null when no target or no cost. */
export function targetPriceFor(productId: number, account: { id: number; channel: string }, sku: { cost_price: number | null; weight_g: number | null; package?: string | null; ship_cost?: number | null }): number | null {
  const o = getTargetOverrides(productId, account.id) as { target_pct?: string; target_gbp?: string };
  const pct = o.target_pct ? Number(o.target_pct) : null;
  const gbp = o.target_gbp ? Number(o.target_gbp) : null;
  if (pct == null && gbp == null) return null;
  return priceForProfit(account, sku, pct != null ? { pct } : { gbp });
}

/** The price on one account that leaves this profit after cost, fees, VAT, postage and packaging. Null without a cost price. */
export function priceForProfit(account: { id: number; channel: string }, sku: { cost_price: number | null; weight_g: number | null; package?: string | null; ship_cost?: number | null }, target: { pct?: number | null; gbp?: number | null }): number | null {
  if (sku.cost_price == null) return null;
  const postage = postageCosts();
  const w = sku.weight_g ?? (Number(getSettings().default_weight_g) || 100);
  const post = sku.ship_cost ?? postage[bandFor(w, packageCm(sku.package), postage, packageType(sku.package)).key];
  return priceForTarget(target, feesFor(account), sku.cost_price, post + postage.packaging_cost);
}

/**
 * The price one SKU goes to an account at, as publishing works it out: a target margin first, then the price picked
 * for this product on this account (Price and profit: AI price, cheaper or dearer end, or typed), then the SKU's own
 * price with the account's markup. `how` says which.
 */
export function skuPriceOn(productId: number, account: { id: number; channel: string }, sku: { sell_price: number | null; cost_price: number | null; weight_g: number | null; package?: string | null; ship_cost?: number | null }): { price: number | null; how: "target" | "picked" | "markup" } {
  const t = targetPriceFor(productId, account, sku);
  if (t != null) return { price: t, how: "target" };
  const o = getTargetOverrides(productId, account.id) as { price?: string; target_pct?: string; target_gbp?: string };
  if (o.price && !o.target_pct && !o.target_gbp && Number(o.price) > 0) return { price: Number(o.price), how: "picked" };
  return { price: applyPrice(sku.sell_price, getAccountSettings(account.id)), how: "markup" };
}
