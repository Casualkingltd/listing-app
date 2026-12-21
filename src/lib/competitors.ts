import * as cheerio from "cheerio";
import { db } from "./db";
import { get } from "./watch";
import { applyPrice as withAccountSettings, getAccountSettings, getTargetOverrides, setTypedPrice, typedPrice } from "./accountSettings";
import { feesFor, priceForProfit, targetPriceFor } from "./profit";
import { getSettings } from "./settings";
import { marketplaceLabel } from "./channels";

// Price check (automatic repricing). Each product has a rule: the lowest price you will go to
// (never below it), an optional highest price, how much to beat the cheapest by and how often to look.
// Each selling account it is on gets its own price: the cheapest competitor on THAT marketplace
// (your competitor links for it, links to any other website, and the AI's own market check for that
// marketplace) minus the "beat by", held between the lowest and highest price. An account can have
// its own lowest and highest price, or be left out. In auto mode the new price is sent to that account only.

export type Rule = {
  product_id: number;
  mode: "auto" | "suggest" | "off";
  floor_price: number | null;
  ceiling_price: number | null;
  beat_by: number;
  beat_unit: "gbp" | "pct";
  match_postage: number;
  every_hours: number;
  use_ai: number;
  ai_every_hours: number;
  ai_checked_at: string | null;
  market: string | null;
  last_run: string | null;
  last_note: string | null;
};
export type Competitor = { id: number; product_id: number; url: string; label: string | null; price: number | null; postage: number | null; manual: number; active: number; checked_at: string | null; error: string | null; marketplace: string | null };
/** What the AI found the item sells for on one marketplace. */
export type MarketEntry = { low: number | null; middle: number | null; high: number | null; count: number | null; from: "ebay" | "ai"; why: string; sources: string[]; at: string };
export type AccountPrice = {
  account_id: number;
  name: string;
  channel: string;
  connected: number;
  status: string;
  enabled: number;
  floor_price: number | null;
  ceiling_price: number | null;
  /** The price ListFlow set on this account (null: the normal price is used). */
  price: number | null;
  target: number | null;
  note: string | null;
  changed_at: string | null;
  /** The price this account gets without the price check. */
  base_price: number | null;
  /** The price that leaves your minimum profit (Price check settings, £2 by default) after every cost on this account. */
  profit_floor: number | null;
};
export type Watched = Rule & {
  sku: string;
  title: string | null;
  sell_price: number | null;
  cost_price: number | null;
  parent_id: number | null;
  competitors: Competitor[];
  accounts: AccountPrice[];
  marketData: Record<string, MarketEntry>;
};
export type Cheapest = { label: string; total: number; url: string | null; ai: boolean };

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Price check settings: the lowest profit it goes down to (£ after every cost) and how far under the cheapest competitor. */
export function repriceSettings() {
  const s = getSettings();
  const n = (v: string, d: number) => (v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);
  return { minProfit: n(s.reprice_min_profit, 2), beatBy: n(s.reprice_beat_by, 0.05) };
}

/** The cost, weight and size used for the profit floor: a product with variations uses its dearest variation, so none sells below the profit. */
function costBasis(productId: number) {
  const p = db().prepare(`SELECT cost_price, weight_g, package, ship_cost FROM products WHERE id = ?`).get(productId) as { cost_price: number | null; weight_g: number | null; package: string | null; ship_cost: number | null } | undefined;
  if (!p) return null;
  const kids = db().prepare(`SELECT MAX(cost_price) AS cost, MAX(weight_g) AS w FROM products WHERE parent_id = ?`).get(productId) as { cost: number | null; w: number | null };
  return { cost_price: kids.cost ?? p.cost_price, weight_g: kids.w ?? p.weight_g, package: p.package, ship_cost: p.ship_cost };
}

