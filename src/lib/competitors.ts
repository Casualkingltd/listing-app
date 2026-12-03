import * as cheerio from "cheerio";
import { db } from "./db";
import { get } from "./watch";

// Competitor price watch. Each SKU has a rule (floor, optional ceiling, how much to beat
// the cheapest by) and any number of competitor links. Prices are read from the pages
// (structured product data); a site that blocks automatic checks can have its price typed in.
// The new price is the cheapest competitor minus the "beat by", never below the floor
// and never above the ceiling. In auto mode it is saved and sent to live listings.

export type Rule = {
  product_id: number;
  mode: "auto" | "suggest";
  floor_price: number | null;
  ceiling_price: number | null;
  beat_by: number;
  beat_unit: "gbp" | "pct";
  match_postage: number;
  every_hours: number;
  last_run: string | null;
  last_note: string | null;
};
export type Competitor = { id: number; product_id: number; url: string; label: string | null; price: number | null; postage: number | null; manual: number; active: number; checked_at: string | null; error: string | null };
export type Watched = Rule & { sku: string; title: string | null; sell_price: number | null; cost_price: number | null; parent_id: number | null; competitors: Competitor[] };

const r2 = (n: number) => Math.round(n * 100) / 100;

export function listWatched(): Watched[] {
  const rules = db()
    .prepare(`SELECT r.*, p.sku, p.title, p.sell_price, p.cost_price, p.parent_id FROM price_rules r JOIN products p ON p.id = r.product_id ORDER BY p.sku`)
    .all() as (Rule & { sku: string; title: string | null; sell_price: number | null; cost_price: number | null; parent_id: number | null })[];
  return rules.map((r) => ({ ...r, competitors: listCompetitors(r.product_id) }));
}

export function getWatched(productId: number): Watched | null {
  return listWatched().find((w) => w.product_id === productId) ?? null;
}

export function listCompetitors(productId: number): Competitor[] {
  return db().prepare(`SELECT * FROM competitors WHERE product_id = ? ORDER BY id`).all(productId) as Competitor[];
}

export function priceLog(productId: number, limit = 40) {
  return db().prepare(`SELECT l.*, c.label, c.url FROM price_log l LEFT JOIN competitors c ON c.id = l.competitor_id WHERE l.product_id = ? ORDER BY l.id DESC LIMIT ?`).all(productId, limit) as {
    id: number; kind: string; old_price: number | null; new_price: number | null; note: string | null; at: string; label: string | null; url: string | null;
  }[];
}

export function watchSku(productId: number) {
  db().prepare(`INSERT OR IGNORE INTO price_rules (product_id) VALUES (?)`).run(productId);
}
export function unwatchSku(productId: number) {
  db().prepare(`DELETE FROM competitors WHERE product_id = ?`).run(productId);
  db().prepare(`DELETE FROM price_rules WHERE product_id = ?`).run(productId);
}

export function saveRule(productId: number, r: { mode: string; floor: number | null; ceiling: number | null; beatBy: number; beatUnit: string; matchPostage: boolean; everyHours: number }) {
  if (r.mode === "auto" && r.floor == null) throw new Error("Set the lowest price you will go to before turning on automatic changes.");
  if (r.floor != null && r.ceiling != null && r.ceiling < r.floor) throw new Error("The highest price cannot be below the lowest price.");
  db()
    .prepare(`UPDATE price_rules SET mode = ?, floor_price = ?, ceiling_price = ?, beat_by = ?, beat_unit = ?, match_postage = ?, every_hours = ? WHERE product_id = ?`)
    .run(r.mode === "auto" ? "auto" : "suggest", r.floor, r.ceiling, Math.max(0, r.beatBy), r.beatUnit === "pct" ? "pct" : "gbp", r.matchPostage ? 1 : 0, Math.max(1, Math.min(48, r.everyHours)), productId);
}

