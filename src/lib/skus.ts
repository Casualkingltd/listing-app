import { db } from "./db";
import { linkUnmatchedItems } from "./orders";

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
  return r.toUpperCase().startsWith(code.toUpperCase() + "-") ? r : `${code}-${r}`;
}

/** A SKU no other product uses, adding -2, -3... when needed. */
export function uniqueSku(base: string, exceptId?: number): string {
  const taken = (s: string) => !!db().prepare(`SELECT 1 FROM products WHERE sku = ? AND id != ?`).get(s, exceptId ?? -1);
  let sku = base;
  for (let i = 2; taken(sku); i++) sku = `${base}-${i}`;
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
  const kids = d.prepare(`SELECT id, sku FROM products WHERE parent_id = ?`).all(productId) as { id: number; sku: string }[];
  d.transaction(() => {
    d.prepare(`UPDATE products SET sku = ?, updated_at = datetime('now') WHERE id = ?`).run(newSku, productId);
    for (const k of kids) {
      if (!k.sku.startsWith(p.sku + "-")) continue;
      const next = uniqueSku(newSku + k.sku.slice(p.sku.length), k.id);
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
