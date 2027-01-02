import { db, type Account, type ListingRow, type ProductRow, type Supplier } from "./db";
import { CHANNELS, type Generation } from "./channels";
import { forAmazon } from "./amazonPhotos";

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
       WHERE p.parent_id IS NULL AND (? = '%%' OR p.sku LIKE ? OR p.title LIKE ? OR s.name LIKE ? OR p.stock_location LIKE ? OR EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id AND c.sku LIKE ?))
       ORDER BY p.updated_at DESC`,
    )
    .all(like, like, like, like, like, like) as (ProductRow & { supplier_name: string | null })[];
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
    for (const c of gen.custom_channels ?? []) {
      if (!c.channel_key.startsWith("c_")) continue;
      const { channel_key, ...data } = c;
      up.run(productId, channel_key, JSON.stringify(data));
    }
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

export type Target = { account_id: number; status: string; error: string | null; external_id: string | null; published_at: string | null; queued?: number; publishing?: number };

export function getTargets(productId: number): Record<number, Target> {
  const rows = db()
    // A background publish counts as running for up to 30 minutes (after a restart it is simply over).
    .prepare(`SELECT account_id, status, error, external_id, published_at, queued, (publishing_at IS NOT NULL AND publishing_at > datetime('now', '-30 minutes')) AS publishing FROM listing_targets WHERE product_id = ?`)
    .all(productId) as Target[];
  return Object.fromEntries(rows.map((r) => [r.account_id, r]));
}

/** Photos in the order a channel should get them: the order dragged on that channel, with its chosen main photo first. */
export function imagesForChannel(p: { images: string[]; channel_main: string | null; channel_only?: string | null; channel_order?: string | null }, listingKey: string): string[] {
  // Photos made for one channel only are left out everywhere else.
  let only: Record<string, string> = {};
  try {
    only = p.channel_only ? JSON.parse(p.channel_only) : {};
  } catch {}
  let images = p.images.filter((i) => !only[i] || only[i] === listingKey);
  // Photos with seller or delivery badges are left off Amazon.
  if (listingKey === "amazon") images = forAmazon(images);
  let order: string[] = [];
  try {
    order = (p.channel_order ? (JSON.parse(p.channel_order) as Record<string, string[]>)[listingKey] : null) ?? [];
  } catch {}
  if (Array.isArray(order) && order.length) {
    // Photos in the saved order fill the places those photos take, in that order; photos added since keep their own place.
    const known = new Set(order);
    const queue = order.filter((i) => images.includes(i));
    images = images.map((i) => (known.has(i) ? queue.shift()! : i));
  }
  const main = p.channel_main ? (JSON.parse(p.channel_main) as Record<string, string>)[listingKey] : null;
  if (!main || !images.includes(main)) return images;
  return [main, ...images.filter((i) => i !== main)];
}
