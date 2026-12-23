import { db } from "./db";
import { getSettings } from "./settings";
import { emailConfigured, sendEmail } from "./email";

// Stock control. Each SKU is stocked one of two ways:
//   "I have stock" (keep_qty 0): channels show the exact count in hand.
//   "Pick up from supplier" (keep_qty above 0): kept topped up to a level, never below keep_min, higher when it sells fast.
// and either can be marked supplier out of stock.
//
// keep_qty (the level, e.g. 10): channels never show less than this while the supplier has stock.
//   stock_qty below keep_qty is what was sold and not yet bought back, so it goes on the supplier's
//   purchase order. With more than keep_qty in hand nothing is ordered until it drops below it.
// supplier_oos: the supplier is out of stock. Channels show manual_qty (0 or a small number you
//   still have), which counts down as it sells; no top-up and nothing goes on purchase orders.
// A level nobody has set (keep_qty NULL) is filled in with the default, 10 unless changed; 0 is the exact count.
// Settings live on each SKU that sells: a variation, or a product without variations.

export type StockFields = { stock_qty: number; keep_qty?: number | null; supplier_oos?: number | null; manual_qty?: number | null };

/** The quantity channels should show, before each account's own stock buffer. */
export function listedQty(p: StockFields): number {
  if (p.supplier_oos) return Math.max(0, p.manual_qty ?? 0);
  if (p.keep_qty != null && p.keep_qty > 0) return Math.max(p.keep_qty, p.stock_qty);
  return Math.max(0, p.stock_qty);
}

/** The "In hand" number on screen. A SKU picked up from the supplier shows what channels show, so never less than its
 *  minimum: stock_qty itself drops below the level only to count the pieces sold and still to buy. */
export function inHand(p: StockFields): number {
  return p.keep_qty != null && p.keep_qty > 0 ? listedQty(p) : p.stock_qty;
}

/** Quantity for new listings (Settings → Product defaults), 10 unless changed. */
export function defaultQty(s = getSettings()): number {
  const n = parseInt(s.pd_quantity, 10);
  return Number.isFinite(n) && n >= 0 ? n : 10;
}

/** The SKUs that sell for a product: its variations, or the product itself. */
export function sellingIds(productId: number): number[] {
  const kids = (db().prepare(`SELECT id FROM products WHERE parent_id = ? ORDER BY id`).all(productId) as { id: number }[]).map((r) => r.id);
  return kids.length ? kids : [productId];
}

/** Makes the next stock run send this product's quantity again to every listing (a marketplace lowers it by
 *  itself on a sale, so it is topped back up within a minute of the order coming in). */
export function resendStock(productId: number) {
  const d = db();
  const parent = (d.prepare(`SELECT parent_id FROM products WHERE id = ?`).get(productId) as { parent_id: number | null } | undefined)?.parent_id;
  d.prepare(`UPDATE listing_targets SET pushed_qty = NULL, pushed_sig = NULL WHERE product_id IN (?, ?)`).run(productId, parent ?? productId);
}

type Mover = (id: number, change: number, reason: string, ref: string | null, userId: number | null) => void;

/**
 * Sets the stock level on a product (all its variations) or one variation. null or 0 turns it off (kept as 0, so the default is not filled in again).
 * Turning it on counts the level as stock already there, so only units sold from now on are ordered:
 * 0 in hand becomes 10, 4 becomes 10, 15 stays 15, -2 (2 sold, not yet bought) becomes 8.
 * Changing the level keeps the same number of sales waiting to be ordered: nothing extra is ordered because
 * the level went up. The level typed is also the lowest one (keep_min); bySpeed changes leave that alone.
 * Turning it off takes the level away again (sales still to be ordered stay below zero).
 */
