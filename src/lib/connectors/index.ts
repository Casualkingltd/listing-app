import { db, type Account } from "../db";
import { getListings, getProduct } from "../products";
import { listingKeyFor } from "../channels";
import { listingForAccount } from "../accountSettings";
import { insertOrder, type NormalOrder } from "../orders";
import { getSettings } from "../settings";
import { log, appUrl, type PublishInput, type PublishResult } from "./common";
import { ebayConfigured, ebayFetchOrders, ebayPublish, ebaySendTracking, ebayUpdateStock } from "./ebay";
import { etsyConfigured, etsyFetchOrders, etsyPublish, etsySendTracking, etsyUpdateStock } from "./etsy";
import { amazonConfigured, amazonFetchOrders, amazonPublish, amazonSendTracking, amazonUpdateStock } from "./amazon";
import { clickDropConfigured, clickDropCreate, clickDropStatus, type CdOrder } from "./clickdrop";

export const CONNECTABLE = ["ebay", "etsy", "amazon"] as const;
export type Connectable = (typeof CONNECTABLE)[number];
export const isConnectable = (c: string): c is Connectable => (CONNECTABLE as readonly string[]).includes(c);

export function appKeysReady(channel: string) {
  return channel === "ebay" ? ebayConfigured() : channel === "etsy" ? etsyConfigured() : channel === "amazon" ? amazonConfigured() : false;
}

// ---------- Publishing ----------

export async function publishTarget(productId: number, accountId: number): Promise<PublishResult> {
  const p = getProduct(productId);
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account | undefined;
  if (!p || !a) throw new Error("Product or account not found");
  if (!isConnectable(a.channel)) throw new Error("This marketplace has no direct connection yet; use Export.");
  if (!a.connected) throw new Error("This account is not connected yet.");
  const l = getListings(p.id)[listingKeyFor(a.channel)];
  if (!l) throw new Error("No listing written for this marketplace yet.");
  if (l.status !== "approved") throw new Error("Approve the listing for this marketplace first.");
  const t = db().prepare(`SELECT external_id, offer_id FROM listing_targets WHERE product_id = ? AND account_id = ?`).get(p.id, a.id) as
    | { external_id: string | null; offer_id: string | null }
    | undefined;
  const applied = listingForAccount({ accountId: a.id, accountChannel: a.channel, productId: p.id, sellPrice: p.sell_price, masterBrand: p.master?.brand ?? null, listing: l.parsed });
  const base = appUrl();
  const input: PublishInput = {
    accountId: a.id,
    productId: p.id,
    sku: p.sku,
    quantity: Math.max(0, p.stock_qty),
    price: applied.extra.Price === "" ? null : Number(applied.extra.Price),
    listing: applied.listing,
    extra: applied.extra,
    master: p.master as unknown as Record<string, unknown>,
    imageUrls: p.images.map((n) => `${base}/files/${listingKeyFor(a.channel)}/${n}`),
    offerId: t?.offer_id,
    externalId: t?.external_id,
  };
  try {
    const r = a.channel === "ebay" ? await ebayPublish(input) : a.channel === "etsy" ? await etsyPublish(input) : await amazonPublish(input);
    db()
      .prepare(
        `INSERT INTO listing_targets (product_id, account_id, status, external_id, offer_id, error, published_at, pushed_qty) VALUES (?, ?, 'listed', ?, ?, NULL, datetime('now'), ?)
         ON CONFLICT(product_id, account_id) DO UPDATE SET status = 'listed', external_id = excluded.external_id, offer_id = excluded.offer_id, error = NULL, published_at = excluded.published_at, pushed_qty = excluded.pushed_qty`,
      )
      .run(p.id, a.id, r.externalId, r.offerId ?? null, input.quantity);
    log(a.id, "publish", `Listed ${p.sku}`);
    return r;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    db()
      .prepare(`INSERT INTO listing_targets (product_id, account_id, status, error) VALUES (?, ?, 'error', ?) ON CONFLICT(product_id, account_id) DO UPDATE SET status = 'error', error = excluded.error`)
      .run(p.id, a.id, msg);
    log(a.id, "publish", `${p.sku}: ${msg}`, false);
    throw e;
  }
}

