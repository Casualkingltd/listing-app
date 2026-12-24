import { db, type Account } from "./db";
import { cleanBarcode } from "./barcode";
import { listingKeyFor } from "./channels";
import { marketplaceCategory } from "./channelFields";

// OnBuy takes no product without a GS1 barcode, for every size and colour. Until a product has them all, its OnBuy
// listing is kept ready and "on standby" (listing_targets.queued), and goes out by itself once they are saved.
// These barcodes are kept apart from the product's EAN (products.onbuy_ean), so eBay and Amazon listings stay as they are.

/** Thrown instead of sending a product that still waits for barcodes. Not a problem: the listing is on standby. */
export class OnStandby extends Error {}

/** SQL: product row `x` is sold as it is (no variations under it) and has no barcode for OnBuy. */
const NO_CODE = (x: string) => `(${x}.onbuy_ean IS NULL AND NOT barcode_ok(${x}.ean) AND NOT EXISTS (SELECT 1 FROM products k WHERE k.parent_id = ${x}.id))`;
/** SQL: product `p`, or one of its variations, has no barcode for OnBuy. */
export const LACKS_BARCODE = `EXISTS (SELECT 1 FROM products b WHERE (b.id = p.id OR b.parent_id = p.id) AND ${NO_CODE("b")})`;

/** The barcode OnBuy gets for a SKU: its OnBuy barcode, else the product's own EAN when that is a real one. */
export const onbuyBarcode = (p: { onbuy_ean?: string | null; ean?: string | null }) => p.onbuy_ean || cleanBarcode(p.ean);

export function missingBarcodes(productId: number): string[] {
  return (db().prepare(`SELECT b.sku FROM products b WHERE (b.id = ? OR b.parent_id = ?) AND ${NO_CODE("b")} ORDER BY b.id`).all(productId, productId) as { sku: string }[]).map((r) => r.sku);
}

export type StandbyRow = { id: number; sku: string; title: string | null; sold: number; skus: number; missing: number; needs: string[] };

const SOLD_DAYS = 90;

/** What else would stop this listing on the day its barcodes arrive. */
function otherNeeds(p: { sku_ok: number; approved: number; id: number; category_id: number | null; images: string; sell_price: number | null }): string[] {
  const out: string[] = [];
  if (!p.sku_ok) out.push("Approved SKU");
  if (!p.approved) out.push("Approved listing");
  if (!marketplaceCategory(p.category_id, "onbuy")) out.push(p.category_id ? "OnBuy category" : "Product category");
  if (!p.images || p.images === "[]") out.push("Photo");
  const kids = db().prepare(`SELECT sell_price, variant FROM products WHERE parent_id = ?`).all(p.id) as { sell_price: number | null; variant: string | null }[];
  if (!(p.sell_price && p.sell_price > 0) && (!kids.length || kids.some((k) => !(k.sell_price && k.sell_price > 0)))) out.push("Price");
  const names = new Set(kids.flatMap((k) => Object.keys(k.variant ? (JSON.parse(k.variant) as Record<string, string>) : {})));
  if (names.size > 2) out.push("At most two kinds of variation");
  return out;
}

/** The account's listings on standby, best sellers of the last 90 days (on every channel) first. */
export function standbyRows(accountId: number): StandbyRow[] {
  const rows = db()
    .prepare(
      `SELECT p.id, p.sku, p.title, p.category_id, p.images, p.sell_price, p.sku_ok,
         EXISTS (SELECT 1 FROM listings l WHERE l.product_id = p.id AND l.channel = '${listingKeyFor("onbuy")}' AND l.status = 'approved') AS approved,
         (SELECT COUNT(*) FROM products b WHERE (b.id = p.id OR b.parent_id = p.id) AND NOT EXISTS (SELECT 1 FROM products k WHERE k.parent_id = b.id)) AS skus,
         (SELECT COUNT(*) FROM products b WHERE (b.id = p.id OR b.parent_id = p.id) AND ${NO_CODE("b")}) AS missing,
         (SELECT COALESCE(SUM(oi.qty), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN products s ON s.id = oi.product_id
            WHERE (s.id = p.id OR s.parent_id = p.id) AND o.status NOT IN ('cancelled','deleted') AND o.order_date >= datetime('now', '-${SOLD_DAYS} days')) AS sold
       FROM listing_targets t JOIN products p ON p.id = t.product_id
       WHERE t.account_id = ? AND t.queued = 1 AND t.status NOT IN ('listed','error') AND ${LACKS_BARCODE}
       ORDER BY sold DESC, p.id DESC`,
    )
    .all(accountId) as (Omit<StandbyRow, "needs"> & { category_id: number | null; images: string; sell_price: number | null; sku_ok: number; approved: number })[];
  return rows.map((r) => ({ id: r.id, sku: r.sku, title: r.title, sold: r.sold, skus: r.skus, missing: r.missing, needs: otherNeeds(r) }));
}

