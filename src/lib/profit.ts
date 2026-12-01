import { db, type Account } from "./db";
import { applyPrice, getAccountSettings, getTargetOverrides } from "./accountSettings";
import { marketplaceLabel, shapeOf } from "./channels";
import { getSettings } from "./settings";

// Profit = what the buyer pays (less VAT, if the account charges VAT)
//          - marketplace and payment fees - advertising
//          - product cost - postage label - packaging.
// Fees are set on each selling account (with typical starting values per marketplace);
// postage costs by parcel size are set once on the Profit page.

export const FEE_KEYS = ["fee_pct", "fee_fixed", "payment_pct", "ads_pct", "postage_charge"] as const;
export type FeeKey = (typeof FEE_KEYS)[number];
export type Fees = Record<FeeKey, number>;

/** Typical UK seller fees (late 2026). A starting point only: change them on each account to match your invoices. */
export const FEE_DEFAULTS: Record<string, Fees & { note: string }> = {
  ebay: { fee_pct: 12.8, fee_fixed: 0.3, payment_pct: 0, ads_pct: 0, postage_charge: 0, note: "eBay business seller: final value fee on the total incl. postage, plus 30p per order. Some categories differ." },
  amazon: { fee_pct: 15, fee_fixed: 0, payment_pct: 0, ads_pct: 0, postage_charge: 0, note: "Amazon referral fee. Clothing is 5% up to £15, 10% £15–£20 and 15% above, so set what fits your prices. Add your monthly plan fee spread per order as a fixed fee if you like." },
  etsy: { fee_pct: 6.5, fee_fixed: 0.36, payment_pct: 4, ads_pct: 0, postage_charge: 0, note: "Etsy transaction fee 6.5% + payment processing 4% + 20p, plus the 16p listing fee." },
  tiktok: { fee_pct: 9, fee_fixed: 0, payment_pct: 0, ads_pct: 0, postage_charge: 0, note: "TikTok Shop UK commission. Add affiliate commission under advertising if you use creators." },
  other: { fee_pct: 0, fee_fixed: 0, payment_pct: 0, ads_pct: 0, postage_charge: 0, note: "Set this marketplace's fees." },
};

export const POSTAGE_KEYS = [
  ["postage_letter", "Letter (up to 100g)"],
  ["postage_large_letter", "Large letter (up to 750g)"],
  ["postage_small_parcel", "Small parcel (up to 2kg)"],
  ["postage_medium_parcel", "Medium parcel (up to 20kg)"],
  ["postage_large_parcel", "Large parcel"],
  ["packaging_cost", "Packaging per order (bag, label, tape)"],
] as const;
export type PostageKey = (typeof POSTAGE_KEYS)[number][0];
const POSTAGE_DEFAULTS: Record<PostageKey, number> = {
  postage_letter: 0.85,
  postage_large_letter: 1.55,
  postage_small_parcel: 2.99,
  postage_medium_parcel: 4.99,
  postage_large_parcel: 9.99,
  packaging_cost: 0.15,
};

export function postageCosts(): Record<PostageKey, number> {
  const rows = db().prepare(`SELECT key, value FROM settings WHERE key LIKE 'postage_%' OR key = 'packaging_cost'`).all() as { key: string; value: string }[];
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return Object.fromEntries(POSTAGE_KEYS.map(([k]) => [k, m[k] != null && m[k] !== "" ? Number(m[k]) : POSTAGE_DEFAULTS[k]])) as Record<PostageKey, number>;
}

export function savePostageCosts(v: Partial<Record<PostageKey, string>>) {
  const st = db().prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
  for (const [k] of POSTAGE_KEYS) if (v[k] != null) st.run(k, String(v[k]).replace(/[^0-9.]/g, ""));
}

export function parcelFor(weightG: number): { key: PostageKey; label: string } {
  const k: PostageKey = weightG <= 100 ? "postage_letter" : weightG <= 750 ? "postage_large_letter" : weightG <= 2000 ? "postage_small_parcel" : weightG <= 20000 ? "postage_medium_parcel" : "postage_large_parcel";
  return { key: k, label: POSTAGE_KEYS.find(([x]) => x === k)![1].replace(/ \(.*/, "") };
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

type ProductLite = { id: number; sell_price: number | null; cost_price: number | null; weight_g: number | null };

export function activeAccounts() {
  return db().prepare(`SELECT * FROM accounts ORDER BY active DESC, channel, name COLLATE NOCASE`).all() as Account[];
}

/** Profit for one product on every selling account. */
export function productProfit(p: ProductLite, accounts = activeAccounts()) {
  const postage = postageCosts();
  const defW = Number(getSettings().default_weight_g) || 100;
  return accounts.map((a) => {
    const f = feesFor(a);
    const over = getTargetOverrides(p.id, a.id) as { price?: string };
    const price = over.price ? Number(over.price) : applyPrice(p.sell_price, getAccountSettings(a.id));
    return {
      account: a,
      label: `${marketplaceLabel(a.channel)}: ${a.name}`,
      price,
      line: price == null ? null : calcProfit({ price, postageCharged: f.postage_charge, cost: p.cost_price, weightG: p.weight_g ?? defW, fees: f, postage }),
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
             COALESCE(oi.unit_cost, p.cost_price, pp.cost_price) AS cost, COALESCE(p.weight_g, pp.weight_g) AS weight_g
           FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id LEFT JOIN products pp ON pp.id = p.parent_id
           WHERE oi.order_id IN (${orders.map(() => "?").join(",")})`,
        )
        .all(...orders.map((o) => o.id)) as { order_id: number; qty: number; price: number | null; sku: string | null; title: string | null; product_id: number | null; cost: number | null; weight_g: number | null }[])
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
    const post = postage[parcelFor(weight).key] + postage.packaging_cost;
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
