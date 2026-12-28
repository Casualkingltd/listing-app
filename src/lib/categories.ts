import { db, type Account } from "./db";

// Product categories (Men > T-shirts): a tree of your own, separate from the AI prompts.
// Each one can be matched to every marketplace's own category, and made on shops that allow it:
//   - Marketplace categories (eBay, Amazon, Etsy, TikTok, OnBuy) belong to the marketplace. We can only pick one, never make one.
//   - Shop categories belong to you: eBay Store categories and Etsy shop sections. ListFlow can make those.

export const MAPPABLE = [
  { key: "ebay", label: "eBay", what: "eBay category number", placeholder: "e.g. 15687" },
  { key: "amazon", label: "Amazon", what: "Amazon product type", placeholder: "e.g. SHIRT" },
  { key: "etsy", label: "Etsy", what: "Etsy category number", placeholder: "e.g. 448" },
  { key: "tiktok", label: "TikTok Shop", what: "TikTok category number", placeholder: "e.g. 601226" },
  { key: "onbuy", label: "OnBuy", what: "OnBuy category number", placeholder: "e.g. 13490" },
] as const;
export type MapKey = (typeof MAPPABLE)[number]["key"];

/** Channels where ListFlow can make your own categories. */
export const SHOP_KINDS: Record<string, string> = { ebay: "eBay Store categories", etsy: "Etsy shop sections" };

// ---------- The tree ----------

export type Category = { id: number; name: string; parent_id: number | null };
export type TreeCategory = Category & { depth: number; path: string; parentName: string | null };

/** Top categories A to Z, each followed by its sub-categories A to Z. */
export function listProductCategories(): TreeCategory[] {
  const all = db().prepare(`SELECT id, name, parent_id FROM product_categories ORDER BY name COLLATE NOCASE`).all() as Category[];
  const ids = new Set(all.map((c) => c.id));
  const out: TreeCategory[] = [];
  const walk = (parent: Category | null, depth: number, path: string) => {
    for (const c of all.filter((x) => (parent ? x.parent_id === parent.id : !x.parent_id || !ids.has(x.parent_id)))) {
      const full = path ? `${path} › ${c.name}` : c.name;
      out.push({ ...c, depth, path: full, parentName: parent?.name ?? null });
      if (depth < 1) walk(c, depth + 1, full);
    }
  };
  walk(null, 0, "");
  return out;
}

export function getProductCategory(id: number | null | undefined): Category | null {
  if (!id) return null;
  return (db().prepare(`SELECT id, name, parent_id FROM product_categories WHERE id = ?`).get(id) as Category | undefined) ?? null;
}

/** A category and the one above it, top first (Men, then T-shirts). */
export function categoryLine(id: number | null | undefined): Category[] {
  const line: Category[] = [];
  let c = getProductCategory(id);
  while (c && line.length < 3) {
    line.unshift(c);
    c = getProductCategory(c.parent_id);
  }
  return line;
}

/** "Men > T-shirts", for the AI. */
export const categoryPath = (id: number | null | undefined) => categoryLine(id).map((c) => c.name).join(" > ");

export function saveProductCategory(c: { id?: number | null; name: string; parentId: number | null }): number {
  if (c.id) {
    db().prepare(`UPDATE product_categories SET name = ?, parent_id = ? WHERE id = ?`).run(c.name, c.parentId, c.id);
    return c.id;
  }
  return Number(db().prepare(`INSERT INTO product_categories (name, parent_id) VALUES (?, ?)`).run(c.name, c.parentId).lastInsertRowid);
}

export function deleteProductCategory(id: number) {
  db().prepare(`DELETE FROM product_categories WHERE id = ?`).run(id);
}

// ---------- The last category picked on Add product ----------

