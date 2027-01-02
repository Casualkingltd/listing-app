import { db, type Account } from "./db";
import { listingKeyFor } from "./channels";
import { getAccountSettings } from "./accountSettings";
import { LACKS_BARCODE, OnStandby } from "./onbuyBarcodes";

// Every listing is kept in the app. An account's backlog is every product with an approved
// listing for that account's marketplace that is not live on that account yet, for example
// a new account, or one back from suspension. It can be published in one go, or by itself
// a few at a time while "Publish the backlog automatically" is on.

export type BacklogItem = {
  id: number;
  sku: string;
  title: string | null;
  images: string;
  category_id: number | null;
  status: string | null; // this account's last publish result
  error: string | null;
  listing: "approved" | "draft" | "missing"; // this marketplace's listing
  standby: number; // OnBuy: ready, and waits only for its barcodes
};

/** 0 in an account's category list stands for products with no category. */
export const NO_CATEGORY = 0;

/** The categories this account sells, as picked on its page. Empty means every category. */
export function accountCategories(accountId: number): number[] {
  return (db().prepare(`SELECT category_id FROM account_categories WHERE account_id = ?`).all(accountId) as { category_id: number }[]).map((r) => r.category_id);
}

export function setAccountCategories(accountId: number, ids: number[]) {
  const d = db();
  d.transaction(() => {
    d.prepare(`DELETE FROM account_categories WHERE account_id = ?`).run(accountId);
    const ins = d.prepare(`INSERT OR IGNORE INTO account_categories (account_id, category_id) VALUES (?, ?)`);
    for (const id of ids) ins.run(accountId, id);
  })();
}

/** The picked categories with every sub-category under them, so picking "Men" also takes "Men > T-shirts". */
function categoryFilter(accountId: number): Set<number> | null {
  const picked = accountCategories(accountId);
  if (!picked.length) return null;
  const all = db().prepare(`SELECT id, parent_id FROM product_categories`).all() as { id: number; parent_id: number | null }[];
  const out = new Set(picked);
  for (let grew = true; grew; ) {
    grew = false;
    for (const c of all) if (c.parent_id != null && out.has(c.parent_id) && !out.has(c.id)) { out.add(c.id); grew = true; }
  }
  return out;
}

/** Whether this account sells products of this category (accounts with no categories picked sell everything). */
export function suitsAccount(accountId: number, categoryId: number | null): boolean {
  const cats = categoryFilter(accountId);
  return !cats || cats.has(categoryId ?? NO_CATEGORY);
}

export function skipBacklog(accountId: number, productIds: number[]) {
  const ins = db().prepare(`INSERT OR IGNORE INTO backlog_skips (account_id, product_id) VALUES (?, ?)`);
  for (const id of productIds) ins.run(accountId, id);
}

export function unskipBacklog(accountId: number, productIds: number[]) {
  const del = db().prepare(`DELETE FROM backlog_skips WHERE account_id = ? AND product_id = ?`);
  for (const id of productIds) del.run(accountId, id);
}

/** Products you chose to leave off this account. */
export function skippedFor(accountId: number): { id: number; sku: string; title: string | null }[] {
  return db()
    .prepare(`SELECT p.id, p.sku, p.title FROM backlog_skips s JOIN products p ON p.id = s.product_id WHERE s.account_id = ? ORDER BY s.created_at DESC, p.id DESC`)
    .all(accountId) as { id: number; sku: string; title: string | null }[];
}

/**
 * Every product you have approved for any marketplace counts as "listed by you". A new or
 * returning account of any marketplace gets all of them that suit it: an approved listing for its marketplace
 * goes as it is, an unapproved draft is approved on the way, and a missing one is written by AI first.
 * Products outside the account's categories, and ones you chose to leave off it, are not included.
 */
export function backlogFor(accountId: number, limit = 5000): BacklogItem[] {
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account | undefined;
  if (!a) return [];
  const rows = db()
    .prepare(
      `SELECT p.id, p.sku, p.title, p.images, p.category_id, t.status, t.error,
         CASE WHEN l.status = 'approved' THEN 'approved' WHEN l.id IS NOT NULL THEN 'draft' ELSE 'missing' END AS listing,
         ${a.channel === "onbuy" ? `COALESCE(t.queued, 0) = 1 AND l.status = 'approved' AND ${LACKS_BARCODE}` : "0"} AS standby
       FROM products p
       LEFT JOIN listings l ON l.product_id = p.id AND l.channel = ?
       LEFT JOIN listing_targets t ON t.product_id = p.id AND t.account_id = ?
       WHERE p.parent_id IS NULL AND p.sku_ok = 1
         AND EXISTS (SELECT 1 FROM listings x WHERE x.product_id = p.id AND x.status = 'approved')
         AND (t.status IS NULL OR t.status != 'listed')
         AND NOT EXISTS (SELECT 1 FROM backlog_skips s WHERE s.account_id = ? AND s.product_id = p.id)
       ORDER BY p.id DESC`,
    )
    .all(listingKeyFor(a.channel), accountId, accountId) as BacklogItem[];
  const cats = categoryFilter(accountId);
  const fits = cats ? rows.filter((r) => cats.has(r.category_id ?? NO_CATEGORY)) : rows;
  return fits.slice(0, limit);
}

