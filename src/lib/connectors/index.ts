import { keptSkuPrice, targetPriceFor } from "../profit";
import { repricedPrice } from "../competitors";
import { checkForAmazon, offAmazon } from "../amazonPhotos";
import { idFromOrderNo, orderNo } from "@/lib/orderNo";
import { db, type Account } from "../db";
import { readBuyer } from "../secrets";
import { allOrders, auditExternal, kindsOf, shown } from "../audit";
import { getListings, getProduct, imagesForChannel } from "../products";
import { listingKeyFor, marketplaceLabel } from "../channels";
import { channelImage } from "../imagePresets";
import { accountSku, applyPrice, bufferedQty, getAccountSettings, getTargetOverrides, isFba, listingForAccount } from "../accountSettings";
import { listVariants, stockSignature } from "../variants";
import { listedQty } from "../stockControl";
import { ensureTitleVariants } from "../titleVariants";
import { goodsNotNeeded } from "../purchasing";
import { cancelOrder, insertOrder, removeDuplicateOrders, type NormalOrder } from "../orders";
import { getSettings, productDefaults } from "../settings";
import { parseJson, type Basics } from "../basics";
import { productChannelFields } from "../channelFields";
import { categoryForPublish } from "../categories";
import { log, appUrl, carrierName, type AccountValues, type Dispatched, type OpenOrder, type PublishInput, type PublishResult } from "./common";
import { ebayCheckValues, ebayConfigured, ebayDispatched, ebayFetchOrders, ebayFillOrderImages, ebayPublish, ebaySendTracking, ebayUpdateStock } from "./ebay";
import { etsyDispatched, etsyFetchOrders, etsyPublish, etsySendTracking, etsyUpdateStock } from "./etsy";
import { amazonCheckFamily, amazonCheckValues, amazonConfigured, amazonDispatched, amazonFetchOrders, amazonPublish, amazonSendTracking, amazonUpdateStock } from "./amazon";
import { tiktokConfigured, tiktokDispatched, tiktokFetchOrders, tiktokPublish, tiktokSendTracking, tiktokUpdateStock } from "./tiktok";
import { temuCheckNew, temuDispatched, temuFetchOrders, temuPublish, temuSendTracking, temuUpdateStock } from "./temu";
import { onbuyCheckNew, onbuyDispatched, onbuyFetchOrders, onbuyPublish, onbuySendTracking, onbuyUpdateStock } from "./onbuy";
import { missingBarcodes, onbuyBarcode, OnStandby } from "../onbuyBarcodes";
import { clickDropConfigured, clickDropCreate, clickDropKey, clickDropStatus, type CdOrder } from "./clickdrop";
import { clickDropKeys, shippingAccountName } from "../shippingAccounts";
import { colourGallery, colourOf, parseColourPhotos, skuPhotosByColour } from "../colourPhotos";

export const CONNECTABLE = ["ebay", "etsy", "amazon", "tiktok", "temu", "onbuy"] as const;
export type Connectable = (typeof CONNECTABLE)[number];
export const isConnectable = (c: string): c is Connectable => (CONNECTABLE as readonly string[]).includes(c);

export function appKeysReady(channel: string) {
  return channel === "ebay" ? ebayConfigured() : channel === "amazon" ? amazonConfigured() : channel === "tiktok" ? tiktokConfigured() : channel === "etsy" || channel === "temu" || channel === "onbuy"; // their keys are typed on each account's page
}

// ---------- Publishing ----------

/** The product's parcel size in cm, or null when any side is missing. */
function packageCm(raw: string | null | undefined) {
  try {
    const k = JSON.parse(raw || "null") as { l: string; w: string; h: string; unit: string } | null;
    if (!k) return null;
    const f = k.unit === "mm" ? 0.1 : k.unit === "in" ? 2.54 : 1;
    const [l, w, h] = [k.l, k.w, k.h].map((x) => Math.round(Number(String(x).replace(",", ".")) * f * 10) / 10);
    return l > 0 && w > 0 && h > 0 ? { l, w, h } : null;
  } catch {
    return null;
  }
}

