import { db, type Account } from "./db";
import { accountSku, applyPrice, getAccountSettings, getTargetOverrides } from "./accountSettings";
import { feesFor, packageType, postageCosts, targetPriceFor } from "./profit";
import { bandFor, calcProfit } from "./profitCalc";
import { getSettings, ukNow } from "./settings";
import { marketplaceLabel } from "./channels";
import { listVariants } from "./variants";
import { log, appUrl } from "./connectors/common";
import { ebayCanManageOffers, ebayEndPromotion, ebaySavePromotion, type EbayPromo } from "./connectors/ebay";

// Multi-buy offers ("Save 5% on any 2, 10% on any 3, 15% on any 4, buy 6 save 20%") on every channel.
// eBay: ListFlow keeps the discounts in eBay's Discounts Manager itself (volume pricing + an order discount).
// Amazon and TikTok Shop: their APIs cannot create these offers, so the page gives the steps and the SKU list.

export type Tier = { qty: number; pct: number };
export type OffersConfig = {
  on: boolean;
  tiers: Tier[];
  /** eBay: "all" = every fixed-price listing in the shop (new ones join by themselves); "listflow" = only listings ListFlow published. */
  ebayScope: "all" | "listflow";
  /** Lowest profit margin (%) a tier may leave, when the product has no target margin of its own. */
  minMargin: number;
  /** Leave products out of the offers when a tier would take them below their margin (ListFlow listings only). */
  skipLow: boolean;
  /** Accounts switched off (by ID). Every account is on unless listed here. */
  off: number[];
};

export const DEFAULT_TIERS: Tier[] = [
  { qty: 2, pct: 5 },
  { qty: 3, pct: 10 },
  { qty: 4, pct: 15 },
  { qty: 6, pct: 20 },
];

const DEFAULTS: OffersConfig = { on: false, tiers: DEFAULT_TIERS, ebayScope: "all", minMargin: 10, skipLow: true, off: [] };

function readJson<T>(key: string, fallback: T): T {
  const r = db().prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as { value: string } | undefined;
  try {
    return r?.value ? { ...fallback, ...JSON.parse(r.value) } : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key: string, v: unknown) {
  db().prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, JSON.stringify(v));
}

export function getOffers(): OffersConfig {
  const c = readJson<OffersConfig>("offers", DEFAULTS);
  return { ...c, tiers: cleanTiers(c.tiers) };
}
export function saveOffers(c: OffersConfig) {
  writeJson("offers", { ...c, tiers: cleanTiers(c.tiers) });
}

/** Tiers sorted by quantity, one per quantity, 2 items or more, 1–80% off. */
export function cleanTiers(tiers: Tier[]): Tier[] {
  const m = new Map<number, number>();
  for (const t of tiers ?? []) {
    const qty = Math.round(Number(t.qty));
    const pct = Math.round(Number(t.pct) * 10) / 10;
    if (qty >= 2 && qty <= 50 && pct > 0 && pct <= 80) m.set(qty, pct);
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([qty, pct]) => ({ qty, pct }));
}

/** Checks a set of tiers: each bigger quantity must give a bigger discount. */
export function tierProblems(tiers: Tier[]): string[] {
  const out: string[] = [];
  for (let i = 1; i < tiers.length; i++) {
    if (tiers[i].pct <= tiers[i - 1].pct) out.push(`Buying ${tiers[i].qty} should save more than buying ${tiers[i - 1].qty}.`);
  }
  return out;
}

/** The words buyers see, e.g. "Save 5% on any 2". */
export function tierText(t: Tier) {
  return `Save ${t.pct}% on any ${t.qty}`;
}

// ---------- eBay's version of the tiers ----------

/** eBay's multi-buy (volume pricing) has tiers for exactly 2, 3 and 4+ items; bigger tiers become an order discount. */
export function ebayPlan(tiers: Tier[]) {
  const pctAt = (q: number) => Math.max(0, ...tiers.filter((t) => t.qty <= q).map((t) => t.pct));
  const p2 = pctAt(2);
  const p3 = pctAt(3);
  const p4 = pctAt(4);
  const notes: string[] = [];
  let volume: { minQuantity: number; pct: number }[] | null = null;
  if (p2 < 5) notes.push("eBay's multi-buy needs at least 5% off for 2 items, so it is not set on eBay.");
  else if (p3 <= p2) notes.push("eBay's multi-buy needs a bigger discount for 3 items than for 2, so it is not set on eBay.");
  else {
    volume = [{ minQuantity: 1, pct: 0 }, { minQuantity: 2, pct: p2 }, { minQuantity: 3, pct: p3 }];
    if (p4 > p3) volume.push({ minQuantity: 4, pct: p4 });
  }
  const top = volume ? volume[volume.length - 1].pct : 0;
  const big = tiers.filter((t) => t.qty >= 5 && t.pct > top).map((t) => ({ minQuantity: t.qty, pct: t.pct }));
  if (tiers.some((t) => t.qty >= 5)) {
    notes.push(
      big.length
        ? `${big.map((b) => `Buy ${b.minQuantity}, save ${b.pct}%`).join("; ")} goes on eBay as an order discount (any items in the offer). eBay gives the buyer the better of the two, never both.`
        : "Tiers of 5 items or more are not bigger than the 4-item discount, so eBay does not need them.",
    );
  }
  return { volume, big, notes };
}