/** Which marketplace a competitor link is on, from its web address (null: another website). */
export function marketplaceOf(url: string): string | null {
  let h = "";
  try {
    h = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (/(^|\.)ebay\./.test(h)) return "ebay";
  if (/(^|\.)amazon\.|(^|\.)amzn\./.test(h)) return "amazon";
  if (/(^|\.)etsy\.com$/.test(h)) return "etsy";
  if (/(^|\.)tiktok\.com$/.test(h)) return "tiktok";
  if (/(^|\.)onbuy\.com$/.test(h)) return "onbuy";
  if (/(^|\.)temu\.com$/.test(h)) return "temu";
  return null;
}

/** The product a rule belongs to: a variation's rule is its parent's, as variations share one price on each account. */
export function listingIdOf(productId: number): number {
  const p = db().prepare(`SELECT parent_id FROM products WHERE id = ?`).get(productId) as { parent_id: number | null } | undefined;
  return p?.parent_id ?? productId;
}

function basePrice(p: { id: number; sell_price: number | null; cost_price: number | null; weight_g: number | null; package: string | null; ship_cost: number | null }, a: { id: number; channel: string }) {
  const over = getTargetOverrides(p.id, a.id) as { price?: string; target_pct?: string; target_gbp?: string };
  const t = targetPriceFor(p.id, a, { cost_price: p.cost_price, weight_g: p.weight_g, package: p.package, ship_cost: p.ship_cost });
  if (t != null) return t;
  if (over.price && Number(over.price) > 0) return Number(over.price);
  return withAccountSettings(p.sell_price, { ...getAccountSettings(a.id), ...over });
}

export function listAccountPrices(productId: number): AccountPrice[] {
  const p = db().prepare(`SELECT id, sell_price, cost_price, weight_g, package, ship_cost FROM products WHERE id = ?`).get(productId) as Parameters<typeof basePrice>[0] | undefined;
  if (!p) return [];
  const rows = db()
    .prepare(
      `SELECT a.id AS account_id, a.name, a.channel, a.connected, t.status,
              COALESCE(r.enabled, 1) AS enabled, r.floor_price, r.ceiling_price, r.price, r.target, r.note, r.changed_at
       FROM listing_targets t JOIN accounts a ON a.id = t.account_id
       LEFT JOIN price_rule_accounts r ON r.product_id = t.product_id AND r.account_id = t.account_id
       WHERE t.product_id = ? AND a.active = 1
       ORDER BY a.channel, a.name COLLATE NOCASE`,
    )
    .all(productId) as Omit<AccountPrice, "base_price">[];
  const basis = costBasis(productId);
  const { minProfit } = repriceSettings();
  return rows.map((r) => ({
    ...r,
    base_price: basePrice(p, { id: r.account_id, channel: r.channel }),
    profit_floor: basis ? priceForProfit({ id: r.account_id, channel: r.channel }, basis, { gbp: minProfit }) : null,
  }));
}

function parseMarket(s: string | null): Record<string, MarketEntry> {
  try {
    return s ? JSON.parse(s) : {};
  } catch {
    return {};
  }
}

export function listWatched(): Watched[] {
  const rules = db()
    .prepare(`SELECT r.*, p.sku, p.title, p.sell_price, p.cost_price, p.parent_id FROM price_rules r JOIN products p ON p.id = r.product_id ORDER BY p.sku`)
    .all() as (Rule & { sku: string; title: string | null; sell_price: number | null; cost_price: number | null; parent_id: number | null })[];
  return rules.map((r) => ({ ...r, competitors: listCompetitors(r.product_id), accounts: listAccountPrices(r.product_id), marketData: parseMarket(r.market) }));
}

export function getWatched(productId: number): Watched | null {
  const r = db()
    .prepare(`SELECT r.*, p.sku, p.title, p.sell_price, p.cost_price, p.parent_id FROM price_rules r JOIN products p ON p.id = r.product_id WHERE r.product_id = ?`)
    .get(productId) as (Rule & { sku: string; title: string | null; sell_price: number | null; cost_price: number | null; parent_id: number | null }) | undefined;
  return r ? { ...r, competitors: listCompetitors(r.product_id), accounts: listAccountPrices(r.product_id), marketData: parseMarket(r.market) } : null;
}

export function listCompetitors(productId: number): Competitor[] {
  return db().prepare(`SELECT * FROM competitors WHERE product_id = ? ORDER BY id`).all(productId) as Competitor[];
}

export function priceLog(productId: number, limit = 60) {
  return db()
    .prepare(`SELECT l.*, c.label, c.url, a.name AS account_name FROM price_log l LEFT JOIN competitors c ON c.id = l.competitor_id LEFT JOIN accounts a ON a.id = l.account_id WHERE l.product_id = ? ORDER BY l.id DESC LIMIT ?`)
    .all(productId, limit) as {
    id: number; kind: string; old_price: number | null; new_price: number | null; note: string | null; at: string; label: string | null; url: string | null; account_name: string | null;
  }[];
}

/** Starts watching a product (a variation's SKU watches its parent), automatic and on. Returns the product the rule is on. */
export function watchSku(productId: number): number {
  const id = listingIdOf(productId);
  db().prepare(`INSERT OR IGNORE INTO price_rules (product_id, mode, beat_by, beat_unit) VALUES (?, 'auto', ?, 'gbp')`).run(id, repriceSettings().beatBy);
  db().prepare(`UPDATE price_rules SET mode = 'auto' WHERE product_id = ? AND mode = 'off'`).run(id);
  return id;
}

/** The price check is always on: every product live or chosen on a selling account is watched, automatically. */
export function watchEverything() {
  db()
    .prepare(
      `INSERT OR IGNORE INTO price_rules (product_id, mode, beat_by, beat_unit)
       SELECT DISTINCT t.product_id, 'auto', ?, 'gbp' FROM listing_targets t JOIN products p ON p.id = t.product_id JOIN accounts a ON a.id = t.account_id
       WHERE p.parent_id IS NULL AND a.active = 1 AND t.status IN ('listed', 'selected', 'error')`,
    )
    .run(repriceSettings().beatBy);
}

/** Turns the price check off for one product (it stays off; Turn on starts it again). Every account goes back to its normal price at the next publish. */
export function unwatchSku(productId: number) {
  db().prepare(`UPDATE price_rule_accounts SET price = NULL, target = NULL, note = NULL WHERE product_id = ?`).run(productId);
  db().prepare(`UPDATE price_rules SET mode = 'off' WHERE product_id = ?`).run(productId);
}

/** Price check settings for every product: minimum profit and beat-by (both in £). */
export function saveRepriceSettings(minProfit: number, beatBy: number) {
  if (!(minProfit >= 0) || !(beatBy >= 0)) throw new Error("Type amounts of £0 or more.");
  const set = db().prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
  set.run("reprice_min_profit", String(r2(minProfit)));
  set.run("reprice_beat_by", String(r2(beatBy)));
  db().prepare(`UPDATE price_rules SET beat_by = ?, beat_unit = 'gbp'`).run(r2(beatBy));
}

export function saveRule(
  productId: number,
  r: { mode: string; floor: number | null; ceiling: number | null; beatBy: number; beatUnit: string; matchPostage: boolean; everyHours: number; useAi: boolean; aiEveryHours: number },
) {
  if (r.floor != null && r.floor <= 0) throw new Error("The lowest price must be more than £0.");
  if (r.mode === "auto" && r.floor == null && listAccountPrices(productId).some((a) => a.enabled && a.floor_price == null && a.profit_floor == null))
    throw new Error("Add the cost price (for the £ profit floor) or type a lowest price before turning on automatic changes.");
  if (r.floor != null && r.ceiling != null && r.ceiling < r.floor) throw new Error("The highest price cannot be below the lowest price.");
  db()
    .prepare(`UPDATE price_rules SET mode = ?, floor_price = ?, ceiling_price = ?, beat_by = ?, beat_unit = ?, match_postage = ?, every_hours = ?, use_ai = ?, ai_every_hours = ? WHERE product_id = ?`)
    .run(
      r.mode === "auto" ? "auto" : "suggest", r.floor, r.ceiling, Math.max(0, r.beatBy), r.beatUnit === "pct" ? "pct" : "gbp", r.matchPostage ? 1 : 0,
      Math.max(1, Math.min(48, r.everyHours)), r.useAi ? 1 : 0, Math.max(6, Math.min(168, r.aiEveryHours)), productId,
    );
}

/** Just the lowest price (Home → Price check). */
export function setFloor(productId: number, floor: number | null) {
  if (floor == null) {
    db().prepare(`UPDATE price_rules SET floor_price = NULL WHERE product_id = ?`).run(productId);
    return;
  }
  if (!(floor > 0)) throw new Error("Type the lowest price you will sell at, or leave it blank for the profit floor.");
  const r = db().prepare(`SELECT ceiling_price FROM price_rules WHERE product_id = ?`).get(productId) as { ceiling_price: number | null } | undefined;
  if (r?.ceiling_price != null && r.ceiling_price < floor) throw new Error("That is above your highest price.");
  db().prepare(`UPDATE price_rules SET floor_price = ? WHERE product_id = ?`).run(r2(floor), productId);
}

/** One account's own settings: included or not, and its own lowest and highest price (blank: the product's). */
export function saveAccountRule(productId: number, accountId: number, r: { enabled: boolean; floor: number | null; ceiling: number | null }) {
  if (r.floor != null && r.ceiling != null && r.ceiling < r.floor) throw new Error("The highest price cannot be below the lowest price.");
  db()
    .prepare(
      `INSERT INTO price_rule_accounts (product_id, account_id, enabled, floor_price, ceiling_price) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(product_id, account_id) DO UPDATE SET enabled = excluded.enabled, floor_price = excluded.floor_price, ceiling_price = excluded.ceiling_price`,
    )
    .run(productId, accountId, r.enabled ? 1 : 0, r.floor, r.ceiling);
  // Left out: that account goes back to its normal price.
  if (!r.enabled) db().prepare(`UPDATE price_rule_accounts SET price = NULL, target = NULL, note = NULL WHERE product_id = ? AND account_id = ?`).run(productId, accountId);
}

export function addCompetitor(productId: number, url: string, label: string | null, marketplace?: string | null) {
  const u = new URL(url.trim());
  if (!/^https?:$/.test(u.protocol)) throw new Error("Use a web link starting with https://");
  if (db().prepare(`SELECT 1 FROM competitors WHERE product_id = ? AND url = ?`).get(productId, u.toString())) throw new Error("That link is already on the list.");
  const mk = marketplace === undefined || marketplace === "auto" ? marketplaceOf(u.toString()) : marketplace || null;
  return Number(db().prepare(`INSERT INTO competitors (product_id, url, label, marketplace) VALUES (?, ?, ?, ?)`).run(productId, u.toString(), label || u.hostname.replace(/^www\./, ""), mk).lastInsertRowid);
}

export function setCompetitorMarketplace(id: number, marketplace: string | null) {
  db().prepare(`UPDATE competitors SET marketplace = ? WHERE id = ?`).run(marketplace || null, id);
}

export function removeCompetitor(id: number) {
  db().prepare(`DELETE FROM competitors WHERE id = ?`).run(id);
}

/** A price typed by hand (for sites that block checks). It stays until a check reads a new one. */
export function setManualPrice(id: number, price: number | null, postage: number | null) {
  const c = db().prepare(`SELECT * FROM competitors WHERE id = ?`).get(id) as Competitor | undefined;
  if (!c) return;
  db().prepare(`UPDATE competitors SET price = ?, postage = ?, manual = 1, checked_at = datetime('now'), error = NULL WHERE id = ?`).run(price, postage, id);
  if (price != null && price !== c.price) db().prepare(`INSERT INTO price_log (product_id, competitor_id, kind, old_price, new_price, note) VALUES (?, ?, 'seen', ?, ?, 'typed in')`).run(c.product_id, id, c.price, price);
}

// ---------- Reading a price from a page ----------

const money = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(String(v).replace(/[^0-9.,]/g, "").replace(/,(?=\d{3}\b)/g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0 && n < 100000 ? r2(n) : null;
};

/** The price on a product page: structured data first (JSON-LD offers, meta tags, itemprop), then common shop markup. */
export function parsePrice(html: string): { price: number | null; postage: number | null; title: string | null } {
  const $ = cheerio.load(html);
  let price: number | null = null;
  let postage: number | null = null;
  let title: string | null = null;
  const offers: unknown[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const walk = (x: unknown): void => {
        if (!x || typeof x !== "object") return;
        if (Array.isArray(x)) return x.forEach(walk);
        const o = x as Record<string, unknown>;
        if (o["@graph"]) walk(o["@graph"]);
        const t = String(o["@type"] ?? "");
        if (/Product/i.test(t)) {
          title ??= typeof o.name === "string" ? o.name : null;
          if (o.offers) offers.push(o.offers);
        }
        if (/Offer/i.test(t)) offers.push(o);
      };
      walk(JSON.parse($(el).contents().text()));
    } catch {
      /* bad JSON on the page */
    }
  });
  const flat: Record<string, unknown>[] = [];
  const add = (x: unknown) => (Array.isArray(x) ? x.forEach(add) : x && typeof x === "object" && flat.push(x as Record<string, unknown>));
  offers.forEach(add);
  const prices = flat.flatMap((o) => [o.price, o.lowPrice, (o.priceSpecification as Record<string, unknown> | undefined)?.price].map(money).filter((x): x is number => x != null));
  if (prices.length) price = Math.min(...prices);
  for (const o of flat) {
    const sd = o.shippingDetails as Record<string, unknown> | Record<string, unknown>[] | undefined;
    const first = Array.isArray(sd) ? sd[0] : sd;
    const rate = first?.shippingRate as Record<string, unknown> | undefined;
    const v = rate ? Number(rate.value) : NaN;
    if (Number.isFinite(v)) postage = r2(v);
  }
  if (price == null) price = money($('meta[property="product:price:amount"]').attr("content") ?? $('meta[property="og:price:amount"]').attr("content"));
  if (price == null) price = money($('[itemprop="price"]').first().attr("content") ?? $('[itemprop="price"]').first().text());
  if (price == null) {
    // eBay / Amazon / Shopify page markup
    const t = $(".x-price-primary .ux-textspans, #corePrice_feature_div .a-offscreen, .a-price .a-offscreen, .price__current .price-item, [data-testid=price]").first().text();
    price = money(t);
  }
  title ??= $('meta[property="og:title"]').attr("content") ?? ($("title").first().text().trim() || null);
  return { price, postage, title };
}