/** Makes the channel-ready version of each photo (a few at a time), so marketplaces get them at once. */
async function warmPhotos(urls: string[]) {
  const todo = [...new Set(urls)]
    .map((u) => u.match(/\/files\/([^/]+)\/([^/?#]+)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => [m[1], decodeURIComponent(m[2])] as const);
  for (let i = 0; i < todo.length; i += 4) {
    await Promise.all(todo.slice(i, i + 4).map(([ch, name]) => channelImage(ch, name).catch(() => null)));
  }
}

/** The product's basics, with Settings → Product defaults (e.g. country of origin) for any left empty. */
function basicsWithDefaults(raw: string | null | undefined): PublishInput["basics"] {
  const b = parseJson<Basics>(raw ?? null) ?? {};
  const d = productDefaults();
  return { material: b.material || d.material, origin: b.origin || (b.no_origin ? "" : d.origin), care: b.care || d.care, target: b.target || d.target, features: b.features, size: b.size };
}

/** What is sent to one account for a product. check: only to look at its values, so approvals are not needed. */
async function buildInput(productId: number, accountId: number, check = false) {
  const p = getProduct(productId);
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account | undefined;
  if (!p || !a) throw new Error("Product or account not found");
  if (!isConnectable(a.channel)) throw new Error("This marketplace has no direct connection yet; use Export.");
  if (!a.connected) throw new Error("This account is not connected yet.");
  if (!check && p.sku_ok === 0) throw new Error("The SKUs are not approved yet. Press Approve all channels, or Fix the SKUs.");
  const l = getListings(p.id)[listingKeyFor(a.channel)];
  if (!l) throw new Error("No listing written for this marketplace yet.");
  if (!check && l.status !== "approved") throw new Error("Approve the listing for this marketplace first.");
  const t = db().prepare(`SELECT external_id, offer_id, sku_prefix, status FROM listing_targets WHERE product_id = ? AND account_id = ?`).get(p.id, a.id) as
    | { external_id: string | null; offer_id: string | null; sku_prefix: string | null; status: string | null }
    | undefined;
  // Each account of the same marketplace gets its own wording of the title (Settings → Listing defaults).
  await ensureTitleVariants(p.id, listingKeyFor(a.channel));
  const applied = listingForAccount({ accountId: a.id, accountChannel: a.channel, productId: p.id, sellPrice: p.sell_price, masterBrand: p.master?.brand ?? null, listing: l.parsed });
  // A target profit (% or £) is worked out now from today's cost, fees and postage, as Price and profit shows it.
  const targetNow = targetPriceFor(p.id, a, { cost_price: p.cost_price, weight_g: p.weight_g, package: p.package, ship_cost: p.ship_cost });
  if (targetNow != null) (applied.extra as Record<string, unknown>).Price = targetNow;
  // Price check (Home / Price watch): the price it set for this account wins, for every variation too.
  const repriced = repricedPrice(p.id, a.id);
  if (repriced != null) (applied.extra as Record<string, unknown>).Price = repriced;
  const base = appUrl();
  const kids = listVariants(p.id);
  if (kids.length && a.channel === "etsy") throw new Error("This product has variations. Direct publishing of variations works for eBay, Amazon, TikTok, Temu and OnBuy now; for Etsy use Export for the moment.");
  const accSettings = getAccountSettings(a.id);
  // A listing keeps the SKU prefix it was first published with; new listings use the account's current one.
  const prefix = t?.status === "listed" && t.sku_prefix != null ? t.sku_prefix : accSettings.sku_prefix ?? "";
  // Photos picked for a variation (e.g. the black joggers) belong to that colour only. Each variation
  // shows its own photo first, then only the general photos (infographics, size guide, all-colour shots).
  const channelKey = listingKeyFor(a.channel);
  const colourMap = parseColourPhotos(p.colour_photos);
  let only: Record<string, string> = {};
  try {
    only = p.channel_only ? JSON.parse(p.channel_only) : {};
  } catch {}
  const allPhotos = [...new Set([...p.images, ...Object.values(colourMap).flat(), ...kids.map((k) => k.image).filter((i): i is string => !!i)])].filter((n) => !only[n] || only[n] === channelKey);
  // Amazon refuses photos with seller or delivery badges: ones not looked at yet are checked now, and those are left off.
  if (a.channel === "amazon" && !check) await checkForAmazon(allPhotos);
  const off = a.channel === "amazon" ? offAmazon(allPhotos) : {};
  const channelImgs = imagesForChannel(p, channelKey);
  // Photos for each colour (Photos tab → Variation photos): that colour's own photo first, then its detail photos.
  // A colour not arranged there gets its SKU photo, then only the general photos (never other colours' photos).
  const skuPhotos = skuPhotosByColour(kids);
  const kidImgs = new Set(kids.map((k) => k.image).filter((i): i is string => !!i));
  // OnBuy takes photos of 500 to 1000 pixels only, so it gets its own size of the shared photos.
  const urlOf = (n: string) => (a.channel === "onbuy" ? `${base}/files/onbuy/${n}.jpg` : `${base}/files/${channelKey}/${n}`);
  const galleryOf = (k: { image?: string | null; options: Record<string, string> }) => {
    const c = colourOf(k.options);
    if (!c) return k.image && !(k.image in off) ? [k.image, ...channelImgs.filter((n) => !kidImgs.has(n))] : channelImgs;
    const g = colourGallery(c, colourMap, channelImgs, skuPhotos).photos.filter((n) => (!only[n] || only[n] === channelKey) && !(n in off));
    return g.length ? g : channelImgs;
  };
  // A fixed £ price typed for this product on this account (Price and profit, "Price £") goes to every variation too.
  const over = getTargetOverrides(p.id, a.id) as { price?: string; target_pct?: string; target_gbp?: string };
  const fixedPrice = over.price && !over.target_pct && !over.target_gbp && Number(over.price) > 0 ? Number(over.price) : null;
  const input: PublishInput = {
    accountId: a.id,
    productId: p.id,
    sku: accountSku(p.sku, prefix),
    quantity: bufferedQty(listedQty(p), accSettings),
    price: applied.extra.Price === "" ? null : Number(applied.extra.Price),
    listing: applied.listing,
    extra: applied.extra,
    master: p.master as unknown as Record<string, unknown>,
    imageUrls: channelImgs.map(urlOf),
    offerId: t?.offer_id,
    externalId: t?.external_id,
    weightG: p.weight_g,
    packageCm: packageCm(p.package),
    ean: a.channel === "onbuy" ? onbuyBarcode(p) : p.ean ?? null,
    basics: basicsWithDefaults(p.basics),
    channelFields: productChannelFields(p.channel_fields),
    category: categoryForPublish(p.category_id, a.id, a.channel),
    variants: kids.map((k) => ({
      sku: accountSku(k.sku, prefix), quantity: bufferedQty(listedQty(k), accSettings), price: repriced ?? targetPriceFor(p.id, a, { cost_price: k.cost_price ?? p.cost_price, weight_g: k.weight_g ?? p.weight_g, package: p.package, ship_cost: p.ship_cost }) ?? keptSkuPrice(p.id, a.id, k.id) ?? fixedPrice ?? applyPrice(k.sell_price ?? p.sell_price, accSettings), options: k.options, ean: a.channel === "onbuy" ? onbuyBarcode(k) : k.ean ?? null, weightG: k.weight_g ?? p.weight_g,
      imageUrl: galleryOf(k)[0] ? urlOf(galleryOf(k)[0]) : null,
      imageUrls: galleryOf(k).slice(0, 24).map(urlOf),
    })),
  };
  return { p, a, input, kids, prefix };
}

/** OnBuy refuses products without barcodes, so one that lacks any is never sent: it goes on standby until they are saved. */
function holdForBarcodes(productId: number, accountId: number) {
  const t = db().prepare(`SELECT status FROM listing_targets WHERE product_id = ? AND account_id = ?`).get(productId, accountId) as { status: string | null } | undefined;
  if (t?.status === "listed") return;
  const n = missingBarcodes(productId).length;
  if (!n) return;
  db()
    .prepare(`INSERT INTO listing_targets (product_id, account_id, queued) VALUES (?, ?, 1) ON CONFLICT(product_id, account_id) DO UPDATE SET queued = 1, status = 'selected', error = NULL`)
    .run(productId, accountId);
  throw new OnStandby(`On standby: ${n} barcode(s) needed before OnBuy takes it.`);
}

export async function publishTarget(productId: number, accountId: number): Promise<PublishResult> {
  const { p, a, input, kids, prefix } = await buildInput(productId, accountId);
  if (a.channel === "onbuy") holdForBarcodes(p.id, a.id);
  // Marketplaces fetch every photo at once and give up on slow ones (eBay: error 25001), so the
  // channel-ready versions are made here first and are then served straight from disk.
  await warmPhotos([...input.imageUrls, ...(input.variants ?? []).flatMap((v) => [...(v.imageUrls ?? []), ...(v.imageUrl ? [v.imageUrl] : [])])]);
  try {
    const r = a.channel === "ebay" ? await ebayPublish(input) : a.channel === "etsy" ? await etsyPublish(input) : a.channel === "tiktok" ? await tiktokPublish(input) : a.channel === "temu" ? await temuPublish(input) : a.channel === "onbuy" ? await onbuyPublish(input) : await amazonPublish(input);
    db()
      .prepare(
        `INSERT INTO listing_targets (product_id, account_id, status, external_id, offer_id, error, published_at, pushed_qty) VALUES (?, ?, 'listed', ?, ?, NULL, datetime('now'), ?)
         ON CONFLICT(product_id, account_id) DO UPDATE SET status = 'listed', external_id = excluded.external_id, offer_id = excluded.offer_id, error = NULL, published_at = excluded.published_at, pushed_qty = excluded.pushed_qty, queued = 0`,
      )
      .run(p.id, a.id, r.externalId, r.offerId ?? null, listedQty(p));
    db().prepare(`UPDATE listing_targets SET sku_prefix = ? WHERE product_id = ? AND account_id = ?`).run(prefix, p.id, a.id);
    if (kids.length) db().prepare(`UPDATE listing_targets SET pushed_sig = ? WHERE product_id = ? AND account_id = ?`).run(stockSignature(p.id), p.id, a.id);
    log(a.id, "publish", `Listed ${p.sku}`);
    return r;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    db()
      .prepare(`INSERT INTO listing_targets (product_id, account_id, status, error) VALUES (?, ?, 'error', ?) ON CONFLICT(product_id, account_id) DO UPDATE SET status = CASE WHEN status = 'listed' AND ? THEN status ELSE 'error' END, error = excluded.error`)
      // Temu and OnBuy often refuse a change while they work on the last one: the listing is still live there, so its stock must keep going out.
      .run(p.id, a.id, msg, a.channel === "temu" || a.channel === "onbuy" ? 1 : 0);
    log(a.id, "publish", `${p.sku}: ${msg}`, false);
    throw e;
  }
}

/** Each ticked, connected eBay and Amazon account: the product's values its category does not take as they are,
 *  and what ListFlow sends instead (matched by rules, then by the AI), or that nothing matches. */
export async function checkValues(productId: number): Promise<AccountValues[]> {
  const rows = db()
    .prepare(
      `SELECT a.id, a.name, a.channel FROM listing_targets t JOIN accounts a ON a.id = t.account_id
       WHERE t.product_id = ? AND a.connected = 1 AND a.channel IN ('ebay','amazon') ORDER BY a.channel, a.name`,
    )
    .all(productId) as { id: number; name: string; channel: string }[];
  const out: AccountValues[] = [];
  for (const r of rows) {
    const label = `${r.channel === "ebay" ? "eBay" : "Amazon"}: ${r.name}`;
    try {
      const { input } = await buildInput(productId, r.id, true);
      out.push({ accountId: r.id, account: label, rows: r.channel === "ebay" ? await ebayCheckValues(input) : await amazonCheckValues(input) });
    } catch (e) {
      out.push({ accountId: r.id, account: label, rows: [], error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

/** Asks Amazon how a product's listing stands: ASINs, variations linked to the main listing, problems. */
export async function checkAmazonListing(productId: number, accountId: number) {
  const p = getProduct(productId);
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account | undefined;
  if (!p || !a || a.channel !== "amazon") throw new Error("Not an Amazon listing.");
  const t = db().prepare(`SELECT sku_prefix FROM listing_targets WHERE product_id = ? AND account_id = ?`).get(p.id, a.id) as { sku_prefix: string | null } | undefined;
  const prefix = t?.sku_prefix ?? getAccountSettings(a.id).sku_prefix ?? "";
  const kids = listVariants(p.id).map((k) => ({ sku: accountSku(k.sku, prefix), label: `${accountSku(k.sku, prefix)} (${Object.values(k.options).join(" / ")})` }));
  const r = await amazonCheckFamily(a.id, accountSku(p.sku, prefix), kids);
  log(a.id, "check", `${p.sku}: ${r}`);
  return r;
}

// ---------- Publishing in the background ----------
// A product with many variations takes minutes (every photo, item and offer), longer than a web
// request may wait. Publish starts the work here and the product page follows it.

const running = new Set<string>();

/** Keeps a publish error on the listing (publishTarget saves the marketplace's own; this also keeps checks
 *  like "Approve the listing first"). A live listing stays live, with the error shown under it. */
export function saveStartError(productId: number, accountId: number, e: unknown) {
  if (e instanceof OnStandby) return;
  const msg = e instanceof Error ? e.message : String(e);
  db()
    .prepare(`UPDATE listing_targets SET error = ?, status = CASE WHEN status = 'listed' THEN status ELSE 'error' END WHERE product_id = ? AND account_id = ?`)
    .run(msg, productId, accountId);
}

/** Starts publishing to one account in the background. False if it is already running. */
export function startPublish(productId: number, accountId: number): boolean {
  const key = `${productId}:${accountId}`;
  if (running.has(key)) return false;
  running.add(key);
  db()
    .prepare(`INSERT INTO listing_targets (product_id, account_id, publishing_at) VALUES (?, ?, datetime('now')) ON CONFLICT(product_id, account_id) DO UPDATE SET publishing_at = excluded.publishing_at`)
    .run(productId, accountId);
  void publishTarget(productId, accountId)
    .catch((e) => saveStartError(productId, accountId, e))
    .finally(() => {
      running.delete(key);
      db().prepare(`UPDATE listing_targets SET publishing_at = NULL WHERE product_id = ? AND account_id = ?`).run(productId, accountId);
    });
  return true;
}

/** Starts publishing to every ticked, live account, one after another, in the background. Returns how many. */
export function startPublishAll(productId: number) {
  db()
    .prepare(
      `UPDATE listing_targets SET queued = 1 WHERE product_id = ? AND (status IS NULL OR status != 'listed')
       AND account_id IN (SELECT id FROM accounts WHERE channel IN ('ebay','etsy','amazon','tiktok','temu','onbuy') AND (connected = 0 OR active = 0))`,
    )
    .run(productId);
  const rows = (db()
    .prepare(
      `SELECT t.account_id FROM listing_targets t JOIN accounts a ON a.id = t.account_id
       WHERE t.product_id = ? AND a.connected = 1 AND a.active = 1 AND a.channel IN ('ebay','etsy','amazon','tiktok','temu','onbuy')`,
    )
    .all(productId) as { account_id: number }[]).filter((r) => !running.has(`${productId}:${r.account_id}`));
  const mark = db().prepare(`UPDATE listing_targets SET publishing_at = datetime('now') WHERE product_id = ? AND account_id = ?`);
  for (const r of rows) {
    running.add(`${productId}:${r.account_id}`);
    mark.run(productId, r.account_id);
  }
  void (async () => {
    for (const r of rows) {
      await publishTarget(productId, r.account_id).catch((e) => saveStartError(productId, r.account_id, e));
      running.delete(`${productId}:${r.account_id}`);
      db().prepare(`UPDATE listing_targets SET publishing_at = NULL WHERE product_id = ? AND account_id = ?`).run(productId, r.account_id);
    }
  })();
  return rows.length;
}

/** Exactly what one account would be sent for a product, without sending it (approvals are not needed). */
export const previewInput = async (productId: number, accountId: number) => (await buildInput(productId, accountId, true)).input;

let turn: Promise<unknown> = Promise.resolve();
/** Starts publishing to these accounts only, in the background, after anything started here before. Returns how many. */
export function startPublishTo(productId: number, accountIds: number[]) {
  const ids = accountIds.filter((a) => !running.has(`${productId}:${a}`));
  const mark = db().prepare(`UPDATE listing_targets SET publishing_at = datetime('now'), error = NULL WHERE product_id = ? AND account_id = ?`);
  for (const a of ids) {
    running.add(`${productId}:${a}`);
    mark.run(productId, a);
  }
  turn = turn.then(async () => {
    for (const a of ids) {
      await publishTarget(productId, a).catch((e) => saveStartError(productId, a, e));
      running.delete(`${productId}:${a}`);
      db().prepare(`UPDATE listing_targets SET publishing_at = NULL WHERE product_id = ? AND account_id = ?`).run(productId, a);
    }
  }).catch((e) => console.error("[publish]", e));
  return ids.length;
}

/** Publishes a product to every selected, connected account. */
export async function publishAll(productId: number) {
  // Ticked accounts that are not live yet (not connected, or switched off) wait in a queue
  // and are published by themselves when they go live.
  db()
    .prepare(
      `UPDATE listing_targets SET queued = 1 WHERE product_id = ? AND (status IS NULL OR status != 'listed')
       AND account_id IN (SELECT id FROM accounts WHERE channel IN ('ebay','etsy','amazon','tiktok','temu','onbuy') AND (connected = 0 OR active = 0))`,
    )
    .run(productId);
  const rows = db()
    .prepare(
      `SELECT t.account_id FROM listing_targets t JOIN accounts a ON a.id = t.account_id
       WHERE t.product_id = ? AND a.connected = 1 AND a.active = 1 AND a.channel IN ('ebay','etsy','amazon','tiktok','temu','onbuy')`,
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

/** Sends the quantity to show (stock control: topped up, or the supplier-out-of-stock number) to every listing
 *  whose last sent quantity differs, or that sold since (the marketplace lowered it by itself). */
export async function pushStock(accountId: number) {
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account;
  const rows = (db()
    .prepare(
      `SELECT t.product_id, t.external_id, t.offer_id, t.sku_prefix, t.pushed_qty, p.sku, p.stock_qty, p.keep_qty, p.supplier_oos, p.manual_qty, p.sell_price FROM listing_targets t JOIN products p ON p.id = t.product_id
       WHERE t.account_id = ? AND t.status = 'listed'`,
    )
    .all(accountId) as { product_id: number; external_id: string; offer_id: string | null; sku_prefix: string | null; pushed_qty: number | null; sku: string; stock_qty: number; keep_qty: number | null; supplier_oos: number; manual_qty: number | null; sell_price: number | null }[])
    .filter((r) => r.pushed_qty == null || r.pushed_qty !== listedQty(r));
  // Products with variations: send each variation's stock when any of them changed.
  const groups = (db()
    .prepare(`SELECT t.product_id, t.pushed_sig, t.external_id, t.offer_id, t.sku_prefix FROM listing_targets t WHERE t.account_id = ? AND t.status = 'listed' AND EXISTS (SELECT 1 FROM products c WHERE c.parent_id = t.product_id)`)
    .all(accountId) as { product_id: number; pushed_sig: string | null; external_id: string | null; offer_id: string | null; sku_prefix: string | null }[])
    .map((g) => ({ ...g, sig: stockSignature(g.product_id) }))
    .filter((g) => g.sig !== g.pushed_sig);
  const groupIds = new Set(groups.map((g) => g.product_id));
  const singles = rows.filter((r) => !groupIds.has(r.product_id) && !listVariants(r.product_id).length);
  if (!singles.length && !groups.length) return 0;
  const acc = getAccountSettings(accountId);
  const items = [
    ...singles.map((r) => ({ sku: accountSku(r.sku, r.sku_prefix), quantity: bufferedQty(listedQty(r), acc), offerId: r.offer_id, externalId: r.external_id, productType: r.offer_id })),
    ...groups.flatMap((g) => listVariants(g.product_id).map((v) => ({ sku: accountSku(v.sku, g.sku_prefix), quantity: bufferedQty(listedQty(v), acc), offerId: a.channel === "tiktok" ? g.offer_id : null, externalId: a.channel === "tiktok" || a.channel === "temu" || a.channel === "onbuy" ? g.external_id ?? "" : "", productType: a.channel === "amazon" ? g.offer_id : null, noBarcode: !onbuyBarcode(v) }))),
  ];
  if (a.channel === "ebay") await ebayUpdateStock(accountId, items);
  else if (a.channel === "etsy") await etsyUpdateStock(accountId, items);
  // FBA: Amazon holds the stock and counts it, so nothing is sent.
  else if (a.channel === "amazon" && !isFba(acc)) await amazonUpdateStock(accountId, items);
  else if (a.channel === "tiktok") await tiktokUpdateStock(accountId, items);
  // Temu and OnBuy answer product by product: the ones they did not take are sent again next time, without holding up the rest.
  const answer = a.channel === "temu" ? await temuUpdateStock(accountId, items) : a.channel === "onbuy" ? await onbuyUpdateStock(accountId, items) : null;
  const took = (r: { external_id: string | null }) => !answer?.failed.has(r.external_id ?? "");
  const upd = db().prepare(`UPDATE listing_targets SET pushed_qty = ? WHERE product_id = ? AND account_id = ?`);
  for (const r of singles.filter(took)) upd.run(listedQty(r), r.product_id, accountId);
  const updSig = db().prepare(`UPDATE listing_targets SET pushed_sig = ? WHERE product_id = ? AND account_id = ?`);
  for (const g of groups.filter(took)) updSig.run(g.sig, g.product_id, accountId);
  const n = singles.filter(took).length + groups.filter(took).length;
  if (n) log(accountId, "stock", `Updated stock for ${n} listing(s)`);
  if (answer?.problems.length) throw new Error(`${marketplaceLabel(a.channel)} stock: ${answer.problems.slice(0, 5).join("; ")}${answer.problems.length > 5 ? ` and ${answer.problems.length - 5} more` : ""}`);
  return n;
}

// ---------- Orders and tracking ----------

/** The marketplace calls that bring buyers' details in, named on the activity log. */
const ORDER_CALL: Record<string, string> = {
  ebay: "Sell Fulfillment getOrders",
  etsy: "getShopReceipts",
  amazon: "Orders getOrders, getOrderAddress",
  tiktok: "Get Order List",
  onbuy: "GET /v2/orders",
  temu: "bg.order.list.v2.get, bg.order.shippinginfo.v2.get, bg.order.decryptshippinginfo.get",
};

/** When each account was last asked for every order still waiting, not only the newest ones. */
const askedAll = new Map<number, number>();
const ASK_ALL_EVERY = 3600_000;
const ASK_ALL_BACK = 90 * 24 * 3600_000;

/**
 * Brings new orders in. Once an hour, and when Refresh is pressed (all), every order the shop still shows as waiting is asked for too:
 * one paid long after it was placed, or placed before the account was connected, is not among the newest.
 */
export async function pullOrders(accountId: number, all = false) {
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account & { last_order_time: string | null };
  const since = a.last_order_time ? new Date(new Date(a.last_order_time).getTime() - 30 * 60_000) : new Date(Date.now() - 3 * 24 * 3600_000);
  const started = new Date().toISOString();
  let orders: NormalOrder[] = [];
  let problems: string[] = [];
  const sweep = ["ebay", "etsy", "amazon", "tiktok"].includes(a.channel) && (all || Date.now() - (askedAll.get(accountId) ?? 0) >= ASK_ALL_EVERY);
  const back = new Date(Date.now() - ASK_ALL_BACK);
  const join = (newest: NormalOrder[], waiting: NormalOrder[]) => [...new Map([...newest, ...waiting].map((o) => [o.order_ref, o])).values()];
  if (a.channel === "ebay") orders = join(await ebayFetchOrders(accountId, since), sweep ? await ebayFetchOrders(accountId, back, true) : []);
  else if (a.channel === "etsy") orders = join(await etsyFetchOrders(accountId, since), sweep ? await etsyFetchOrders(accountId, back, true) : []);
  else if (a.channel === "amazon") orders = await amazonFetchOrders(accountId, sweep ? back : since);
  else if (a.channel === "tiktok") orders = join(await tiktokFetchOrders(accountId, since), sweep ? await tiktokFetchOrders(accountId, back, true) : []);
  else if (a.channel === "temu") ({ orders, problems } = await temuFetchOrders(accountId));
  else if (a.channel === "onbuy") orders = await onbuyFetchOrders(accountId);
  // Amazon orders already in come back without buyer details.
  const given = orders.filter((o) => o.items.length);
  if (given.length)
    await auditExternal("ext_orders", marketplaceLabel(a.channel), a.name, `${ORDER_CALL[a.channel]}: ${a.channel === "temu" || a.channel === "onbuy" ? "orders waiting to be sent" : `orders placed since ${since.toISOString().slice(0, 16)}Z${sweep ? " and every order waiting to be sent" : ""}`}`, `${allOrders(given.map((o) => o.order_ref))} (${kindsOf(given)})`);
  let added = 0;
  const twice = new Map<number, number>();
  for (const o of orders) {
    const r = insertOrder(o, accountId);
    if (r.added) added++;
    else if (r.dupOf) twice.set(r.dupOf, (twice.get(r.dupOf) ?? 0) + 1);
  }
  for (const [other, n] of twice) {
    const name = (db().prepare(`SELECT name FROM accounts WHERE id = ?`).get(other) as { name: string } | undefined)?.name ?? `account ${other}`;
    log(accountId, "orders", `${n} order(s) skipped: already in from "${name}". This account and "${name}" look signed in to the same ${a.channel} store. Press Connect on this account and sign in with its own login.`, false);
  }
  const dups = removeDuplicateOrders();
  if (dups.removed.length) log(accountId, "orders", `Removed ${dups.removed.length} order(s) that came in twice: ${dups.removed.join(", ")}`);
  db().prepare(`UPDATE accounts SET last_order_time = ? WHERE id = ?`).run(started, accountId);
  if (sweep) askedAll.set(accountId, Date.now());
  // Photos for order lines (also older orders and file imports for this account), a few each run.
  if (a.channel === "ebay") await ebayFillOrderImages(accountId).catch(() => 0);
  if (a.channel === "temu") await temuCheckNew(accountId).catch(() => {});
  if (a.channel === "onbuy") await onbuyCheckNew(accountId).catch(() => {});
  if (added) log(accountId, "orders", `${added} new order(s)`);
  // The good ones are in; these are tried again on the next sync.
  if (problems.length) throw new Error(`${problems.length} order(s) not in yet. ${problems.slice(0, 3).join("; ")}`);
  return added;
}

const LOOKUP: Record<string, (accountId: number, orders: OpenOrder[]) => Promise<Dispatched[]>> = {
  ebay: ebayDispatched, etsy: etsyDispatched, amazon: amazonDispatched, tiktok: tiktokDispatched, temu: temuDispatched, onbuy: onbuyDispatched,
};
/** Orders looked up on one account each time. With more waiting, the next ones follow on the next sync. */
const CHECK_MAX = 100;
const checkedTo = new Map<number, number>();
const trackingTries = new Map<number, number>();

/** A marketplace time as the database keeps it, or null when it is missing or makes no sense. */
const dbTime = (s: string | null | undefined) => {
  const t = s ? new Date(s) : null;
  return t && Number.isFinite(t.getTime()) && t.getTime() <= Date.now() + 86_400_000 ? t.toISOString().slice(0, 19).replace("T", " ") : null;
};

/**
 * Takes orders off the waiting list when the marketplace itself says they are done. Dispatched there (posted from a courier's
 * website, tracking added there): marked as dispatched, with the tracking number, and stock stays as it is. Cancelled there:
 * cancelled here too, so the items go back in stock. Nothing about the order is sent to the marketplace.
 */
export async function pullDispatched(accountId: number): Promise<{ sent: number; cancelled: number }> {
  const none = { sent: 0, cancelled: 0 };
  const d = db();
  const a = d.prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account;
  const look = LOOKUP[a.channel];
  if (!look) return none;
  const waiting = (after: number) =>
    d
      .prepare(
        `SELECT id, order_ref, order_date FROM orders WHERE account_id = ? AND id > ? AND status IN ('new','labelling') AND clone_of IS NULL AND channel_check = 1
           AND order_date >= datetime('now', '-90 days') ORDER BY id LIMIT ${CHECK_MAX}`,
      )
      .all(accountId, after) as (OpenOrder & { id: number })[];
  let open = waiting(checkedTo.get(accountId) ?? 0);
  if (!open.length) open = waiting(0);
  if (!open.length) return none;
  // Moved on first, so a group the marketplace refuses does not hold up the ones after it.
  checkedTo.set(accountId, open.length < CHECK_MAX ? 0 : open[open.length - 1].id);
  const found = await look(accountId, open);
  const byRef = new Map(open.map((o) => [o.order_ref, o.id]));
  // eBay does not know an order under this shop's login: it came in while the shop was signed in to another shop's eBay account.
  // The other eBay shops are asked, and the order goes to the one it belongs to, so its tracking reaches the right account.
  if (a.channel === "ebay") {
    let lost = open.filter((o) => !found.some((f) => f.order_ref === o.order_ref));
    const others = lost.length ? (d.prepare(`SELECT id, name FROM accounts WHERE channel = 'ebay' AND connected = 1 AND id != ?`).all(accountId) as { id: number; name: string }[]) : [];
    for (const s of others) {
      if (!lost.length) break;
      const theirs = await look(s.id, lost).catch(() => []);
      if (!theirs.length) continue;
      const move = d.prepare(`UPDATE OR IGNORE orders SET account_id = ? WHERE id = ? AND account_id = ?`);
      const moved = theirs.filter((f) => byRef.has(f.order_ref) && move.run(s.id, byRef.get(f.order_ref), accountId).changes);
      if (moved.length) log(accountId, "orders", `${moved.length} order(s) moved to "${s.name}", because they were sold on its eBay account: ${moved.map((f) => f.order_ref).join(", ")}`);
      found.push(...theirs);
      lost = lost.filter((o) => !theirs.some((f) => f.order_ref === o.order_ref));
    }
  }
  const mark = d.prepare(
    `UPDATE orders SET status = 'shipped', shipped_at = COALESCE(?, datetime('now')), channel_shipped_at = datetime('now'),
       carrier = COALESCE(?, carrier), tracking_number = COALESCE(?, tracking_number), tracking_sent = 1, tracking_error = NULL
     WHERE id = ? AND status IN ('new','labelling')`,
  );
  const marked: string[] = [];
  const markedIds: number[] = [];
  const cancelled: string[] = [];
  const noNumber: string[] = [];
  for (const f of found) {
    const id = byRef.get(f.order_ref);
    if (!id || f.state === "waiting") continue;
    if (f.state === "cancelled") {
      // Read again: it can have been dispatched or cancelled here while the marketplace was answering.
      if (!d.prepare(`SELECT 1 FROM orders WHERE id = ? AND status IN ('new','labelling')`).get(id)) continue;
      cancelOrder(id);
      cancelled.push(f.order_ref);
      continue;
    }
    // The tracking number could not be read: tried again on the next two syncs, then marked without it.
    const tries = (trackingTries.get(id) ?? 0) + 1;
    if (f.problem && tries < 3) {
      trackingTries.set(id, tries);
      continue;
    }
    trackingTries.delete(id);
    if (!mark.run(dbTime(f.shipped_at), carrierName(f.carrier), f.tracking?.trim() || null, id).changes) continue;
    marked.push(f.order_ref);
    markedIds.push(id);
    if (f.problem) noNumber.push(`${f.order_ref}: ${f.problem}`);
  }
  const name = marketplaceLabel(a.channel);
  if (marked.length) {
    log(accountId, "orders", `${marked.length} order(s) already dispatched on ${name}, now marked as dispatched here: ${marked.join(", ")}`);
    const pos = goodsNotNeeded(markedIds);
    if (pos.length) log(accountId, "orders", `Taken off ${pos.join(", ")} (not sent yet), because those orders are already dispatched`);
    await auditExternal("ext_orders", name, a.name, "Which orders are already dispatched", allOrders(marked));
  }
  if (cancelled.length) {
    log(accountId, "orders", `${cancelled.length} order(s) cancelled on ${name}, now cancelled here and back in stock: ${cancelled.join(", ")}`);
    await auditExternal("ext_orders", name, a.name, "Which orders are cancelled", allOrders(cancelled));
  }
  if (noNumber.length) log(accountId, "orders", `Marked as dispatched without a tracking number, because ${name} did not give it. ${noNumber.slice(0, 3).join("; ")}`);
  return { sent: marked.length, cancelled: cancelled.length };
}

export async function pushTracking(accountId: number) {
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account;
  const orders = db()
    .prepare(`SELECT id, order_ref, tracking_number, carrier, shipped_at FROM orders WHERE account_id = ? AND status = 'shipped' AND tracking_sent = 0 AND tracking_number IS NOT NULL AND clone_of IS NULL`)
    .all(accountId) as { id: number; order_ref: string; tracking_number: string; carrier: string | null; shipped_at: string | null }[];
  let sent = 0;
  for (const o of orders) {
    const lines = db().prepare(`SELECT external_line_id, qty FROM order_items WHERE order_id = ?`).all(o.id) as { external_line_id: string | null; qty: number }[];
    try {
      if (a.channel === "ebay") await ebaySendTracking(accountId, o, lines);
      else if (a.channel === "etsy") await etsySendTracking(accountId, o);
      else if (a.channel === "amazon") await amazonSendTracking(accountId, o, lines);
      else if (a.channel === "tiktok") await tiktokSendTracking(accountId, o, lines);
      else if (a.channel === "temu") await temuSendTracking(accountId, o, lines);
      else if (a.channel === "onbuy") await onbuySendTracking(accountId, o);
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
    .prepare(`SELECT * FROM accounts WHERE connected = 1 AND active = 1 AND channel IN ('ebay','etsy','amazon','tiktok','temu','onbuy')`)
    .all() as Account[];
  // Orders first from every account, so a sale on one account lowers stock on all the others in the same run.
  const failed = new Set<number>();
  for (const a of accounts) {
    try {
      await pullOrders(a.id);
    } catch (e) {
      failed.add(a.id);
      log(a.id, "orders", e instanceof Error ? e.message : String(e), false);
    }
    try {
      await pullDispatched(a.id);
    } catch (e) {
      failed.add(a.id);
      log(a.id, "orders", `Checking for orders already dispatched: ${e instanceof Error ? e.message : String(e)}`, false);
    }
  }
  for (const a of accounts) {
    try {
      await pushStock(a.id);
    } catch (e) {
      failed.add(a.id);
      log(a.id, "stock", e instanceof Error ? e.message : String(e), false);
    }
    // Tracking still goes out when a stock update was refused.
    try {
      await pushTracking(a.id);
    } catch (e) {
      failed.add(a.id);
      log(a.id, "tracking", e instanceof Error ? e.message : String(e), false);
    }
    // A problem stays on the account until a whole sync goes through.
    if (!failed.has(a.id)) db().prepare(`UPDATE accounts SET last_sync = datetime('now'), sync_error = NULL WHERE id = ?`).run(a.id);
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
  const ids = (db()
    .prepare(`SELECT id FROM orders WHERE shipping_batch_id = ? AND status = 'labelling' AND clickdrop_id IS NULL AND courier_id IN (SELECT id FROM couriers WHERE name LIKE '%Royal Mail%' OR name LIKE '%Click%')`)
    .all(batchId) as { id: number }[]).map((r) => r.id);
  return sendOrdersToClickDrop(ids);
}

/** Sends the given orders to Click & Drop (any courier), skipping ones already there. */
export async function sendOrdersToClickDrop(orderIds: number[]) {
  const s = getSettings();
  const defW = Number(s.default_weight_g) || 100;
  const orders = (orderIds.length
    ? db()
        .prepare(`SELECT * FROM orders WHERE id IN (${orderIds.map(() => "?").join(",")}) AND clickdrop_id IS NULL AND status IN ('new','labelling')`)
        .all(...orderIds)
    : []) as (Record<string, string | number | null> & { id: number })[];
  orders.forEach(readBuyer);
  if (!orders.length) return { sent: 0, failed: [] as string[] };
  const payload: CdOrder[] = orders.map((o) => {
    const items = db()
      .prepare(`SELECT oi.sku, oi.title, oi.qty, oi.price, p.weight_g FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?`)
      .all(o.id) as { sku: string | null; title: string | null; qty: number; price: number | null; weight_g: number | null }[];
    const sub = items.reduce((t, i) => t + (i.price ?? 0) * i.qty, 0);
    const weight = items.reduce((t, i) => t + (i.weight_g ?? defW) * i.qty, 0);
    return {
      // Reference 1 on the label: ListFlow order number (LF00065).
      orderReference: orderNo(o.id),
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
  // Each order goes to the Royal Mail account its shipping service is linked to, else the default one.
  const keys = clickDropKeys();
  const acctFor = (o: Record<string, unknown>) => {
    const sa = o.courier_id ? (db().prepare(`SELECT shipping_account_id FROM couriers WHERE id = ?`).get(o.courier_id) as { shipping_account_id: number | null } | undefined)?.shipping_account_id : null;
    return keys.find((k) => k.accountId === sa)?.accountId ?? keys.find((k) => k.isDefault)?.accountId ?? keys[0]?.accountId ?? null;
  };
  const groups = new Map<number | null, number[]>();
  orders.forEach((o, i) => {
    const a = acctFor(o);
    if (!groups.has(a)) groups.set(a, []);
    groups.get(a)!.push(i);
  });
  let sent = 0;
  const failed: string[] = [];
  for (const [acct, idx] of groups) {
    const these = idx.map((i) => orders[i]);
    const told = (result: string) => auditExternal("ext_booking", "Royal Mail Click & Drop", shippingAccountName(acct), `Create orders. Sent ${shown(these)}`, result);
    const r = await clickDropCreate(idx.map((i) => payload[i]), clickDropKey(acct)).catch(async (e) => {
      await told("Refused, or no answer");
      throw e;
    });
    await told(`${r.successCount} accepted, ${r.errorsCount} refused`);
    const upd = db().prepare(`UPDATE orders SET clickdrop_id = ?, shipping_account_id = ? WHERE id = ? AND id IN (${these.map(() => "?").join(",")})`);
    for (const c of r.createdOrders ?? []) {
      const oid = idFromOrderNo(c.orderReference) ?? (these.find((o) => String(o.order_ref) === c.orderReference)?.id ?? 0);
      upd.run(String(c.orderIdentifier), acct, oid, ...these.map((o) => o.id));
    }
    failed.push(...(r.failedOrders ?? []).map((f) => `${f.order.orderReference}: ${f.errors.map((e) => e.errorMessage).join(", ")}`));
    sent += r.successCount;
  }
  log(null, "clickdrop", `Sent ${sent} order(s) to Click & Drop${failed.length ? `, ${failed.length} failed` : ""}`, !failed.length);
  return { sent, failed };
}

/** Picks up tracking numbers for orders sent to Click & Drop once their labels are printed. */
export async function clickDropFetchTracking() {
  const rows = db().prepare(`SELECT id, clickdrop_id, shipping_account_id FROM orders WHERE clickdrop_id IS NOT NULL AND status = 'labelling'`).all() as { id: number; clickdrop_id: string; shipping_account_id: number | null }[];
  if (!rows.length) return 0;
  const st: Awaited<ReturnType<typeof clickDropStatus>> = [];
  for (const acct of new Set(rows.map((r) => r.shipping_account_id)))
    st.push(...(await clickDropStatus(rows.filter((r) => r.shipping_account_id === acct).map((r) => r.clickdrop_id), clickDropKey(acct))));
  let n = 0;
  const upd = db().prepare(
    `UPDATE orders SET tracking_number = ?, carrier = 'Royal Mail', status = 'shipped', shipped_at = COALESCE(?, datetime('now')), tracking_sent = 0 WHERE clickdrop_id = ? AND status = 'labelling'`,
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
    .prepare(`SELECT id FROM accounts WHERE connected = 1 AND active = 1 AND channel IN ('ebay','etsy','amazon','tiktok','temu','onbuy')`)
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
