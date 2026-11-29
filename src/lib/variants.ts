import { db, type ProductRow } from "./db";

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
const skuPart = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 10);

/** Makes every combination of the option values, skipping ones that already exist. */
export function createVariants(parentId: number, options: { name: string; values: string[] }[]) {
  const parent = db().prepare(`SELECT * FROM products WHERE id = ?`).get(parentId) as ProductRow | undefined;
  if (!parent) throw new Error("Product not found");
  if (parent.parent_id) throw new Error("A variation cannot have its own variations.");
  const opts = options.map((o) => ({ name: o.name.trim(), values: [...new Set(o.values.map((v) => v.trim()).filter(Boolean))] })).filter((o) => o.name && o.values.length);
  if (!opts.length) throw new Error("Add at least one option, e.g. Size with values S, M, L.");
  let combos: Record<string, string>[] = [{}];
  for (const o of opts) combos = combos.flatMap((c) => o.values.map((v) => ({ ...c, [o.name]: v })));
  if (combos.length > 100) throw new Error("That makes more than 100 variations. Use fewer values.");
  const existing = new Set(listVariants(parentId).map((v) => JSON.stringify(v.options)));
  const ins = db().prepare(
    `INSERT INTO products (sku, title, parent_id, variant, supplier_id, supplier_sku, cost_price, sell_price, stock_qty, stock_location, weight_g, images, status, created_by, photo_mode)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, '[]', 'variant', ?, ?)`,
  );
  let made = 0;
  db().transaction(() => {
    for (const c of combos) {
      if (existing.has(JSON.stringify(c))) continue;
      const suffix = Object.values(c).map(skuPart).join("-");
      let sku = `${parent.sku}-${suffix}`;
      for (let i = 2; db().prepare(`SELECT 1 FROM products WHERE sku = ?`).get(sku); i++) sku = `${parent.sku}-${suffix}-${i}`;
      ins.run(sku, `${parent.title ?? parent.sku} (${variantLabel(c)})`, parentId, JSON.stringify(c), parent.supplier_id, parent.supplier_sku ? `${parent.supplier_sku}-${suffix}` : null,
        parent.cost_price, parent.sell_price, parent.stock_location, parent.weight_g, parent.created_by, parent.photo_mode);
      made++;
    }
  })();
  return made;
}

export function updateVariant(id: number, v: { sku: string; supplier_sku: string | null; sell_price: number | null; cost_price: number | null; stock_location: string | null }) {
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
  return listVariants(parentId).map((v) => `${v.sku}:${Math.max(0, v.stock_qty)}`).join("|");
}