// ---------- Profit check ----------

export type MarginRow = {
  productId: number;
  sku: string;
  title: string;
  accountId: number;
  account: string;
  price: number | null;
  floor: number;
  tiers: { qty: number; pct: number; margin: number | null; profit: number | null }[];
  /** Lowest margin over the tiers (null when no cost price). */
  worst: number | null;
  low: boolean;
};

type Listed = { product_id: number; sku: string; title: string | null; sell_price: number | null; cost_price: number | null; weight_g: number | null; ship_cost: number | null; package: string | null; external_id: string | null; sku_prefix: string | null };

function listedOn(accountId: number): Listed[] {
  return db()
    .prepare(
      `SELECT t.product_id, t.external_id, t.sku_prefix, p.sku, p.title, p.sell_price, p.weight_g, p.ship_cost, p.package,
         COALESCE(p.cost_price, (SELECT MAX(c.cost_price) FROM products c WHERE c.parent_id = p.id)) AS cost_price
       FROM listing_targets t JOIN products p ON p.id = t.product_id
       WHERE t.account_id = ? AND t.status = 'listed' AND p.parent_id IS NULL ORDER BY p.sku`,
    )
    .all(accountId) as Listed[];
}

export function marginsFor(a: Account, cfg = getOffers()): MarginRow[] {
  const postage = postageCosts();
  const f = feesFor(a);
  const defW = Number(getSettings().default_weight_g) || 100;
  const acc = getAccountSettings(a.id);
  return listedOn(a.id).map((p) => {
    const over = getTargetOverrides(p.product_id, a.id) as { price?: string; target_pct?: string };
    const price =
      targetPriceFor(p.product_id, a, { cost_price: p.cost_price, weight_g: p.weight_g, package: p.package, ship_cost: p.ship_cost }) ??
      (over.price ? Number(over.price) : applyPrice(p.sell_price, acc));
    const floor = over.target_pct ? Number(over.target_pct) : cfg.minMargin;
    const w = p.weight_g ?? defW;
    const tiers = cfg.tiers.map((t) => {
      if (price == null) return { ...t, margin: null, profit: null };
      const line = calcProfit({
        price: t.qty * price * (1 - t.pct / 100),
        postageCharged: f.postage_charge,
        cost: p.cost_price == null ? null : t.qty * p.cost_price,
        weightG: t.qty * w,
        fees: f,
        postage,
        parcel: bandFor(t.qty * w, null, postage, packageType(p.package)).key,
      });
      return { ...t, margin: line.margin, profit: line.profit };
    });
    const ms = tiers.map((t) => t.margin).filter((m): m is number => m != null);
    const worst = ms.length === tiers.length && ms.length ? Math.min(...ms) : null;
    return {
      productId: p.product_id,
      sku: p.sku,
      title: p.title ?? "",
      accountId: a.id,
      account: `${marketplaceLabel(a.channel)}: ${a.name}`,
      price,
      floor,
      tiers,
      worst,
      low: worst != null && worst < floor,
    };
  });
}

// ---------- Accounts ----------

export function offerAccounts(): Account[] {
  return db().prepare(`SELECT * FROM accounts WHERE active = 1 AND channel IN ('ebay','amazon','tiktok') ORDER BY channel, name COLLATE NOCASE`).all() as Account[];
}

/** SKUs (with the account's prefix, variations too) of the products in the offer on one account. */
export function offerSkus(a: Account, cfg = getOffers()) {
  const low = new Set(cfg.skipLow ? marginsFor(a, cfg).filter((r) => r.low).map((r) => r.productId) : []);
  const prefix = (p: Listed) => p.sku_prefix ?? getAccountSettings(a.id).sku_prefix ?? "";
  return listedOn(a.id)
    .filter((p) => !low.has(p.product_id))
    .flatMap((p) => {
      const kids = listVariants(p.product_id);
      return kids.length ? kids.map((k) => accountSku(k.sku, prefix(p))) : [accountSku(p.sku, prefix(p))];
    });
}

// ---------- Keeping eBay's discounts in step ----------

export type OfferState = { volumeIds: string[]; orderIds: string[]; sig?: string; checked?: string; error?: string | null; ok_at?: string | null; listings?: number };

export function offerStates(): Record<string, OfferState> {
  return readJson<Record<string, OfferState>>("offers_state", {});
}
function saveState(id: number, st: OfferState) {
  const all = offerStates();
  all[String(id)] = st;
  writeJson("offers_state", all);
}

const chunk = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

function photoFor(accountId: number): string | null {
  const r = db()
    .prepare(`SELECT p.images FROM listing_targets t JOIN products p ON p.id = t.product_id WHERE t.account_id = ? AND t.status = 'listed' AND p.images != '[]' ORDER BY t.published_at DESC LIMIT 1`)
    .get(accountId) as { images: string } | undefined;
  try {
    const first = (JSON.parse(r?.images ?? "[]") as string[])[0];
    return first ? `${appUrl()}/files/ebay/${encodeURIComponent(first)}` : null;
  } catch {
    return null;
  }
}