/** Writes the one missing marketplace listing with AI, leaving every other listing as it is. */
export async function writeMissingListing(productId: number, channelKey: string) {
  const { getProduct } = await import("./products");
  const { generateListings } = await import("./ai");
  const { describeForAi, listCustomChannels } = await import("./prompts");
  const { listVariants, variantSummary } = await import("./variants");
  const p = getProduct(productId);
  if (!p) throw new Error("Product not found");
  const choice = p.prompt_choice ? JSON.parse(p.prompt_choice) : null;
  const { categoryPath } = await import("./categories");
  const { categoryText, perChannel } = describeForAi(choice, categoryPath(p.category_id));
  const custom = listCustomChannels().filter((c) => c.key === channelKey);
  const gen = await generateListings({
    sku: p.sku,
    images: p.images,
    sourceText: p.source_text,
    sourceUrl: p.source_url,
    notes: p.notes,
    sellPrice: p.sell_price,
    categoryText,
    channelText: perChannel,
    customChannels: custom.map((c) => ({ key: c.key, label: c.label, titleLimit: c.title_limit })),
    variantText: variantSummary(listVariants(p.id)),
    sizeChart: (await import("./sizeCharts")).parseChart(p.size_chart),
    defaultsText: (await import("./listingDefaults")).defaultsForAi(p.id),
    ownBrands: (await import("./listingDefaults")).ownBrandNames(p.id),
    refImages: (() => { try { return JSON.parse(p.ref_images || "[]") as string[]; } catch { return []; } })(),
    refText: p.ref_text ?? null,
    keywords: (await import("./keywords")).keywordsForAi((await import("./keywords")).getKeywords(p.id)),
  });
  let data: unknown;
  if (channelKey.startsWith("c_")) {
    const c = (gen.custom_channels ?? []).find((x) => x.channel_key === channelKey);
    if (c) {
      const { channel_key: _k, ...rest } = c;
      data = rest;
    }
  } else data = (gen as unknown as Record<string, unknown>)[channelKey];
  if (!data) throw new Error("The AI did not write this marketplace's listing.");
  db()
    .prepare(`INSERT INTO listings (product_id, channel, data, status) VALUES (?, ?, ?, 'approved') ON CONFLICT(product_id, channel) DO NOTHING`)
    .run(productId, channelKey, JSON.stringify(data));
  await (await import("./titleVariants")).ensureTitleVariants(productId, channelKey);
}

/** Makes sure the product has an approved listing for this marketplace. */
export async function readyListing(productId: number, channelKey: string, state: BacklogItem["listing"]) {
  if (state === "missing") await writeMissingListing(productId, channelKey);
  else if (state === "draft") db().prepare(`UPDATE listings SET status = 'approved', updated_at = datetime('now') WHERE product_id = ? AND channel = ?`).run(productId, channelKey);
}

export function backlogCounts(): Map<number, number> {
  const accounts = db().prepare(`SELECT id FROM accounts`).all() as { id: number }[];
  return new Map(accounts.map((a) => [a.id, backlogFor(a.id).length]));
}