export const standbyCount = (accountId: number) =>
  (db().prepare(`SELECT COUNT(*) n FROM listing_targets t JOIN products p ON p.id = t.product_id WHERE t.account_id = ? AND t.queued = 1 AND t.status NOT IN ('listed','error') AND ${LACKS_BARCODE}`).get(accountId) as { n: number }).n;

// ---------- Filling them from a list ----------

export type BarcodePlan = { rows: { id: number; sku: string; code: string; was: string | null }[]; problems: string[]; bySku: boolean; spare: number; unfilled: number };

/** Is this product on OnBuy, on any account? */
const IS_LIVE = `SELECT 1 FROM listing_targets t JOIN accounts a ON a.id = t.account_id WHERE t.product_id = ? AND a.channel = 'onbuy' AND t.status = 'listed'`;

type Sku = { id: number; sku: string; parent_id: number | null; ean: string | null; onbuy_ean: string | null };

const splitLine = (l: string) => l.split(/[\t,;|]/).map((c) => c.trim().replace(/^"|"$/g, "").trim()).filter(Boolean);

/**
 * Reads a pasted list or a CSV file. Lines with a SKU and a barcode fill that SKU. A list without any SKU of ours is
 * handed out in order to the SKUs without a barcode of the picked products, best sellers first. Nothing is saved here.
 */
export function planBarcodes(accountId: number, raw: string, productIds: number[]): BarcodePlan {
  const problems: string[] = [];
  const all = db().prepare(`SELECT id, sku, parent_id, ean, onbuy_ean FROM products`).all() as Sku[];
  const bySkuName = new Map(all.map((p) => [p.sku.toLowerCase(), p]));
  const parents = new Set(all.map((p) => p.parent_id));
  const isLive = db().prepare(IS_LIVE);

  const lines = raw.split(/\r?\n/).map(splitLine).filter((c) => c.length);
  const read = lines.map((cells) => {
    const at = cells.findIndex((c) => bySkuName.has(c.toLowerCase()));
    return { cells, sku: at < 0 ? undefined : bySkuName.get(cells[at].toLowerCase()), code: cells.filter((_, i) => i !== at).map(cleanBarcode).find(Boolean) ?? null };
  });
  const bySku = read.some((r) => r.sku);

  const seen = new Set<string>();
  const pairs: { p: Sku; code: string }[] = [];
  const pool: string[] = [];
  for (const r of read) {
    const line = r.cells.join(", ").slice(0, 80);
    if (!r.code) {
      if (r.cells.some((c) => /^\d(\.\d+)?e\+?\d+$/i.test(c))) problems.push(`"${line}": Excel has shortened this barcode. Format the column as a number with no decimals, then copy it again.`);
      else if (r.sku || r.cells.some((c) => /^[\d\s-]+$/.test(c))) problems.push(`"${line}": no correct barcode (12 or 13 digits, and the last one has to fit the others).`);
      continue; // a heading or a note
    }
    if (seen.has(r.code)) {
      problems.push(`${r.code} is in the list twice.`);
      continue;
    }
    seen.add(r.code);
    if (!bySku) pool.push(r.code);
    else if (!r.sku) problems.push(`"${line}": no SKU of yours on this line.`);
    else if (parents.has(r.sku.id)) problems.push(`${r.sku.sku} has sizes or colours: each of those needs its own barcode, not the main SKU.`);
    else if (r.sku.onbuy_ean === r.code) continue;
    else if (r.sku.onbuy_ean && isLive.get(r.sku.parent_id ?? r.sku.id)) problems.push(`${r.sku.sku} is on OnBuy with ${r.sku.onbuy_ean}, so its barcode cannot be changed.`);
    else if (pairs.some((x) => x.p.id === r.sku!.id)) problems.push(`${r.sku.sku} is in the list twice.`);
    else pairs.push({ p: r.sku, code: r.code });
  }

  // Never one barcode on two SKUs, also counting those that keep theirs.
  const changing = new Set(pairs.map((x) => x.p.id));
  const used = new Map<string, Sku>();
  for (const p of all) {
    if (p.onbuy_ean && !changing.has(p.id)) used.set(p.onbuy_ean, p);
    const own = cleanBarcode(p.ean);
    if (own && !parents.has(p.id)) used.set(own, p);
  }
  const free = (code: string, id?: number) => {
    const by = used.get(code);
    if (!by || by.id === id) return true;
    problems.push(`${code} is already used for ${by.sku}.`);
    return false;
  };

  if (bySku) return { rows: pairs.filter((x) => free(x.code, x.p.id)).map((x) => ({ id: x.p.id, sku: x.p.sku, code: x.code, was: x.p.onbuy_ean })), problems, bySku, spare: 0, unfilled: 0 };

  const codes = pool.filter((c) => free(c));
  const picked = new Set(productIds);
  const need = db().prepare(`SELECT b.id, b.sku FROM products b WHERE (b.id = ? OR b.parent_id = ?) AND ${NO_CODE("b")} ORDER BY b.id`);
  const targets = standbyRows(accountId).filter((r) => picked.has(r.id)).flatMap((r) => need.all(r.id, r.id) as { id: number; sku: string }[]);
  if (codes.length && !targets.length) problems.push("This list has no SKUs of yours in it. Tick the products these barcodes are for, then check again.");
  return { rows: targets.slice(0, codes.length).map((t, i) => ({ ...t, code: codes[i], was: null })), problems, bySku, spare: Math.max(0, codes.length - targets.length), unfilled: Math.max(0, targets.length - codes.length) };
}