export async function checkCompetitor(id: number): Promise<{ price: number | null; error: string | null }> {
  const c = db().prepare(`SELECT * FROM competitors WHERE id = ?`).get(id) as Competitor | undefined;
  if (!c) return { price: null, error: "Not found" };
  try {
    const page = await get(c.url);
    const r = parsePrice(page.text);
    if (r.price == null) throw new Error("No price found on the page. Type it in instead.");
    db().prepare(`UPDATE competitors SET price = ?, postage = COALESCE(?, postage), manual = 0, checked_at = datetime('now'), error = NULL WHERE id = ?`).run(r.price, r.postage, id);
    if (r.price !== c.price) db().prepare(`INSERT INTO price_log (product_id, competitor_id, kind, old_price, new_price) VALUES (?, ?, 'seen', ?, ?)`).run(c.product_id, id, c.price, r.price);
    return { price: r.price, error: null };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Keep the last price we had; just note the problem.
    db().prepare(`UPDATE competitors SET error = ?, checked_at = datetime('now') WHERE id = ?`).run(msg.slice(0, 300), id);
    return { price: null, error: msg };
  }
}

// ---------- The AI's own market check ----------

/**
 * What the item sells for on each marketplace it is listed on: eBay's own search (your own listing left
 * out, the cheapest quarter of similar new items) and, for the rest, the AI searching the web.
 */
