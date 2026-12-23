import { inHand, type StockFields } from "./stockControl";
import { db } from "./db";
import { linkUnmatchedItems } from "./orders";
import { fitSku, SKU_MAX, variantSku } from "./skuParts";

// SKUs start with the supplier's shop code (SOCKS WORLDS → SW), then words the AI
// picks from the product (Hoodie-BLK), then the variation (S): SW-Hoodie-BLK-S.
// New products wait until the seller approves their SKUs before anything is listed.

export const initials = (name: string) =>
  name.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]).join("").toUpperCase();

/** The supplier's shop code, or its initials if none was saved yet. */
export function shopCode(supplierId: number | null | undefined): string | null {
  if (!supplierId) return null;
  const s = db().prepare(`SELECT name, short_code FROM suppliers WHERE id = ?`).get(supplierId) as { name: string; short_code: string | null } | undefined;
  if (!s) return null;
  return (s.short_code?.trim() || initials(s.name)).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || null;
}

/** Keeps letters, digits and single hyphens: "Hoodie BLK" → "Hoodie-BLK". */
export const cleanSku = (s: string) => s.trim().replace(/[^A-Za-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 50);

/** Adds the shop code in front unless it is already there. */
export function withCode(code: string | null, rest: string): string {
  const r = cleanSku(rest);
  if (!code || !r) return r;
  return fitSku(r.toUpperCase().startsWith(code.toUpperCase() + "-") ? r : `${code}-${r}`);
}

/** Stops a SKU longer than Evri allows. */
export function checkSkuLength(sku: string) {
  if (sku.length > SKU_MAX) throw new Error(`SKU ${sku} has ${sku.length} characters. Evri allows ${SKU_MAX} at most, so make it shorter.`);
}

/** A SKU no other product uses, adding -2, -3... when needed. */
export function uniqueSku(base: string, exceptId?: number): string {
  const taken = (s: string) => !!db().prepare(`SELECT 1 FROM products WHERE sku = ? AND id != ?`).get(s, exceptId ?? -1);
  let sku = fitSku(base);
  for (let i = 2; taken(sku); i++) sku = `${fitSku(base, SKU_MAX - String(i).length - 1)}-${i}`;
  return sku;
}

/**
 * Renames a product's SKU. Variations whose SKU starts with the old one follow,
 * e.g. SW-NEW-S becomes SW-Hoodie-BLK-S.
 */
export function renameSku(productId: number, newSku: string) {
  const d = db();
  const p = d.prepare(`SELECT sku FROM products WHERE id = ?`).get(productId) as { sku: string } | undefined;
  if (!p || p.sku === newSku) return;
  if (d.prepare(`SELECT 1 FROM products WHERE sku = ? AND id != ?`).get(newSku, productId)) throw new Error(`SKU ${newSku} is already used.`);
  const kids = d.prepare(`SELECT id, sku, variant FROM products WHERE parent_id = ?`).all(productId) as { id: number; sku: string; variant: string | null }[];
  d.transaction(() => {
    d.prepare(`UPDATE products SET sku = ?, updated_at = datetime('now') WHERE id = ?`).run(newSku, productId);
    for (const k of kids) {
      const opts = k.variant ? (JSON.parse(k.variant) as Record<string, string>) : {};
      const want = k.sku === variantSku(p.sku, opts) ? variantSku(newSku, opts) : k.sku.startsWith(p.sku + "-") ? newSku + k.sku.slice(p.sku.length) : null;
      if (!want) continue;
      const next = uniqueSku(want, k.id);
      d.prepare(`UPDATE products SET sku = ? WHERE id = ?`).run(next, k.id);
      linkUnmatchedItems(k.id, next);
    }
  })();
  linkUnmatchedItems(productId, newSku);
}

/** Saves the SKUs the seller checked (main and each variation) and marks them approved. */
export function approveSkus(productId: number, main: string, variants: Record<number, string>) {
  const d = db();
  const code = shopCode((d.prepare(`SELECT supplier_id FROM products WHERE id = ?`).get(productId) as { supplier_id: number | null } | undefined)?.supplier_id);
  const sku = cleanSku(main);
  if (!sku) throw new Error("The SKU cannot be empty.");
  checkSkuLength(sku);
  // Variation SKUs typed by hand are kept as typed; untouched ones follow the main SKU.
  const before = Object.fromEntries((d.prepare(`SELECT id, sku FROM products WHERE parent_id = ?`).all(productId) as { id: number; sku: string }[]).map((r) => [r.id, r.sku]));
  renameSku(productId, sku);
  const after = Object.fromEntries((d.prepare(`SELECT id, sku FROM products WHERE parent_id = ?`).all(productId) as { id: number; sku: string }[]).map((r) => [r.id, r.sku]));
  const seen = new Set<string>([sku]);
  for (const [idStr, typed] of Object.entries(variants)) {
    const id = Number(idStr);
    const v = cleanSku(typed);
    if (!v || !(id in after)) continue;
    const next = v === before[id] ? after[id] : v;
    checkSkuLength(next);
    if (seen.has(next)) throw new Error(`SKU ${next} is used twice.`);
    seen.add(next);
    if (next !== after[id]) {
      if (d.prepare(`SELECT 1 FROM products WHERE sku = ? AND id != ?`).get(next, id)) throw new Error(`SKU ${next} is already used.`);
      d.prepare(`UPDATE products SET sku = ? WHERE id = ?`).run(next, id);
      linkUnmatchedItems(id, next);
    }
  }
  d.prepare(`UPDATE products SET sku_ok = 1, updated_at = datetime('now') WHERE id = ?`).run(productId);
  return { code, sku };
}

// ---------- SKU, EAN, photo, stock and price table ----------

export type SkuRow = { id: number; sku: string; ean: string; image: string; qty: string; price: string; /** Variations only: shipping weight in grams. */ weight?: string; /** Variations only: the supplier's code, cost price and stockroom row. */ supplier_sku?: string; cost?: string; row?: string };

/** True when an EAN is a real barcode rather than "Does not apply" or empty. */
export const realEan = (e: string | null | undefined) => !!e && /^\d{8,14}$/.test(e.replace(/\s/g, ""));

/** The EAN to send to a non-Amazon channel: the product's own, else the default ("Does not apply"). */
export function eanFor(own: string | null | undefined, gtin?: string | null): string {
  if (own?.trim()) return own.trim();
  if (gtin?.trim()) return gtin.trim();
  const r = db().prepare(`SELECT value FROM settings WHERE key = 'ean_default'`).get() as { value: string } | undefined;
  return r?.value?.trim() || "Does not apply";
}

/**
 * Saves the table on the product page: SKU, EAN, photo, quantity and price for the product
 * (or each variation), deletes ticked variations, and approves the SKUs when asked.
 */
export function saveSkuTable(productId: number, rows: SkuRow[], deleteIds: number[], approve: boolean, userId: number | null, moveStock: (id: number, change: number, reason: string, ref: string | null, user: number | null) => void) {
  const d = db();
  const own = new Set((d.prepare(`SELECT id FROM products WHERE id = ? OR parent_id = ?`).all(productId, productId) as { id: number }[]).map((r) => r.id));
  const dels = deleteIds.filter((id) => own.has(id) && id !== productId);
  const keep = rows.filter((r) => own.has(r.id) && !dels.includes(r.id));
  const seen = new Set<string>();
  let pricesChanged = false;
  for (const r of keep) {
    const sku = cleanSku(r.sku);
    if (!sku) throw new Error("A SKU cannot be empty.");
    if (seen.has(sku)) throw new Error(`SKU ${sku} is used twice.`);
    seen.add(sku);
    const was = (d.prepare(`SELECT sku FROM products WHERE id = ?`).get(r.id) as { sku: string } | undefined)?.sku;
    if (approve || sku !== was) checkSkuLength(sku);
    if (d.prepare(`SELECT 1 FROM products WHERE sku = ? AND id != ? AND id NOT IN (${keep.map(() => "?").join(",")})`).get(sku, r.id, ...keep.map((k) => k.id)))
      throw new Error(`SKU ${sku} is already used by another product.`);
    if (r.price.trim() && !Number.isFinite(Number(r.price.replace(/[£,]/g, "")))) throw new Error(`Price "${r.price}" for ${sku} is not a number.`);
    if (r.qty.trim() && !/^-?\d+$/.test(r.qty.trim())) throw new Error(`Quantity "${r.qty}" for ${sku} is not a whole number.`);
    if (r.weight?.trim() && !(Number(r.weight.trim()) > 0)) throw new Error(`Weight "${r.weight}" for ${sku} is not a number of grams.`);
    if (r.cost?.trim() && !Number.isFinite(Number(r.cost.replace(/[£,]/g, "")))) throw new Error(`Cost "${r.cost}" for ${sku} is not a number.`);
  }
  d.transaction(() => {
    for (const id of dels) d.prepare(`DELETE FROM products WHERE id = ? AND parent_id = ?`).run(id, productId);
    // Two passes so swapping SKUs between rows does not clash on the unique index.
    for (const r of keep) d.prepare(`UPDATE products SET sku = ? WHERE id = ?`).run(`__tmp_${r.id}_${Date.now()}`, r.id);
    for (const r of keep) {
      const cur = d.prepare(`SELECT stock_qty, keep_qty, supplier_oos, manual_qty, sell_price FROM products WHERE id = ?`).get(r.id) as StockFields & { sell_price: number | null };
      const newPrice = r.price.trim() ? Math.round(Number(r.price.replace(/[£,]/g, "")) * 100) / 100 : null;
      if (newPrice != null && newPrice !== cur.sell_price) pricesChanged = true;
      d.prepare(`UPDATE products SET sku = ?, ean = ?, image = ?, sell_price = COALESCE(?, sell_price), updated_at = datetime('now') WHERE id = ?`).run(
        cleanSku(r.sku),
        r.ean.trim() || null,
        r.image || null,
        r.price.trim() ? Math.round(Number(r.price.replace(/[£,]/g, "")) * 100) / 100 : null,
        r.id,
      );
      if (r.weight?.trim() && r.id !== productId) d.prepare(`UPDATE products SET weight_g = ? WHERE id = ?`).run(Math.round(Number(r.weight.trim())), r.id);
      // Supplier code, cost and row: empty means the main product's (for code and cost) or none.
      if (r.id !== productId && r.supplier_sku !== undefined)
        d.prepare(`UPDATE products SET supplier_sku = ?, cost_price = ?, stock_location = ? WHERE id = ?`).run(
          r.supplier_sku.trim() || null,
          r.cost?.trim() ? Math.round(Number(r.cost.replace(/[£,]/g, "")) * 100) / 100 : null,
          r.row?.trim() || null,
          r.id,
        );
      // Compared with the number the table shows, so saving it unchanged keeps the pieces still to buy.
      if (r.qty.trim() && Number(r.qty) !== inHand(cur)) moveStock(r.id, Number(r.qty) - cur.stock_qty, "stock count", null, userId);
    }
    if (approve) d.prepare(`UPDATE products SET sku_ok = 1 WHERE id = ?`).run(productId);
    // With variations, the main product's price is the lowest variation price: profit per account and
    // each account's markup price are worked out from it.
    d.prepare(`UPDATE products SET sell_price = COALESCE((SELECT MIN(sell_price) FROM products WHERE parent_id = ? AND sell_price > 0), sell_price) WHERE id = ? AND EXISTS (SELECT 1 FROM products WHERE parent_id = ?)`).run(productId, productId, productId);
  })();
  for (const r of keep) linkUnmatchedItems(r.id, cleanSku(r.sku));
  return { deleted: dels.length, saved: keep.length, pricesChanged };
}