/** Saves exactly what the plan showed. Listings on standby that now have every barcode go out by themselves (backlogTick).
 *  live: products already on OnBuy that got a barcode for a new size or colour, to be sent again. */
export function saveBarcodes(rows: { id: number; code: string }[]): { saved: number; released: number; live: number[] } {
  const d = db();
  const clean = rows.map((r) => ({ id: Number(r.id), code: cleanBarcode(r.code) }));
  if (clean.some((r) => !r.code) || new Set(clean.map((r) => r.code)).size !== clean.length) throw new Error("The list changed. Check it again.");
  const waiting = () => (d.prepare(`SELECT COUNT(*) n FROM listing_targets t JOIN accounts a ON a.id = t.account_id JOIN products p ON p.id = t.product_id WHERE a.channel = 'onbuy' AND t.queued = 1 AND t.status NOT IN ('listed','error') AND ${LACKS_BARCODE}`).get() as { n: number }).n;
  const before = waiting();
  const live = new Set<number>();
  const one = d.prepare(`SELECT id, sku, parent_id, onbuy_ean FROM products WHERE id = ?`);
  for (const r of clean) {
    const p = one.get(r.id) as Sku | undefined;
    if (!p) throw new Error("One of these SKUs was deleted. Check the list again.");
    if (!d.prepare(IS_LIVE).get(p.parent_id ?? p.id)) continue;
    if (p.onbuy_ean && p.onbuy_ean !== r.code) throw new Error(`${p.sku} is on OnBuy by now, so its barcode cannot be changed. Check the list again.`);
    live.add(p.parent_id ?? p.id);
  }
  d.transaction(() => {
    // Cleared first, so that two SKUs can swap barcodes.
    for (const r of clean) d.prepare(`UPDATE products SET onbuy_ean = NULL WHERE id = ?`).run(r.id);
    for (const r of clean) {
      if (d.prepare(`SELECT 1 FROM products WHERE onbuy_ean = ?`).get(r.code)) throw new Error(`${r.code} was given to another SKU in the meantime. Check the list again.`);
      d.prepare(`UPDATE products SET onbuy_ean = ? WHERE id = ?`).run(r.code, r.id);
    }
  })();
  return { saved: clean.length, released: before - waiting(), live: [...live] };
}

export function onbuyAccount(id: number): Account | undefined {
  return db().prepare(`SELECT * FROM accounts WHERE id = ? AND channel = 'onbuy'`).get(id) as Account | undefined;
}