export async function runMarketCheck(productId: number): Promise<string> {
  const p = db().prepare(`SELECT id, sku, title, cost_price, master FROM products WHERE id = ?`).get(productId) as { id: number; sku: string; title: string | null; cost_price: number | null; master: string | null } | undefined;
  if (!p) return "";
  const accounts = listAccountPrices(productId).filter((a) => a.enabled);
  const channels = [...new Set(accounts.map((a) => a.channel))];
  if (!channels.length) return "Not on any selling account yet.";
  let master: Record<string, unknown> = {};
  try {
    master = p.master ? JSON.parse(p.master) : {};
  } catch {}
  const name = String(p.title || master.title || p.sku);
  const search = String(master.search_words || master.product_name || name);
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  const market = parseMarket((db().prepare(`SELECT market FROM price_rules WHERE product_id = ?`).get(productId) as { market: string | null } | undefined)?.market ?? null);
  const notes: string[] = [];

  let ebay: import("./connectors/ebay").MarketPrices | null = null;
  if (channels.includes("ebay")) {
    const acc = db().prepare(`SELECT id FROM accounts WHERE channel = 'ebay' AND active = 1 AND connected = 1 ORDER BY id LIMIT 1`).get() as { id: number } | undefined;
    if (acc) {
      const own = (db().prepare(`SELECT external_id FROM listing_targets t JOIN accounts a ON a.id = t.account_id WHERE t.product_id = ? AND a.channel = 'ebay' AND t.external_id IS NOT NULL`).all(productId) as { external_id: string }[]).map((r) => r.external_id);
      try {
        const { ebayMarketPrices } = await import("./connectors/ebay");
        ebay = await ebayMarketPrices(acc.id, search, own);
        if (ebay) market.ebay = { low: ebay.low, middle: ebay.middle, high: ebay.high, count: ebay.count, from: "ebay", why: `${ebay.count} similar new items on eBay UK (yours left out); the cheapest quarter start at £${ebay.low.toFixed(2)}.`, sources: ebay.examples.map((e) => e.url).filter(Boolean).slice(0, 3), at: now };
        else notes.push("eBay found too few similar items.");
      } catch (e) {
        notes.push(`eBay search failed: ${e instanceof Error ? e.message : e}`);
      }
    }
  }

  const rest = channels.filter((c) => !(c === "ebay" && ebay));
  if (rest.length) {
    try {
      const { researchPrices } = await import("./priceResearch");
      const found = await researchPrices({ product: name, target: "", cost: p.cost_price, channels: rest.map((k) => {
          // One price per marketplace here: the fees of its first account on this item.
          const acc = accounts.find((a) => a.channel === k);
          const fees = acc ? feesFor({ id: acc.account_id, channel: k }) : null;
          const feePct = fees ? Math.round(((Number(fees.fee_pct) || 0) + (Number(fees.payment_pct) || 0) + (Number(fees.ads_pct) || 0)) * 10) / 10 : 0;
          return { key: k, label: marketplaceLabel(k), marketplace: marketplaceLabel(k), feePct };
        }),
        ebay,
      });
      for (const [k, c] of Object.entries(found)) market[k] = { low: c.low ?? c.price, middle: c.price, high: c.high, count: null, from: "ai", why: c.why, sources: c.sources, at: now };
      const missing = rest.filter((k) => !found[k]);
      if (missing.length) notes.push(`The AI found no prices on ${missing.map(marketplaceLabel).join(", ")}.`);
    } catch (e) {
      notes.push(`AI price search failed: ${e instanceof Error ? e.message : e}`);
    }
  }
  db().prepare(`UPDATE price_rules SET market = ?, ai_checked_at = datetime('now') WHERE product_id = ?`).run(JSON.stringify(market), productId);
  return notes.join(" ");
}