/** Publishes a product to every selected, connected account. */
export async function publishAll(productId: number) {
  const rows = db()
    .prepare(
      `SELECT t.account_id FROM listing_targets t JOIN accounts a ON a.id = t.account_id
       WHERE t.product_id = ? AND a.connected = 1 AND a.active = 1 AND a.channel IN ('ebay','etsy','amazon')`,
    )
    .all(productId) as { account_id: number }[];
  const results: { accountId: number; ok: boolean; message: string }[] = [];
  for (const r of rows) {
    try {
      await publishTarget(productId, r.account_id);
      results.push({ accountId: r.account_id, ok: true, message: "Listed" });
    } catch (e) {
      results.push({ accountId: r.account_id, ok: false, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return results;
}

// ---------- Stock sync ----------

/** Sends the current stock count to every listing whose last sent count differs. */
export async function pushStock(accountId: number) {
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account;
  const rows = db()
    .prepare(
      `SELECT t.product_id, t.external_id, t.offer_id, p.sku, p.stock_qty, p.sell_price FROM listing_targets t JOIN products p ON p.id = t.product_id
       WHERE t.account_id = ? AND t.status = 'listed' AND (t.pushed_qty IS NULL OR t.pushed_qty != MAX(p.stock_qty, 0))`,
    )
    .all(accountId) as { product_id: number; external_id: string; offer_id: string | null; sku: string; stock_qty: number; sell_price: number | null }[];
  if (!rows.length) return 0;
  const items = rows.map((r) => ({ sku: r.sku, quantity: Math.max(0, r.stock_qty), offerId: r.offer_id, externalId: r.external_id, productType: r.offer_id }));
  if (a.channel === "ebay") await ebayUpdateStock(accountId, items);
  else if (a.channel === "etsy") await etsyUpdateStock(accountId, items);
  else if (a.channel === "amazon") await amazonUpdateStock(accountId, items);
  const upd = db().prepare(`UPDATE listing_targets SET pushed_qty = ? WHERE product_id = ? AND account_id = ?`);
  for (const r of rows) upd.run(Math.max(0, r.stock_qty), r.product_id, accountId);
  log(accountId, "stock", `Updated stock for ${rows.length} listing(s)`);
  return rows.length;
}

// ---------- Orders and tracking ----------

export async function pullOrders(accountId: number) {
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account & { last_order_time: string | null };
  const since = a.last_order_time ? new Date(new Date(a.last_order_time).getTime() - 30 * 60_000) : new Date(Date.now() - 3 * 24 * 3600_000);
  const started = new Date().toISOString();
  let orders: NormalOrder[] = [];
  if (a.channel === "ebay") orders = await ebayFetchOrders(accountId, since);
  else if (a.channel === "etsy") orders = await etsyFetchOrders(accountId, since);
  else if (a.channel === "amazon") orders = await amazonFetchOrders(accountId, since);
  let added = 0;
  for (const o of orders) if (insertOrder(o, accountId).added) added++;
  db().prepare(`UPDATE accounts SET last_order_time = ? WHERE id = ?`).run(started, accountId);
  if (added) log(accountId, "orders", `${added} new order(s)`);
  return added;
}

export async function pushTracking(accountId: number) {
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account;
  const orders = db()
    .prepare(`SELECT id, order_ref, tracking_number, carrier, shipped_at FROM orders WHERE account_id = ? AND status = 'shipped' AND tracking_sent = 0 AND tracking_number IS NOT NULL`)
    .all(accountId) as { id: number; order_ref: string; tracking_number: string; carrier: string | null; shipped_at: string | null }[];
  let sent = 0;
  for (const o of orders) {
    const lines = db().prepare(`SELECT external_line_id, qty FROM order_items WHERE order_id = ?`).all(o.id) as { external_line_id: string | null; qty: number }[];
    try {
      if (a.channel === "ebay") await ebaySendTracking(accountId, o, lines);
      else if (a.channel === "etsy") await etsySendTracking(accountId, o);
      else if (a.channel === "amazon") await amazonSendTracking(accountId, o, lines);
      db().prepare(`UPDATE orders SET tracking_sent = 1, tracking_error = NULL WHERE id = ?`).run(o.id);
      sent++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      db().prepare(`UPDATE orders SET tracking_error = ? WHERE id = ?`).run(msg, o.id);
      log(accountId, "tracking", `${o.order_ref}: ${msg}`, false);
    }
  }
  if (sent) log(accountId, "tracking", `Sent tracking for ${sent} order(s)`);
  return sent;
}

/** One full sync of every connected account: orders in, then stock out to all, then tracking. */
export async function syncAll() {
  const accounts = db()
    .prepare(`SELECT * FROM accounts WHERE connected = 1 AND active = 1 AND channel IN ('ebay','etsy','amazon')`)
    .all() as Account[];
  // Orders first from every account, so a sale on one account lowers stock on all the others in the same run.
  for (const a of accounts) {
    try {
      await pullOrders(a.id);
    } catch (e) {
      log(a.id, "orders", e instanceof Error ? e.message : String(e), false);
    }
  }
  for (const a of accounts) {
    try {
      await pushStock(a.id);
      await pushTracking(a.id);
      db().prepare(`UPDATE accounts SET last_sync = datetime('now'), sync_error = NULL WHERE id = ?`).run(a.id);
    } catch (e) {
      log(a.id, "stock", e instanceof Error ? e.message : String(e), false);
    }
  }
  if (clickDropConfigured()) {
    try {
      await clickDropFetchTracking();
    } catch (e) {
      log(null, "clickdrop", e instanceof Error ? e.message : String(e), false);
    }
  }
}

// ---------- Royal Mail Click & Drop ----------

export async function sendBatchToClickDrop(batchId: number) {
  const s = getSettings();
  const defW = Number(s.default_weight_g) || 100;
  const orders = db()
    .prepare(`SELECT * FROM orders WHERE shipping_batch_id = ? AND status = 'labelling' AND clickdrop_id IS NULL AND courier_id IN (SELECT id FROM couriers WHERE name LIKE '%Royal Mail%' OR name LIKE '%Click%')`)
    .all(batchId) as (Record<string, string | number | null> & { id: number })[];
  if (!orders.length) return { sent: 0, failed: [] as string[] };
  const payload: CdOrder[] = orders.map((o) => {
    const items = db()
      .prepare(`SELECT oi.sku, oi.title, oi.qty, oi.price, p.weight_g FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?`)
      .all(o.id) as { sku: string | null; title: string | null; qty: number; price: number | null; weight_g: number | null }[];
    const sub = items.reduce((t, i) => t + (i.price ?? 0) * i.qty, 0);
    const weight = items.reduce((t, i) => t + (i.weight_g ?? defW) * i.qty, 0);
    return {
      orderReference: String(o.order_ref),
      recipient: {
        address: {
          fullName: String(o.buyer_name ?? ""),
          addressLine1: String(o.address1 ?? ""),
          addressLine2: (o.address2 as string) || undefined,
          addressLine3: (o.address3 as string) || undefined,
          city: String(o.city ?? ""),
          county: (o.county as string) || undefined,
          postcode: String(o.postcode ?? ""),
          countryCode: String(o.country || "GB"),
        },
        phoneNumber: (o.phone as string) || undefined,
        emailAddress: (o.email as string) || undefined,
      },
      orderDate: new Date(String(o.order_date).replace(" ", "T") + "Z").toISOString(),
      subtotal: Math.round(sub * 100) / 100,
      shippingCostCharged: 0,
      total: Number(o.total ?? sub),
      packages: [
        {
          weightInGrams: Math.max(1, Math.round(weight)),
          packageFormatIdentifier: /letter/i.test(s.default_package) ? "largeLetter" : "smallParcel",
          contents: items.map((i) => ({ name: (i.title || i.sku || "Item").slice(0, 800), SKU: i.sku ?? undefined, quantity: i.qty, unitValue: i.price ?? 0, unitWeightInGrams: i.weight_g ?? defW })),
        },
      ],
    };
  });
  const r = await clickDropCreate(payload);
  const upd = db().prepare(`UPDATE orders SET clickdrop_id = ? WHERE order_ref = ? AND shipping_batch_id = ?`);
  for (const c of r.createdOrders ?? []) upd.run(String(c.orderIdentifier), c.orderReference, batchId);
  const failed = (r.failedOrders ?? []).map((f) => `${f.order.orderReference}: ${f.errors.map((e) => e.errorMessage).join(", ")}`);
  log(null, "clickdrop", `Sent ${r.successCount} order(s) to Click & Drop${failed.length ? `, ${failed.length} failed` : ""}`, !failed.length);
  return { sent: r.successCount, failed };
}

/** Picks up tracking numbers for orders sent to Click & Drop once their labels are printed. */
export async function clickDropFetchTracking() {
  const rows = db().prepare(`SELECT id, clickdrop_id FROM orders WHERE clickdrop_id IS NOT NULL AND status = 'labelling'`).all() as { id: number; clickdrop_id: string }[];
  if (!rows.length) return 0;
  const st = await clickDropStatus(rows.map((r) => r.clickdrop_id));
  let n = 0;
  const upd = db().prepare(
    `UPDATE orders SET tracking_number = ?, carrier = 'Royal Mail', status = 'shipped', shipped_at = COALESCE(?, datetime('now')), tracking_sent = 0 WHERE clickdrop_id = ?`,
  );
  for (const s of st) {
    if (!s.trackingNumber) continue;
    upd.run(s.trackingNumber, (s.shippedOn || s.despatchedOn || "").replace("T", " ").slice(0, 19) || null, String(s.orderIdentifier));
    n++;
  }
  if (n) log(null, "clickdrop", `Tracking received for ${n} order(s)`);
  return n;
}

/** Stock only: cheap when nothing changed, so it runs every minute. */
export async function pushStockAll() {
  const accounts = db()
    .prepare(`SELECT id FROM accounts WHERE connected = 1 AND active = 1 AND channel IN ('ebay','etsy','amazon')`)
    .all() as { id: number }[];
  for (const a of accounts) {
    try {
      await pushStock(a.id);
    } catch (e) {
      log(a.id, "stock", e instanceof Error ? e.message : String(e), false);
    }
  }
}

export function syncLog(accountId: number | null, limit = 30) {
  return db()
    .prepare(`SELECT * FROM sync_log WHERE ${accountId == null ? "account_id IS NULL" : "account_id = ?"} ORDER BY id DESC LIMIT ${limit}`)
    .all(...(accountId == null ? [] : [accountId])) as { id: number; account_id: number | null; kind: string; message: string; ok: number; created_at: string }[];
}
