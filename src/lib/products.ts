import { db, type Account, type ListingRow, type ProductRow, type Supplier } from "./db";
import { CHANNELS, type Generation } from "./channels";

export type Product = Omit<ProductRow, "images" | "master"> & {
  images: string[];
  master: Generation["master"] | null;
  supplier_name?: string | null;
};

function hydrate(r: ProductRow & { supplier_name?: string | null }): Product {
  return { ...r, images: JSON.parse(r.images || "[]"), master: r.master ? JSON.parse(r.master) : null };
}

export function listProducts(q?: string): Product[] {
  const like = `%${(q || "").trim()}%`;
  const rows = db()
    .prepare(
      `SELECT p.*, s.name AS supplier_name FROM products p
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       WHERE (? = '%%' OR p.sku LIKE ? OR p.title LIKE ? OR s.name LIKE ? OR p.stock_location LIKE ?)
       ORDER BY p.updated_at DESC`,
    )
    .all(like, like, like, like, like) as (ProductRow & { supplier_name: string | null })[];
  return rows.map(hydrate);
}

export function getProduct(id: number): Product | null {
  const r = db()
    .prepare(
      `SELECT p.*, s.name AS supplier_name FROM products p
       LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?`,
    )
    .get(id) as (ProductRow & { supplier_name: string | null }) | undefined;
  return r ? hydrate(r) : null;
}

export function getListings(productId: number): Record<string, ListingRow & { parsed: Record<string, unknown> }> {
  const rows = db().prepare(`SELECT * FROM listings WHERE product_id = ?`).all(productId) as ListingRow[];
  return Object.fromEntries(rows.map((r) => [r.channel, { ...r, parsed: JSON.parse(r.data) }]));
}

export function saveGeneration(productId: number, gen: Generation) {
  const d = db();
  d.transaction(() => {
    d.prepare(
      `UPDATE products SET master = ?, title = COALESCE(NULLIF(title, ''), ?), status = 'ready', ai_error = NULL,
       updated_at = datetime('now') WHERE id = ?`,
    ).run(JSON.stringify(gen.master), gen.master.product_name, productId);
    const up = d.prepare(
      `INSERT INTO listings (product_id, channel, data, status) VALUES (?, ?, ?, 'draft')
       ON CONFLICT(product_id, channel) DO UPDATE SET data = excluded.data, status = 'draft', updated_at = datetime('now')`,
    );
    for (const c of CHANNELS) up.run(productId, c.key, JSON.stringify(gen[c.key]));
  })();
}

export function listSuppliers(): Supplier[] {
  return db().prepare(`SELECT * FROM suppliers ORDER BY name COLLATE NOCASE`).all() as Supplier[];
}

export function getSupplier(id: number): Supplier | null {
  return (db().prepare(`SELECT * FROM suppliers WHERE id = ?`).get(id) as Supplier | undefined) ?? null;
}

export function listAccounts(activeOnly = false): Account[] {
  return db()
    .prepare(
      `SELECT a.id, a.channel, a.name, a.owner_user_id, a.connected, a.active, a.last_sync, a.sync_error, u.name AS owner_name
       FROM accounts a LEFT JOIN users u ON u.id = a.owner_user_id
       ${activeOnly ? "WHERE a.active = 1" : ""}
       ORDER BY a.channel, a.name COLLATE NOCASE`,
    )
    .all() as Account[];
}

export type Target = { account_id: number; status: string; error: string | null; external_id: string | null; published_at: string | null };

export function getTargets(productId: number): Record<number, Target> {
  const rows = db()
    .prepare(`SELECT account_id, status, error, external_id, published_at FROM listing_targets WHERE product_id = ?`)
    .all(productId) as Target[];
  return Object.fromEntries(rows.map((r) => [r.account_id, r]));
}
