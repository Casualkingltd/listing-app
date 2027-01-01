import { db, type ProductRow } from "./db";
import { fitSku, SKU_MAX, skuPart, VARIATIONS_MAX, variantSku } from "./skuParts";
import { listedQty } from "./stockControl";
import { COLOUR_PHOTO_MAX, colourOf, parseColourPhotos } from "./colourPhotos";

// Variations (size, colour...) are child products: each has its own SKU, stock,
// supplier code and price, so orders, stock and purchase orders work per variation.
// The parent holds the photos and the listings.

export type Variant = ProductRow & { options: Record<string, string> };

export function listVariants(parentId: number): Variant[] {
  const rows = db().prepare(`SELECT * FROM products WHERE parent_id = ? ORDER BY id`).all(parentId) as ProductRow[];
  return rows.map((r) => ({ ...r, options: r.variant ? JSON.parse(r.variant) : {} }));
}

/** "Size: S, M, L; Colour: Red, Blue" */
export function variantSummary(vs: Variant[]): string {
  if (!vs.length) return "";
  const names = [...new Set(vs.flatMap((v) => Object.keys(v.options)))];
  return names.map((n) => `${n}: ${[...new Set(vs.map((v) => v.options[n]).filter(Boolean))].join(", ")}`).join("; ");
}

export const variantLabel = (o: Record<string, string>) => Object.values(o).filter(Boolean).join(" / ");

/** Makes every combination of the option values, skipping ones that already exist. */
export function createVariants(parentId: number, options: { name: string; values: string[] }[]) {
  const parent = db().prepare(`SELECT * FROM products WHERE id = ?`).get(parentId) as ProductRow | undefined;
  if (!parent) throw new Error("Product not found");
  if (parent.parent_id) throw new Error("A variation cannot have its own variations.");
  const opts = options.map((o) => ({ name: o.name.trim(), values: [...new Set(o.values.map((v) => v.trim()).filter(Boolean))] })).filter((o) => o.name && o.values.length);
  if (!opts.length) throw new Error("Add at least one option, e.g. Size with values S, M, L.");
  let combos: Record<string, string>[] = [{}];
  for (const o of opts) combos = combos.flatMap((c) => o.values.map((v) => ({ ...c, [o.name]: v })));
  if (combos.length > VARIATIONS_MAX) throw new Error(`That makes more than ${VARIATIONS_MAX} variations. Use fewer values.`);
  const existing = new Set(listVariants(parentId).map((v) => JSON.stringify(v.options)));
  // New variations of a product kept topped up start at its level, like the others (0 = exact count, starting at none).
  const keep = parent.keep_qty != null ? Math.max(0, Math.round(parent.keep_qty)) : null;
  const keepMin = keep ? Math.round(parent.keep_min ?? keep) : null;
  const ins = db().prepare(
    `INSERT INTO products (sku, title, parent_id, variant, supplier_id, supplier_sku, cost_price, sell_price, stock_qty, keep_qty, keep_min, stock_location, weight_g, images, status, created_by, photo_mode)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${keep ?? 0}, ${keep ?? "NULL"}, ${keepMin ?? "NULL"}, ?, ?, '[]', 'variant', ?, ?)`,
  );
  let made = 0;
  db().transaction(() => {
    for (const c of combos) {
      if (existing.has(JSON.stringify(c))) continue;
      const suffix = Object.values(c).map((v) => skuPart(v).toUpperCase()).join("-");
      const want = variantSku(parent.sku, c);
      let sku = want;
      for (let i = 2; db().prepare(`SELECT 1 FROM products WHERE sku = ?`).get(sku); i++) sku = `${fitSku(want, SKU_MAX - String(i).length - 1)}-${i}`;
      ins.run(sku, `${parent.title ?? parent.sku} (${variantLabel(c)})`, parentId, JSON.stringify(c), parent.supplier_id, parent.supplier_sku ? `${parent.supplier_sku}-${suffix}` : null,
        parent.cost_price, parent.sell_price, parent.stock_location, parent.weight_g, parent.created_by, parent.photo_mode);
      made++;
    }
  })();
  return made;
}

export function updateVariant(id: number, v: { sku: string; supplier_sku: string | null; sell_price: number | null; cost_price: number | null; stock_location: string | null }) {
  if (v.sku.length > SKU_MAX) throw new Error(`SKU ${v.sku} has ${v.sku.length} characters. Evri allows ${SKU_MAX} at most, so make it shorter.`);
  const clash = db().prepare(`SELECT id FROM products WHERE sku = ? AND id != ?`).get(v.sku, id);
  if (clash) throw new Error(`SKU ${v.sku} is already used.`);
  db().prepare(`UPDATE products SET sku = ?, supplier_sku = ?, sell_price = ?, cost_price = ?, stock_location = ?, updated_at = datetime('now') WHERE id = ? AND parent_id IS NOT NULL`)
    .run(v.sku, v.supplier_sku, v.sell_price, v.cost_price, v.stock_location, id);
}

export function deleteVariant(id: number) {
  db().prepare(`DELETE FROM products WHERE id = ? AND parent_id IS NOT NULL`).run(id);
}