// ---------- Working out each account's price ----------

type TargetInput = Pick<Watched, "floor_price" | "ceiling_price" | "beat_by" | "beat_unit" | "match_postage" | "competitors" | "use_ai" | "marketData">;

/** The cheapest competitor for one marketplace: links for it or for any other website, and the AI's market check. */
export function cheapestFor(w: TargetInput, channel: string): Cheapest | null {
  const list: Cheapest[] = w.competitors
    .filter((c) => c.active && c.price != null && (c.marketplace == null || c.marketplace === channel))
    .map((c) => ({ label: c.label ?? "a competitor", total: r2(c.price! + (w.match_postage ? c.postage ?? 0 : 0)), url: c.url, ai: false }));
  const m = w.use_ai ? w.marketData[channel] : undefined;
  if (m?.low != null) list.push({ label: m.from === "ebay" ? "eBay market (AI search)" : `${marketplaceLabel(channel)} market (AI search)`, total: m.low, url: m.sources[0] ?? null, ai: true });
  if (!list.length) return null;
  return list.reduce((a, b) => (b.total < a.total ? b : a));
}

export function targetFor(w: TargetInput, acc: Pick<AccountPrice, "channel" | "floor_price" | "ceiling_price" | "profit_floor">, ourPostage = 0): { price: number | null; cheapest: Cheapest | null; note: string; floor: number | null; ceiling: number | null } {
  const floor = acc.floor_price ?? w.floor_price ?? acc.profit_floor ?? null;
  const ceiling = acc.ceiling_price ?? w.ceiling_price;
  const cheapest = cheapestFor(w, acc.channel);
  if (!cheapest) return { price: null, cheapest: null, note: `No competitor prices for ${marketplaceLabel(acc.channel)} yet.`, floor, ceiling };
  let p = cheapest.total - (w.match_postage ? ourPostage : 0);
  p = w.beat_unit === "pct" ? p * (1 - w.beat_by / 100) : p - w.beat_by;
  p = r2(p);
  let note = `Cheapest is ${cheapest.label} at £${cheapest.total.toFixed(2)}.`;
  if (floor != null && p < floor) {
    p = floor;
    note += ` Held at your lowest price £${floor.toFixed(2)}${acc.floor_price == null && w.floor_price == null ? ` (£${repriceSettings().minProfit.toFixed(2)} profit after every cost)` : ""}.`;
  }
  if (ceiling != null && p > ceiling) {
    p = ceiling;
    note += ` Capped at your highest price £${ceiling.toFixed(2)}.`;
  }
  return { price: r2(p), cheapest, note, floor, ceiling };
}