/** The discounts one eBay account should have now. */
function ebayWanted(a: Account, cfg: OffersConfig): EbayPromo[] {
  const plan = ebayPlan(cfg.tiers);
  let groups: (string[] | null)[] = [null];
  if (cfg.ebayScope === "listflow") {
    const low = new Set(cfg.skipLow ? marginsFor(a, cfg).filter((r) => r.low).map((r) => r.productId) : []);
    const ids = listedOn(a.id).filter((p) => p.external_id && !low.has(p.product_id)).map((p) => p.external_id!);
    // eBay takes up to 500 listings in one discount.
    groups = chunk([...new Set(ids)], 500);
  }
  const out: EbayPromo[] = [];
  const n = (base: string, i: number) => (groups.length > 1 ? `${base} (${i + 1})` : base);
  groups.forEach((ids, i) => {
    if (plan.volume) out.push({ kind: "VOLUME_DISCOUNT", name: n("ListFlow multi-buy", i), listingIds: ids, rules: plan.volume });
    if (plan.big.length) {
      const b = plan.big[0];
      out.push({ kind: "ORDER_DISCOUNT", name: n("ListFlow buy more save more", i), description: `Buy ${b.minQuantity}, save ${b.pct}%`, listingIds: ids, rules: plan.big });
    }
  });
  return out;
}

/** Brings one eBay account's discounts in line with the settings. Only calls eBay when something changed,
 *  or once a day to keep the end date a year ahead. */
export async function syncEbayOffers(a: Account, force = false): Promise<OfferState> {
  const cfg = getOffers();
  const saved: Partial<OfferState> = offerStates()[String(a.id)] ?? {};
  const st: OfferState = { ...saved, volumeIds: saved.volumeIds ?? [], orderIds: saved.orderIds ?? [] };
  const today = ukNow().date;
  const live = cfg.on && !cfg.off.includes(a.id) && cfg.tiers.length > 0;
  const wanted = live ? ebayWanted(a, cfg) : [];
  const sig = JSON.stringify(wanted.map((w) => ({ ...w, imageUrl: undefined })));
  if (!force && st.sig === sig && st.checked === today && !st.error) return st;
  if (!live && !st.volumeIds.length && !st.orderIds.length) {
    const next = { ...st, sig, checked: today, error: null };
    saveState(a.id, next);
    return next;
  }
  if (!ebayCanManageOffers(a.id)) {
    const next = { ...st, error: "Press Connect again on this eBay account (Settings → Channels and integration) so ListFlow may manage its discounts." };
    saveState(a.id, next);
    return next;
  }
  try {
    const image = wanted.some((w) => w.kind === "ORDER_DISCOUNT") ? photoFor(a.id) : null;
    const vol = wanted.filter((w) => w.kind === "VOLUME_DISCOUNT");
    const ord = wanted.filter((w) => w.kind === "ORDER_DISCOUNT");
    const volumeIds: string[] = [];
    for (let i = 0; i < vol.length; i++) volumeIds.push(await ebaySavePromotion(a.id, vol[i], st.volumeIds[i]));
    const orderIds: string[] = [];
    for (let i = 0; i < ord.length; i++) orderIds.push(await ebaySavePromotion(a.id, { ...ord[i], imageUrl: image }, st.orderIds[i]));
    // Discounts no longer needed (offers off, fewer listing groups, tier removed).
    for (const id of [...st.volumeIds.slice(vol.length), ...st.orderIds.slice(ord.length)]) await ebayEndPromotion(a.id, id).catch(() => {});
    const listings = cfg.ebayScope === "listflow" ? new Set(wanted.flatMap((w) => w.listingIds ?? [])).size : undefined;
    const next: OfferState = { volumeIds, orderIds, sig, checked: today, error: null, ok_at: new Date().toISOString(), listings };
    saveState(a.id, next);
    if (st.sig !== sig) log(a.id, "offers", live ? `Multi-buy offers updated on eBay (${wanted.length} discount${wanted.length === 1 ? "" : "s"})` : "Multi-buy offers stopped on eBay");
    return next;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const next = { ...st, error: msg };
    saveState(a.id, next);
    log(a.id, "offers", `Multi-buy offers: ${msg}`, false);
    return next;
  }
}

/** Every connected eBay account. */
export async function syncAllOffers(force = false) {
  const accounts = db().prepare(`SELECT * FROM accounts WHERE channel = 'ebay' AND connected = 1 AND active = 1`).all() as Account[];
  for (const a of accounts) await syncEbayOffers(a, force);
}

const g = globalThis as unknown as { __offersAt?: number };
/** From the scheduler: every 10 minutes, so newly published listings join the offer (ListFlow-listings mode). */
export async function offersTick() {
  if (g.__offersAt && Date.now() - g.__offersAt < 10 * 60_000) return;
  g.__offersAt = Date.now();
  await syncAllOffers();
}