/** Stock per variation as "SKU:qty|..." so a stock push only happens when something changed. */
export function stockSignature(parentId: number) {
  return listVariants(parentId).map((v) => `${v.sku}:${listedQty(v)}`).join("|");
}

/** Variations exactly as checked on Add product: options, SKU, supplier SKU, price and quantity per row. */
export function createVariantRows(
  parentId: number,
  rows: { options: Record<string, string>; supplier_sku: string; sku: string; cost?: string; price: string; qty: string; image?: string; /** Shipping weight in grams; empty means the product's weight. */ weight?: string }[],
  moveStock: (id: number, change: number, reason: string, ref: string | null, user: number | null) => void,
  userId: number | null,
) {
  const parent = db().prepare(`SELECT * FROM products WHERE id = ?`).get(parentId) as ProductRow | undefined;
  if (!parent) throw new Error("Product not found");
  const ins = db().prepare(
    `INSERT INTO products (sku, title, parent_id, variant, supplier_id, supplier_sku, cost_price, sell_price, stock_qty, stock_location, weight_g, images, status, created_by, photo_mode)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, '[]', 'variant', ?, ?)`,
  );
  const clean = (s: string) => s.trim().replace(/[^A-Za-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  let made = 0;
  for (const r of rows.slice(0, VARIATIONS_MAX)) {
    const opts = Object.fromEntries(Object.entries(r.options).map(([k, v]) => [k.trim(), String(v).trim()]).filter(([k, v]) => k && v));
    if (!Object.keys(opts).length) continue;
    const want = fitSku(clean(r.sku) || variantSku(parent.sku, opts));
    let sku = want;
    for (let i = 2; db().prepare(`SELECT 1 FROM products WHERE sku = ?`).get(sku); i++) sku = `${fitSku(want, SKU_MAX - String(i).length - 1)}-${i}`;
    const price = Number(String(r.price).replace(/[£,]/g, ""));
    const cost = Number(String(r.cost ?? "").replace(/[£,]/g, ""));
    const w = Number(String(r.weight ?? "").replace(/[g,\s]/gi, ""));
    const weightG = Number.isFinite(w) && w > 0 ? Math.round(w) : parent.weight_g;
    const id = Number(
      ins.run(sku, `${parent.title ?? parent.sku} (${variantLabel(opts)})`, parentId, JSON.stringify(opts), parent.supplier_id, r.supplier_sku.trim() || null,
        String(r.cost ?? "").trim() && Number.isFinite(cost) ? Math.round(cost * 100) / 100 : parent.cost_price, r.price.trim() && Number.isFinite(price) ? Math.round(price * 100) / 100 : parent.sell_price, parent.stock_location, weightG, parent.created_by, parent.photo_mode).lastInsertRowid,
    );
    // The colour's picture (a saved upload file name).
    const img = String(r.image ?? "").trim();
    if (img && /^[\w.-]+\.(jpg|jpeg|png|webp)$/i.test(img)) db().prepare(`UPDATE products SET image = ? WHERE id = ?`).run(img, id);
    const q = Number(r.qty);
    if (r.qty.trim() && Number.isInteger(q) && q !== 0) moveStock(id, q, "stock count", null, userId);
    made++;
  }
  return made;
}

/**
 * Gives every SKU the main photo of its colour (Photos → Add variation photos), so the SKU table,
 * purchase orders and channels show the right colour. Only colours arranged there are touched.
 * Returns how many SKUs changed.
 */
export function syncSkuPhotosToColours(parentId: number): number {
  const p = db().prepare(`SELECT colour_photos FROM products WHERE id = ?`).get(parentId) as { colour_photos: string | null } | undefined;
  if (!p) return 0;
  const map = parseColourPhotos(p.colour_photos);
  const set = db().prepare(`UPDATE products SET image = ? WHERE id = ?`);
  let changed = 0;
  for (const k of listVariants(parentId)) {
    const c = colourOf(k.options);
    const v = c ? map[c] : undefined;
    const main = (Array.isArray(v) ? v[0] : v) || "";
    if (!main || k.image === main) continue;
    set.run(main, k.id);
    changed++;
  }
  return changed;
}

/**
 * A photo picked on a SKU row (SKU table → Choose photo) becomes that colour's main photo, so the
 * variation photos and every SKU of the colour follow it. `before`: each SKU's photo before saving.
 */
export function skuPhotosToColourMains(parentId: number, before: Record<number, string | null>) {
  const p = db().prepare(`SELECT colour_photos FROM products WHERE id = ?`).get(parentId) as { colour_photos: string | null } | undefined;
  if (!p) return;
  const map = parseColourPhotos(p.colour_photos);
  let touched = false;
  for (const k of listVariants(parentId)) {
    const c = colourOf(k.options);
    const v = c ? map[c] : undefined;
    if (!c || !v || !k.image || k.image === (before[k.id] ?? null)) continue;
    const main = Array.isArray(v) ? v[0] : v;
    if (k.image === main) continue;
    map[c] = Array.isArray(v) ? [k.image, ...v.filter((n) => n !== k.image)].slice(0, COLOUR_PHOTO_MAX) : k.image;
    touched = true;
  }
  if (touched) db().prepare(`UPDATE products SET colour_photos = ? WHERE id = ?`).run(JSON.stringify(map), parentId);
}