export function setKeepQty(productId: number, level: number | null, move: Mover, userId: number | null, bySpeed = false) {
  const d = db();
  const lv = level == null || !Number.isFinite(level) ? null : Math.max(0, Math.round(level));
  d.transaction(() => {
    for (const id of sellingIds(productId)) {
      const r = d.prepare(`SELECT stock_qty, keep_qty, keep_min FROM products WHERE id = ?`).get(id) as { stock_qty: number; keep_qty: number | null; keep_min: number | null };
      // Saved again with the same minimum while selling fast: the higher level stays.
      if (!bySpeed && lv && lv === r.keep_min && (r.keep_qty ?? 0) > lv) continue;
      let shift = 0;
      if (lv != null && lv > 0) {
        if (r.keep_qty == null || r.keep_qty <= 0) shift = Math.max(0, lv - Math.max(0, r.stock_qty));
        else if (r.stock_qty <= r.keep_qty) shift = lv - r.keep_qty;
        else shift = Math.max(0, lv - r.stock_qty);
      } else if (r.keep_qty != null && r.keep_qty > 0 && r.stock_qty <= r.keep_qty) {
        // Turning it off: the level is taken away again, so sales still to be ordered stay below zero.
        // (Stock you really hold: set the count on the Stock page.)
        shift = -r.keep_qty;
      }
      d.prepare(`UPDATE products SET keep_qty = ?, updated_at = datetime('now') WHERE id = ?`).run(lv ?? 0, id);
      if (!bySpeed) d.prepare(`UPDATE products SET keep_min = ? WHERE id = ?`).run(lv || null, id);
      if (shift) move(id, shift, lv ? "keep listed at " + lv : "top-up turned off", null, userId);
      resendStock(id);
    }
    if (!sellingIds(productId).includes(productId)) d.prepare(`UPDATE products SET keep_qty = ?, keep_min = ? WHERE id = ?`).run(lv ?? 0, lv || null, productId);
  })();
}

/** Gives every SKU whose level was never set the default one (10 unless changed in Settings). Levels set or
 *  turned off by hand are left alone. Returns how many SKUs it filled in. */
export function applyDefaultLevels(move: Mover): number {
  const level = defaultQty();
  if (level <= 0) return 0;
  const d = db();
  const ids = (d
    .prepare(`SELECT id FROM products p WHERE p.keep_qty IS NULL AND NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id)`)
    .all() as { id: number }[]).map((r) => r.id);
  d.transaction(() => {
    for (const id of ids) setKeepQty(id, level, move, null);
    // Parents show the level of their variations.
    d.prepare(`UPDATE products SET keep_qty = ?, keep_min = ? WHERE keep_qty IS NULL AND EXISTS (SELECT 1 FROM products c WHERE c.parent_id = products.id)`).run(level, level);
  })();
  return ids.length;
}

/** Supplier out of stock on (channels show `show`, counting down as it sells) or off (top-ups start again). */
export function setSupplierOos(productId: number, on: boolean, show: number | null) {
  const d = db();
  const qty = on ? Math.max(0, Math.round(show ?? 0)) : null;
  const was = (d.prepare(`SELECT supplier_oos, sku FROM products WHERE id = ?`).get(productId) as { supplier_oos: number; sku: string } | undefined);
  if (was && !!was.supplier_oos !== on)
    addAlert(productId, "supplier_oos", on ? `${was.sku}: supplier out of stock. Channels show ${qty}, no top-ups or purchase orders.` : `${was.sku}: supplier back in stock. Top-ups started again.`);
  d.transaction(() => {
    for (const id of sellingIds(productId)) {
      d.prepare(`UPDATE products SET supplier_oos = ?, manual_qty = ?, updated_at = datetime('now') WHERE id = ?`).run(on ? 1 : 0, qty, id);
      resendStock(id);
    }
    if (!sellingIds(productId).includes(productId)) d.prepare(`UPDATE products SET supplier_oos = ?, manual_qty = ? WHERE id = ?`).run(on ? 1 : 0, qty, productId);
  })();
}

// Stock moves that are customers buying (or un-buying) count down the quantity shown while the supplier is out of stock.
const SALE_REASONS = /^(sale|cancelled order|cloned order|order reset|order edited|undo|redo)/;

/** Called by every stock move. */
export function afterStockMove(productId: number, change: number, reason: string) {
  if (change < 0 && /^sale/.test(reason)) {
    const p = db().prepare(`SELECT sku, supplier_oos, manual_qty FROM products WHERE id = ?`).get(productId) as { sku: string; supplier_oos: number; manual_qty: number | null } | undefined;
    if (p?.supplier_oos && (p.manual_qty ?? 0) < -change)
      addAlert(productId, "oversold", `${p.sku}: sold ${-change} while the supplier is out of stock and only ${p.manual_qty ?? 0} was showing. Check you can send it, or cancel the order.`);
  }
  if (SALE_REASONS.test(reason)) {
    db().prepare(`UPDATE products SET manual_qty = MAX(0, manual_qty + ?) WHERE id = ? AND supplier_oos = 1 AND manual_qty IS NOT NULL`).run(change, productId);
  }
  resendStock(productId);
}

/** Units sold in the last `days` days, per product id. */
export function soldInDays(days = 7): Map<number, number> {
  const rows = db()
    .prepare(
      `SELECT i.product_id, SUM(i.qty) AS n FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE i.product_id IS NOT NULL AND o.status != 'cancelled' AND replace(o.order_date, 'T', ' ') >= datetime('now', ?)
       GROUP BY i.product_id`,
    )
    .all(`-${days} days`) as { product_id: number; n: number }[];
  return new Map(rows.map((r) => [r.product_id, r.n]));
}