export function lastProductCategory(): number | null {
  const r = db().prepare(`SELECT value FROM settings WHERE key = 'last_product_category'`).get() as { value: string } | undefined;
  return r ? Number(r.value) || null : null;
}
export function setLastProductCategory(id: number | null) {
  db().prepare(`INSERT INTO settings (key, value) VALUES ('last_product_category', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(String(id ?? ""));
}

/** Everything the category dropdown needs. */
export function categoryPickerProps(selected: number | null | undefined) {
  const maps = channelMapSummary();
  return {
    categories: listProductCategories().map((c) => ({ id: c.id, path: c.path, depth: c.depth, parent_id: c.parent_id, mapped: maps[c.id] ?? (c.parent_id ? maps[c.parent_id] ?? "" : "") })),
    selected: selected ?? null,
  };
}

/** Reads the category dropdown from a form; undefined when the form had none. */
export function readProductCategory(f: FormData): number | null | undefined {
  if (!f.has("product_category_id")) return undefined;
  const id = Number(f.get("product_category_id")) || null;
  setLastProductCategory(id);
  return getProductCategory(id) ? id : null;
}

// ---------- Marketplace categories ----------

export type ChannelMap = Partial<Record<string, { value: string; label: string | null }>>;

export function getChannelMap(categoryId: number | null | undefined): ChannelMap {
  if (!categoryId) return {};
  const rows = db().prepare(`SELECT channel, value, label FROM category_channels WHERE category_id = ?`).all(categoryId) as { channel: string; value: string; label: string | null }[];
  return Object.fromEntries(rows.map((r) => [r.channel, { value: r.value, label: r.label }]));
}

/** The label on a category ListFlow filled in itself from one product, rather than the seller. */
export const FOUND_LABEL = "Found by ListFlow";

export function saveChannelMap(categoryId: number, map: Record<string, { value: string; label?: string | null }>) {
  const del = db().prepare(`DELETE FROM category_channels WHERE category_id = ? AND channel = ?`);
  const up = db().prepare(
    `INSERT INTO category_channels (category_id, channel, value, label) VALUES (?, ?, ?, ?)
     ON CONFLICT(category_id, channel) DO UPDATE SET value = excluded.value, label = excluded.label`,
  );
  db().transaction(() => {
    for (const [ch, m] of Object.entries(map)) {
      const v = m.value.trim();
      if (!v) del.run(categoryId, ch);
      else up.run(categoryId, ch, ch === "amazon" ? v.toUpperCase().replace(/\s+/g, "_") : v, m.label?.trim() || null);
    }
  })();
}

/** One line per category for Add product, e.g. "eBay 15687 · Amazon SHIRT". */
export function channelMapSummary(): Record<number, string> {
  const rows = db().prepare(`SELECT category_id, channel, value FROM category_channels`).all() as { category_id: number; channel: string; value: string }[];
  const out: Record<number, string[]> = {};
  for (const m of MAPPABLE) for (const r of rows.filter((x) => x.channel === m.key)) (out[r.category_id] ??= []).push(`${m.label} ${r.value}`);
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join(" · ")]));
}

// ---------- Shop categories ----------

export type ShopLink = { category_id: number; account_id: number; external_id: string; name: string | null };

export function shopLinks(accountId?: number): ShopLink[] {
  return (accountId
    ? db().prepare(`SELECT category_id, account_id, external_id, name FROM category_shops WHERE account_id = ?`).all(accountId)
    : db().prepare(`SELECT category_id, account_id, external_id, name FROM category_shops`).all()) as ShopLink[];
}

function saveShopLink(categoryId: number, accountId: number, externalId: string, name: string) {
  db()
    .prepare(
      `INSERT INTO category_shops (category_id, account_id, external_id, name) VALUES (?, ?, ?, ?)
       ON CONFLICT(category_id, account_id) DO UPDATE SET external_id = excluded.external_id, name = excluded.name`,
    )
    .run(categoryId, accountId, externalId, name);
}

/** Connected accounts that can hold your own categories. */
export function shopAccounts(): Account[] {
  return db().prepare(`SELECT * FROM accounts WHERE active = 1 AND connected = 1 AND channel IN ('ebay', 'etsy') ORDER BY channel, name COLLATE NOCASE`).all() as Account[];
}

const shopCategories = () => listProductCategories();

/** Etsy sections are one flat list, so a sub-category becomes "Men T-shirts". Top categories with sub-categories get no section. */
function etsyName(c: TreeCategory, all: TreeCategory[]) {
  if (all.some((x) => x.parent_id === c.id)) return null;
  return c.parentName ? `${c.parentName} ${c.name}` : c.name;
}

export type ShopJob = { running: boolean; done: number; total: number; made: number; error: string | null; finished_at: string | null };
const jobs = ((globalThis as unknown as { __shopJobs?: Map<number, ShopJob> }).__shopJobs ??= new Map<number, ShopJob>());
export const shopJob = (accountId: number) => jobs.get(accountId) ?? null;

/**
 * Makes every ListFlow category on one shop, and links the ones already there (matched by name).
 * Runs in the background: eBay makes Store categories one at a time, and each takes a few seconds.
 * Nothing is ever deleted on the shop.
 */
export function startShopSync(accountId: number) {
  if (jobs.get(accountId)?.running) return;
  const job: ShopJob = { running: true, done: 0, total: 0, made: 0, error: null, finished_at: null };
  jobs.set(accountId, job);
  syncShop(accountId, job)
    .catch((e) => (job.error = e instanceof Error ? e.message : String(e)))
    .finally(() => {
      job.running = false;
      job.finished_at = new Date().toISOString();
    });
}

async function syncShop(accountId: number, job: ShopJob) {
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account | undefined;
  if (!a || !SHOP_KINDS[a.channel]) throw new Error("This account cannot hold its own categories.");
  const cats = shopCategories();
  const links = new Map(shopLinks(accountId).map((l) => [l.category_id, l]));

  if (a.channel === "ebay") {
    const { ebayAddStoreCategory, ebayRenameStoreCategory, ebayStoreCategories } = await import("./connectors/ebay");
    let store = await ebayStoreCategories(accountId);
    job.total = cats.length;
    const idOf = new Map<number, string>();
    for (const c of cats) {
      const parentId = c.parent_id ? idOf.get(c.parent_id) ?? null : null;
      if (c.parent_id && !parentId) throw new Error(`Could not make "${c.parentName}" on eBay, so "${c.name}" was skipped.`);
      const path = c.path.split(" › ").map((x) => x.slice(0, 35));
      const old = links.get(c.id);
      let hit = old && store.find((s) => s.id === old.external_id);
      if (hit && hit.name !== path[path.length - 1]) {
        await ebayRenameStoreCategory(accountId, hit.id, path[path.length - 1]);
        store = await ebayStoreCategories(accountId);
        hit = store.find((s) => s.id === old!.external_id);
      }
      hit ??= store.find((s) => s.path.join("/").toLowerCase() === path.join("/").toLowerCase());
      let id = hit?.id;
      if (!id) {
        id = await ebayAddStoreCategory(accountId, path[path.length - 1], parentId);
        store = await ebayStoreCategories(accountId);
        job.made++;
      }
      idOf.set(c.id, id);
      saveShopLink(c.id, accountId, id, path.join("/"));
      job.done++;
    }
    return;
  }

  // Etsy
  const { etsyAddShopSection, etsyRenameShopSection, etsySectionTitle, etsyShopSections } = await import("./connectors/etsy");
  let sections = await etsyShopSections(accountId);
  const todo = cats.map((c) => ({ c, name: etsyName(c, cats) })).filter((x): x is { c: TreeCategory; name: string } => !!x.name);
  job.total = todo.length;
  for (const { c, name } of todo) {
    const title = etsySectionTitle(name);
    const old = links.get(c.id);
    let hit = old && sections.find((s) => s.id === old.external_id);
    if (hit && hit.name !== title) {
      await etsyRenameShopSection(accountId, hit.id, title);
      sections = await etsyShopSections(accountId);
      hit = sections.find((s) => s.id === old!.external_id);
    }
    hit ??= sections.find((s) => s.name.toLowerCase() === title.toLowerCase());
    let id = hit?.id;
    if (!id) {
      id = await etsyAddShopSection(accountId, title);
      sections = await etsyShopSections(accountId);
      job.made++;
    }
    saveShopLink(c.id, accountId, id, title);
    job.done++;
  }
}

// ---------- Publishing ----------

/**
 * What a product's category means for one account: the marketplace's category (the deepest one set,
 * so a sub-category without its own uses its parent's) and the shop category made on that account.
 */
export function categoryForPublish(id: number | null | undefined, accountId: number, channel: string) {
  if (!id) return undefined;
  const line = categoryLine(id);
  if (!line.length) return undefined;
  const out: { marketplace?: string; found?: boolean; storePath?: string[]; shopSectionId?: string; categoryId?: number; path?: string } = {
    categoryId: line[line.length - 1].id,
    path: line.map((c) => c.name).join(" > "),
  };
  for (const p of [...line].reverse()) {
    const m = getChannelMap(p.id)[channel];
    if (m?.value) {
      out.marketplace = m.value;
      out.found = m.label === FOUND_LABEL;
      break;
    }
  }
  const links = new Map(shopLinks(accountId).map((l) => [l.category_id, l]));
  for (const p of [...line].reverse()) {
    const l = links.get(p.id);
    if (!l) continue;
    if (channel === "ebay") out.storePath = (l.name ?? "").split("/").filter(Boolean);
    if (channel === "etsy") out.shopSectionId = l.external_id;
    break;
  }
  return out;
}

// ---------- Finding a marketplace's category ----------

/** Searches the marketplace's own categories, using the first connected account for it. */
export async function findChannelCategories(channel: string, q: string): Promise<{ value: string; label: string }[]> {
  const a = db().prepare(`SELECT id FROM accounts WHERE channel = ? AND connected = 1 AND active = 1 ORDER BY id LIMIT 1`).get(channel) as { id: number } | undefined;
  const name = MAPPABLE.find((m) => m.key === channel)?.label ?? channel;
  if (!a) throw new Error(`Connect a ${name} account first (Selling accounts), then ListFlow can search ${name}'s categories.`);
  if (!q.trim()) return [];
  if (channel === "ebay") return (await import("./connectors/ebay")).ebayFindCategories(a.id, q);
  if (channel === "amazon") return (await import("./connectors/amazon")).amazonFindProductTypes(a.id, q);
  if (channel === "etsy") return (await import("./connectors/etsy")).etsyFindCategories(a.id, q);
  if (channel === "tiktok") return (await import("./connectors/tiktok")).tiktokFindCategories(a.id, q);
  if (channel === "onbuy") return (await import("./connectors/onbuy")).onbuyFindCategories(a.id, q);
  return [];
}

// ---------- Starter set ----------

export const STARTER: Record<string, string[]> = {
  Men: ["T-shirts", "Vests", "Shirts", "Hoodies & Sweatshirts", "Jeans & Trousers", "Jackets & Coats", "Shorts", "Tracksuits", "Underwear & Socks", "Shoes"],
  Women: ["Dresses", "Tops & T-shirts", "Hoodies & Sweatshirts", "Jeans & Trousers", "Jackets & Coats", "Knitwear", "Tracksuits", "Nightwear", "Shoes"],
  Kids: ["Boys clothing", "Girls clothing", "Baby clothing", "School uniform", "Tracksuits", "Nightwear", "Shoes"],
  Beddings: ["Duvet covers & sets", "Fitted sheets", "Flat sheets", "Pillowcases", "Duvets & pillows", "Blankets & throws", "Bedspreads"],
};

/** Adds the starter tree. Categories you already have (same name, same place) are kept as they are. */
export function addStarterCategories(): number {
  let added = 0;
  const find = (name: string, parent: number | null) =>
    (db().prepare(`SELECT id FROM product_categories WHERE name = ? COLLATE NOCASE AND parent_id IS ?`).get(name, parent) as { id: number } | undefined)?.id;
  db().transaction(() => {
    for (const [top, subs] of Object.entries(STARTER)) {
      let pid = find(top, null);
      if (!pid) {
        pid = saveProductCategory({ name: top, parentId: null });
        added++;
      }
      for (const s of subs) {
        if (find(s, pid)) continue;
        saveProductCategory({ name: s, parentId: pid });
        added++;
      }
    }
  })();
  return added;
}