/** The price going to an account now: the one the price check set, or its normal price. */
export const currentPrice = (a: AccountPrice) => a.price ?? a.base_price;

/** The price check's price for one account, used when publishing (null: use the normal price).
 *  A £ price you typed for this product on this account always wins: Price check never changes it. */
export function repricedPrice(productId: number, accountId: number): number | null {
  if (typedPrice(productId, accountId) != null) return null;
  const r = db()
    .prepare(`SELECT ra.price FROM price_rule_accounts ra JOIN price_rules r ON r.product_id = ra.product_id WHERE ra.product_id = ? AND ra.account_id = ? AND ra.enabled = 1 AND ra.price IS NOT NULL`)
    .get(productId, accountId) as { price: number } | undefined;
  return r?.price ?? null;
}

/** Sets one account's price and sends it there if the product is live on it. */
export async function applyAccountPrice(productId: number, accountId: number, price: number, why: string): Promise<{ changed: boolean; pushed: boolean; error: string | null }> {
  const acc = listAccountPrices(productId).find((a) => a.account_id === accountId);
  if (!acc) return { changed: false, pushed: false, error: "That account does not have this product." };
  const old = currentPrice(acc);
  const floor = acc.floor_price ?? (db().prepare(`SELECT floor_price FROM price_rules WHERE product_id = ?`).get(productId) as { floor_price: number | null } | undefined)?.floor_price ?? acc.profit_floor;
  if (floor != null && price < floor) throw new Error(`£${price.toFixed(2)} is below your lowest price £${floor.toFixed(2)}.`);
  // A typed £ price is only changed when you press Use: the new price becomes your typed price.
  if (typedPrice(productId, accountId) != null) {
    setTypedPrice(productId, accountId, price);
    clearAccountPrice(productId, accountId);
  } else
  db()
    .prepare(
      `INSERT INTO price_rule_accounts (product_id, account_id, price, changed_at) VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(product_id, account_id) DO UPDATE SET price = excluded.price, changed_at = excluded.changed_at`,
    )
    .run(productId, accountId, price);
  if (old === price) return { changed: false, pushed: false, error: null };
  db().prepare(`INSERT INTO price_log (product_id, account_id, kind, old_price, new_price, note) VALUES (?, ?, 'ours', ?, ?, ?)`).run(productId, accountId, old, price, why.slice(0, 300));
  if (acc.status !== "listed" || !acc.connected) return { changed: true, pushed: false, error: null };
  try {
    const { publishTarget } = await import("./connectors");
    await publishTarget(productId, accountId);
    return { changed: true, pushed: true, error: null };
  } catch (e) {
    return { changed: true, pushed: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Puts an account back on its normal price (the price check stops changing it until Use or auto sets one again). */
export function clearAccountPrice(productId: number, accountId: number) {
  db().prepare(`UPDATE price_rule_accounts SET price = NULL, changed_at = datetime('now') WHERE product_id = ? AND account_id = ?`).run(productId, accountId);
}

/** Checks every competitor of one product, the AI market when due, works out each account's price and (in auto mode) applies it. */
export async function runRule(productId: number, opts: { apply?: boolean; market?: boolean } = {}) {
  const w = getWatched(productId);
  if (!w || w.mode === "off") return null;
  for (const c of w.competitors.filter((c) => c.active)) await checkCompetitor(c.id);
  const aiDue = !w.ai_checked_at || Date.parse(`${w.ai_checked_at.replace(" ", "T")}Z`) <= Date.now() - w.ai_every_hours * 3600_000;
  const notes: string[] = [];
  if (w.use_ai && (opts.market ?? aiDue)) {
    const n = await runMarketCheck(productId);
    if (n) notes.push(n);
  }
  const fresh = getWatched(productId)!;
  const auto = opts.apply ?? fresh.mode === "auto";
  let changed = 0;
  let suggested = 0;
  let blocked = 0;
  for (const a of fresh.accounts.filter((a) => a.enabled)) {
    const t = targetFor(fresh, a);
    let note = t.note;
    const typed = typedPrice(productId, a.account_id);
    if (typed != null && a.price != null) {
      // Price check used to change typed prices too: put the price you typed back on the live listing.
      clearAccountPrice(productId, a.account_id);
      if (a.price !== typed && a.status === "listed" && a.connected) {
        try {
          const { publishTarget } = await import("./connectors");
          await publishTarget(productId, a.account_id);
          note += ` Your typed price £${typed.toFixed(2)} sent back to the live listing.`;
        } catch (e) {
          note += ` Could not send your typed price £${typed.toFixed(2)}: ${e instanceof Error ? e.message : e}`;
        }
      }
    }
    const now = typed ?? currentPrice(a);
    if (t.price != null && t.price !== now) {
      if (typed != null) {
        note += ` Suggested £${t.price.toFixed(2)} (your typed price £${typed.toFixed(2)} is kept until you press Use).`;
        suggested++;
      } else if (auto && t.floor == null) {
        note += " Not changed: add the cost price (or a lowest price) first.";
        blocked++;
      } else if (auto) {
        const r = await applyAccountPrice(productId, a.account_id, t.price, t.note).catch((e) => ({ changed: false, pushed: false, error: e instanceof Error ? e.message : String(e) }));
        note += ` Changed £${now?.toFixed(2) ?? "-"} → £${t.price.toFixed(2)}${r.pushed ? " and sent to the live listing" : ""}.${r.error ? ` Problem: ${r.error}` : ""}`;
        if (r.changed) changed++;
      } else {
        note += ` Suggested £${t.price.toFixed(2)}.`;
        suggested++;
      }
    }
    db()
      .prepare(
        `INSERT INTO price_rule_accounts (product_id, account_id, target, note) VALUES (?, ?, ?, ?)
         ON CONFLICT(product_id, account_id) DO UPDATE SET target = excluded.target, note = excluded.note`,
      )
      .run(productId, a.account_id, t.price, note.slice(0, 500));
  }
  const summary = [changed ? `${changed} account price(s) changed.` : null, suggested ? `${suggested} suggested change(s) waiting.` : null, blocked ? `${blocked} account(s) wait for a cost price.` : null, !changed && !suggested && !blocked ? "Every account's price is right." : null, ...notes].filter(Boolean).join(" ");
  db().prepare(`UPDATE price_rules SET last_run = datetime('now'), last_note = ? WHERE product_id = ?`).run(summary.slice(0, 500), productId);
  return { changed, suggested, note: summary };
}

/** Products with a suggested price that differs from the price on an account (Home → Needs you). */
export function waitingSuggestions(): number {
  return (db()
    .prepare(
      `SELECT COUNT(DISTINCT ra.product_id) AS n FROM price_rule_accounts ra JOIN price_rules r ON r.product_id = ra.product_id
       WHERE r.mode != 'off' AND ra.enabled = 1 AND (ra.note LIKE '%Suggested £%' OR ra.note LIKE '%Not changed%')`,
    )
    .get() as { n: number }).n;
}

let busy = false;
export async function competitorTick() {
  if (busy) return;
  busy = true;
  try {
    watchEverything();
    const due = db()
      .prepare(`SELECT product_id FROM price_rules WHERE mode != 'off' AND (last_run IS NULL OR last_run <= datetime('now', '-' || every_hours || ' hours')) ORDER BY last_run IS NOT NULL, last_run LIMIT 3`)
      .all() as { product_id: number }[];
    for (const d of due) await runRule(d.product_id).catch((e) => console.error("[competitors]", e));
  } finally {
    busy = false;
  }
}
