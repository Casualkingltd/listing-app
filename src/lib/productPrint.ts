import fs from "node:fs";
import { db, type ProductRow } from "./db";
import { imagePath } from "./images";
import { listProducts, type Product } from "./products";
import { inHand } from "./stockControl";
import { variantLabel, variantSummary, type Variant } from "./variants";

// The Products page and its printed list pick products in the same way: by search, by supplier and by what is ticked.

/** The products found by the search, of one supplier: its id, "none" for products without a supplier, or empty for all. */
export function findProducts(q?: string, supplier?: string): Product[] {
  const found = listProducts(q);
  return supplier ? found.filter((p) => (supplier === "none" ? !p.supplier_id : p.supplier_id === Number(supplier))) : found;
}

/** One line of the printed list: a product without variations, or one size or colour. */
export type PrintLine = { sku: string; code: string; label: string; photo: string | null; cost: number | null; sell: number | null; stock: number; row: string };
export type PrintProduct = { id: number; sku: string; code: string; title: string; photo: string | null; row: string; options: string; lines: PrintLine[] };
export type PrintSupplier = { key: string; name: string; products: PrintProduct[] };

const nat = (a: string, b: string) => a.localeCompare(b, "en-GB", { numeric: true, sensitivity: "base" });
const idList = (s: string) => new Set(s.split(",").map(Number).filter((n) => n > 0));

/** The chosen products with every size and colour, by supplier (no supplier last). `ids`: only these; `not`: all but these. */
export function productsToPrint(which: { q?: string; supplier?: string; ids?: string; not?: string }): PrintSupplier[] {
  const only = which.ids !== undefined ? idList(which.ids) : null;
  const not = idList(which.not ?? "");
  const chosen = findProducts(which.q, which.supplier).filter((p) => (only ? only.has(p.id) : !not.has(p.id)));

  const kids = new Map<number, Variant[]>();
  for (const r of db().prepare(`SELECT * FROM products WHERE parent_id IS NOT NULL ORDER BY id`).all() as ProductRow[])
    kids.set(r.parent_id!, [...(kids.get(r.parent_id!) ?? []), { ...r, options: r.variant ? JSON.parse(r.variant) : {} }]);
  // A deleted photo shows none rather than a broken one.
  const photo = (...names: (string | null | undefined)[]) => names.find((n) => n && fs.existsSync(imagePath(n))) ?? null;

  const groups = new Map<string, PrintSupplier>();
  for (const p of chosen) {
    const vs = kids.get(p.id) ?? [];
    const main = photo(p.image, p.images[0]);
    const line = (r: ProductRow | Product, label: string, pic: string | null): PrintLine => ({
      sku: r.sku, code: r.supplier_sku ?? "", label, photo: pic, cost: r.cost_price, sell: r.sell_price, stock: inHand(r), row: r.stock_location ?? "",
    });
    const key = String(p.supplier_id ?? "none");
    if (!groups.has(key)) groups.set(key, { key, name: p.supplier_name ?? "No supplier", products: [] });
    groups.get(key)!.products.push({
      id: p.id, sku: p.sku, code: p.supplier_sku ?? "", title: p.title ?? "", photo: main, row: p.stock_location ?? "", options: variantSummary(vs),
      lines: vs.length ? vs.map((v) => line(v, variantLabel(v.options) || v.sku, photo(v.image) ?? main)) : [line(p, "", main)],
    });
  }
  return [...groups.values()].sort((a, b) => Number(a.key === "none") - Number(b.key === "none") || nat(a.name, b.name));
}