export function addCompetitor(productId: number, url: string, label: string | null) {
  const u = new URL(url.trim());
  if (!/^https?:$/.test(u.protocol)) throw new Error("Use a web link starting with https://");
  if (db().prepare(`SELECT 1 FROM competitors WHERE product_id = ? AND url = ?`).get(productId, u.toString())) throw new Error("That link is already on the list.");
  return Number(db().prepare(`INSERT INTO competitors (product_id, url, label) VALUES (?, ?, ?)`).run(productId, u.toString(), label || u.hostname.replace(/^www\./, "")).lastInsertRowid);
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

// ---------- Working out our price ----------

export function targetPrice(w: Pick<Watched, "floor_price" | "ceiling_price" | "beat_by" | "beat_unit" | "match_postage" | "competitors">, ourPostage = 0): { price: number | null; cheapest: Competitor | null; note: string } {
  const live = w.competitors.filter((c) => c.active && c.price != null);
  if (!live.length) return { price: null, cheapest: null, note: "No competitor prices yet." };
  const total = (c: Competitor) => c.price! + (w.match_postage ? c.postage ?? 0 : 0);
  const cheapest = live.reduce((a, b) => (total(b) < total(a) ? b : a));
  let p = total(cheapest) - (w.match_postage ? ourPostage : 0);
  p = w.beat_unit === "pct" ? p * (1 - w.beat_by / 100) : p - w.beat_by;
  p = r2(p);
  let note = `Cheapest is ${cheapest.label ?? "a competitor"} at £${total(cheapest).toFixed(2)}${w.match_postage && cheapest.postage ? " with postage" : ""}.`;
  if (w.floor_price != null && p < w.floor_price) {
    p = w.floor_price;
    note += ` Held at your lowest price £${w.floor_price.toFixed(2)}.`;
  }
  if (w.ceiling_price != null && p > w.ceiling_price) {
    p = w.ceiling_price;
    note += ` Capped at your highest price £${w.ceiling_price.toFixed(2)}.`;
  }
  return { price: r2(p), cheapest, note };
}

/** Sets our price and sends it to every account where the product is live. */
export async function applyPrice(productId: number, price: number, why: string) {
  const p = db().prepare(`SELECT id, sell_price, parent_id FROM products WHERE id = ?`).get(productId) as { id: number; sell_price: number | null; parent_id: number | null } | undefined;
  if (!p || p.sell_price === price) return { changed: false, pushed: 0, errors: [] as string[] };
  db().prepare(`UPDATE products SET sell_price = ?, updated_at = datetime('now') WHERE id = ?`).run(price, productId);
  db().prepare(`INSERT INTO price_log (product_id, kind, old_price, new_price, note) VALUES (?, 'ours', ?, ?, ?)`).run(productId, p.sell_price, price, why.slice(0, 300));
  const listingId = p.parent_id ?? p.id;
  const targets = db()
    .prepare(`SELECT t.account_id FROM listing_targets t JOIN accounts a ON a.id = t.account_id WHERE t.product_id = ? AND t.status = 'listed' AND a.connected = 1 AND a.active = 1`)
    .all(listingId) as { account_id: number }[];
  const { publishTarget } = await import("./connectors");
  const errors: string[] = [];
  let pushed = 0;
  for (const t of targets) {
    try {
      await publishTarget(listingId, t.account_id);
      pushed++;
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  return { changed: true, pushed, errors };
}

/** Checks every competitor of one SKU, works out the price and (in auto mode) applies it. */
export async function runRule(productId: number, opts: { apply?: boolean } = {}) {
  const w = getWatched(productId);
  if (!w) return null;
  for (const c of w.competitors.filter((c) => c.active)) await checkCompetitor(c.id);
  const fresh = getWatched(productId)!;
  const t = targetPrice(fresh, ourPostageCharge(productId));
  let note = t.note;
  if (t.price != null && (opts.apply ?? fresh.mode === "auto")) {
    if (t.price === fresh.sell_price) note += " Your price is already right.";
    else {
      const r = await applyPrice(productId, t.price, t.note);
      note += ` Price changed £${fresh.sell_price?.toFixed(2) ?? "-"} → £${t.price.toFixed(2)}${r.pushed ? `, sent to ${r.pushed} live listing(s)` : ""}.${r.errors.length ? ` Problems: ${r.errors.join("; ")}` : ""}`;
    }
  } else if (t.price != null && t.price !== fresh.sell_price) note += ` Suggested price £${t.price.toFixed(2)}.`;
  db().prepare(`UPDATE price_rules SET last_run = datetime('now'), last_note = ? WHERE product_id = ?`).run(note.slice(0, 500), productId);
  return { ...t, note };
}

/** The postage you charge buyers (most accounts charge nothing: free postage). */
function ourPostageCharge(productId: number): number {
  void productId;
  return 0;
}

let busy = false;
export async function competitorTick() {
  if (busy) return;
  busy = true;
  try {
    const due = db()
      .prepare(`SELECT product_id FROM price_rules WHERE last_run IS NULL OR last_run <= datetime('now', '-' || every_hours || ' hours') LIMIT 3`)
      .all() as { product_id: number }[];
    for (const d of due) await runRule(d.product_id).catch((e) => console.error("[competitors]", e));
  } finally {
    busy = false;
  }
}