// ---------- Alerts ----------

export type StockAlert = { id: number; product_id: number | null; kind: string; message: string; created_at: string; parent_id: number | null };

export function addAlert(productId: number | null, kind: "oversold" | "supplier_oos" | "level", message: string) {
  db().prepare(`INSERT INTO stock_alerts (product_id, kind, message) VALUES (?, ?, ?)`).run(productId, kind, message);
}

export function openAlerts(limit = 50): StockAlert[] {
  return db()
    .prepare(
      `SELECT a.id, a.product_id, a.kind, a.message, a.created_at, p.parent_id FROM stock_alerts a LEFT JOIN products p ON p.id = a.product_id
       WHERE a.dismissed = 0 ORDER BY a.id DESC LIMIT ?`,
    )
    .all(limit) as StockAlert[];
}

export function dismissAlerts(ids: number[] | "all") {
  if (ids === "all") db().prepare(`UPDATE stock_alerts SET dismissed = 1 WHERE dismissed = 0`).run();
  else for (const id of ids) db().prepare(`UPDATE stock_alerts SET dismissed = 1 WHERE id = ?`).run(id);
}

/** Emails new alerts to the business email, at most every 15 minutes, when switched on. */
export async function emailAlerts() {
  const s = getSettings();
  if (s.stock_alert_email !== "1" || !s.business_email || !emailConfigured()) return 0;
  const rows = db().prepare(`SELECT id, message FROM stock_alerts WHERE emailed = 0 AND dismissed = 0 ORDER BY id`).all() as { id: number; message: string }[];
  if (!rows.length) return 0;
  const last = (db().prepare(`SELECT MAX(created_at) AS t FROM stock_alerts WHERE emailed = 1`).get() as { t: string | null }).t;
  if (last && Date.now() - new Date(last.replace(" ", "T") + "Z").getTime() < 15 * 60_000 && rows.length < 10) return 0;
  const esc = (x: string) => x.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
  await sendEmail({
    to: s.business_email,
    subject: `ListFlow: ${rows.length} stock alert${rows.length === 1 ? "" : "s"}`,
    html: `<ul>${rows.map((r) => `<li>${esc(r.message)}</li>`).join("")}</ul><p>See them on the Stock page.</p>`,
    text: rows.map((r) => `- ${r.message}`).join("\n") + "\n\nSee them on the Stock page.",
  });
  const upd = db().prepare(`UPDATE stock_alerts SET emailed = 1 WHERE id = ?`);
  for (const r of rows) upd.run(r.id);
  return rows.length;
}

// ---------- Levels that follow sales speed ----------

const intOr = (v: string, d: number) => (/^\d+$/.test(String(v ?? "").trim()) ? parseInt(v, 10) : d);

/** The level sales speed suggests: sales of the last 14 days per day × days to keep, never under the SKU's own minimum. */
export function speedLevel(sold14: number, s = getSettings(), keepMin?: number | null) {
  const cover = Math.max(1, intOr(s.stock_cover_days, 7));
  const min = keepMin && keepMin > 0 ? keepMin : intOr(s.stock_min, defaultQty(s));
  const max = Math.max(min, intOr(s.stock_max, 50));
  return Math.min(max, Math.max(min, Math.ceil((sold14 / 14) * cover)));
}

/** Once a day (when "Follow sales speed" is on): moves each topped-up SKU's level to what its sales speed suggests. */
export function applySpeedLevels(move: Mover): number {
  const s = getSettings();
  if (s.stock_auto !== "1") return 0;
  const sold = soldInDays(14);
  const rows = db()
    .prepare(
      `SELECT p.id, p.sku, p.keep_qty, p.keep_min FROM products p WHERE p.keep_qty > 0 AND p.keep_fixed = 0 AND p.supplier_oos = 0
       AND NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id)`,
    )
    .all() as { id: number; sku: string; keep_qty: number; keep_min: number | null }[];
  let n = 0;
  for (const r of rows) {
    const lv = speedLevel(sold.get(r.id) ?? 0, s, r.keep_min);
    if (lv === r.keep_qty) continue;
    setKeepQty(r.id, lv, move, null, true);
    if (lv > r.keep_qty) addAlert(r.id, "level", `${r.sku} is selling fast (${sold.get(r.id) ?? 0} in 14 days): now kept at ${lv} (was ${r.keep_qty}).`);
    n++;
  }
  return n;
}