/** Publishes up to `max` backlog products to a connected account. Products that failed before are skipped unless retry is set. */
export async function publishBacklog(accountId: number, max = 25, retry = false, only?: number[]) {
  const { publishTarget, isConnectable } = await import("./connectors");
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account | undefined;
  if (!a) throw new Error("Account not found");
  if (!isConnectable(a.channel)) throw new Error("This marketplace has no direct connection: use Export for this account.");
  if (!a.connected) throw new Error("Connect this account first.");
  if (!a.active) throw new Error("This account is marked as suspended / not in use.");
  const pick = only ? new Set(only) : null;
  const all = backlogFor(accountId);
  const items = all
    .filter((i) => !i.standby && (pick ? pick.has(i.id) : retry || i.status !== "error"))
    .slice(0, max);
  const ins = db().prepare(`INSERT OR IGNORE INTO listing_targets (product_id, account_id) VALUES (?, ?)`);
  let ok = 0;
  let standby = pick ? all.filter((i) => i.standby && pick.has(i.id)).length : 0; // ready, and waiting for barcodes
  const failed: string[] = [];
  for (const i of items) {
    ins.run(i.id, accountId);
    try {
      await readyListing(i.id, listingKeyFor(a.channel), i.listing);
      await publishTarget(i.id, accountId);
      ok++;
    } catch (e) {
      if (e instanceof OnStandby) {
        standby++;
        continue;
      }
      const msg = e instanceof Error ? e.message : String(e);
      failed.push(`${i.sku}: ${msg}`);
      db().prepare(`UPDATE listing_targets SET status = 'error', error = ? WHERE product_id = ? AND account_id = ?`).run(msg, i.id, accountId);
    }
  }
  return { ok, standby, failed, left: backlogFor(accountId).filter((i) => i.status !== "error" && !i.standby).length };
}

/** Scheduler: accounts with automatic backlog publishing get a few listings a minute. */
let busy = false;
export async function backlogTick() {
  if (busy) return;
  busy = true;
  try {
    // Listings you asked for while the account was not live yet.
    const queued = db()
      .prepare(
        `SELECT t.product_id, t.account_id, a.channel FROM listing_targets t JOIN accounts a ON a.id = t.account_id JOIN products p ON p.id = t.product_id
         WHERE t.queued = 1 AND a.connected = 1 AND a.active = 1 AND p.sku_ok = 1 AND (t.status IS NULL OR t.status NOT IN ('listed','error'))
           AND NOT (a.channel = 'onbuy' AND ${LACKS_BARCODE}) LIMIT 5`,
      )
      .all() as { product_id: number; account_id: number; channel: string }[];
    for (const q of queued) {
      const { publishTarget, saveStartError } = await import("./connectors");
      await publishTarget(q.product_id, q.account_id).catch((e) => {
        db().prepare(`UPDATE listing_targets SET queued = 0 WHERE product_id = ? AND account_id = ?`).run(q.product_id, q.account_id);
        // An OnBuy listing that leaves standby and does not get there says why.
        if (q.channel === "onbuy") saveStartError(q.product_id, q.account_id, e);
      });
    }
    const accounts = db().prepare(`SELECT id FROM accounts WHERE connected = 1 AND active = 1`).all() as { id: number }[];
    for (const a of accounts) {
      if ((getAccountSettings(a.id) as Record<string, string>).auto_backlog !== "1") continue;
      await publishBacklog(a.id, 5).catch(() => {});
    }
  } finally {
    busy = false;
  }
}

/** For marketplaces without a direct connection: gets listings ready (written / approved) so Export includes them. */
export async function prepareBacklog(accountId: number, max = 25, only?: number[]) {
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account | undefined;
  if (!a) throw new Error("Account not found");
  const key = listingKeyFor(a.channel);
  const ins = db().prepare(`INSERT OR IGNORE INTO listing_targets (product_id, account_id) VALUES (?, ?)`);
  const pick = only ? new Set(only) : null;
  const mine = backlogFor(accountId).filter((x) => !pick || pick.has(x.id));
  for (const i of mine.filter((x) => x.listing === "approved")) ins.run(i.id, accountId);
  const items = mine.filter((i) => i.listing !== "approved").slice(0, max);
  let ok = 0;
  const failed: string[] = [];
  for (const i of items) {
    try {
      ins.run(i.id, accountId);
      await readyListing(i.id, key, i.listing);
      ok++;
    } catch (e) {
      failed.push(`${i.sku}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { ok, failed, left: backlogFor(accountId).filter((i) => i.listing !== "approved").length };
}

/** After uploading the export file by hand: the ready ones count as live on this account. */
export function markBacklogUploaded(accountId: number) {
  const a = db().prepare(`SELECT channel FROM accounts WHERE id = ?`).get(accountId) as { channel: string } | undefined;
  if (!a) return 0;
  const ready = backlogFor(accountId).filter((i) => i.listing === "approved");
  const st = db().prepare(
    `INSERT INTO listing_targets (product_id, account_id, status, published_at) VALUES (?, ?, 'listed', datetime('now'))
     ON CONFLICT(product_id, account_id) DO UPDATE SET status = 'listed', error = NULL, published_at = datetime('now')`,
  );
  for (const i of ready) st.run(i.id, accountId);
  return ready.length;
}
