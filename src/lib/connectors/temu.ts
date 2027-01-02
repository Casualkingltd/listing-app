import crypto from "node:crypto";
import { api, type Dispatched, type OpenOrder, readCreds, saveCreds, type PublishInput, type PublishResult } from "./common";
import { db } from "../db";
import type { NormalOrder } from "../orders";

// Temu Partner API for a UK local seller with its own ("self-developed") app.
// The app key, app secret and access token are typed on the account's page and stored encrypted.
// Temu answers only calls from the server addresses listed in the app's questionnaire.

const API = "https://openapi-b-eu.temu.com/openapi/router";
const UK = 210; // Temu's region number for the United Kingdom

/** The calls ListFlow makes. Without the first group nothing works; the last one only adds the order's money. */
const NEEDED = [
  "bg.order.list.v2.get", "bg.order.shippinginfo.v2.get", "bg.logistics.companies.get", "bg.logistics.shipment.v2.confirm",
  "bg.local.goods.stock.edit", "temu.local.sku.list.retrieve", "temu.local.goods.v3.add",
];
const NICE = ["bg.order.decryptshippinginfo.get", "bg.order.amount.query", "bg.local.goods.partial.update", "bg.local.goods.priceorder.change.sku.price", "temu.local.goods.delete"];

type Keys = { app_key: string; app_secret: string; access_token: string };
type Money = { amount?: number | string; currency?: string };
type Resp<T> = { success?: boolean; errorCode?: number; errorMsg?: string; result?: T };

/** Temu's signature: MD5 of secret + every parameter in name order (name then value, lists as JSON) + secret. */
export function temuSign(params: Record<string, unknown>, secret: string) {
  const base = Object.keys(params)
    .sort()
    .map((k) => k + (typeof params[k] === "object" ? JSON.stringify(params[k]) : String(params[k])))
    .join("");
  return crypto.createHash("md5").update(secret + base + secret, "utf8").digest("hex").toUpperCase();
}

const PLAIN: Record<number, string> = {
  3000001: "the App Secret does not match the App Key. Copy both again from Temu's partner site.",
  3000020: "Temu does not know this App Key.",
  3000026: "Temu does not know this App Key.",
  3000031: "Temu does not know this access token. Copy it again from Seller Center.",
  3000032: "the access token does not allow this. In Seller Center, authorise the app again with every permission ticked, then enter the new token here.",
  3000027: "the app does not have permission for this yet. Ask for it on Temu's partner site.",
  3000033: "the access token belongs to a different app.",
  3000034: "the access token has run out or was replaced. In Seller Center, authorise the app again and enter the new token here.",
  5000003: "this server's address is not on the app's IP white list. Add it on Temu's partner site.",
  180020008: "the data protection agreement (DPA) is not signed yet. Sign it in Seller Center.",
};

class TemuError extends Error {
  constructor(public code: number, message: string) {
    super(message);
  }
}

async function callWith<T>(k: Keys, type: string, params: Record<string, unknown> = {}): Promise<T> {
  const body: Record<string, unknown> = { type, app_key: k.app_key, access_token: k.access_token, data_type: "JSON", timestamp: Math.floor(Date.now() / 1000) };
  for (const [n, v] of Object.entries(params)) if (v !== undefined && v !== null) body[n] = v;
  body.sign = temuSign(body, k.app_secret);
  const r = await api<Resp<T>>(API, { method: "POST", json: body });
  if (!r?.success) {
    const code = Number(r?.errorCode ?? 0);
    throw new TemuError(code, `Temu: ${PLAIN[code] ?? (r?.errorMsg || "no reason given")}${code ? ` (${code})` : ""}`);
  }
  return r.result as T;
}

function call<T>(accountId: number, type: string, params: Record<string, unknown> = {}) {
  const c = readCreds(accountId);
  if (!c.app_key || !c.app_secret || !c.access_token) throw new Error("This Temu shop is not connected. Enter its keys on the account's page.");
  return callWith<T>({ app_key: String(c.app_key), app_secret: String(c.app_secret), access_token: String(c.access_token) }, type, params);
}

// ---------- Connecting ----------

/** Checks the typed keys with Temu, then saves them. Boxes left empty keep what is saved. Returns a note when some permissions are missing. */
export async function temuSaveKeys(accountId: number, typed: Partial<Keys>): Promise<string> {
  const c = readCreds(accountId);
  const pick = (k: keyof Keys) => String(typed[k]?.trim() || c[k] || "");
  const keys: Keys = { app_key: pick("app_key"), app_secret: pick("app_secret"), access_token: pick("access_token") };
  if (!keys.app_key || !keys.app_secret || !keys.access_token) throw new Error("Enter the App Key, the App Secret and the access token.");
  const i = await callWith<{ mallId?: number; regionId?: number; expiredTime?: number; apiScopeList?: string[] }>(keys, "bg.open.accesstoken.info.get");
  const scopes = i.apiScopeList ?? [];
  saveCreds(accountId, { ...keys, seller_id: i.mallId ? String(i.mallId) : undefined, region: "UK", refresh_expires: i.expiredTime });
  const absent = (list: string[]) => (scopes.length ? list.filter((s) => !scopes.includes(s)) : []);
  if (absent(NEEDED).length) return `Connected, but Temu has not allowed: ${absent(NEEDED).join(", ")}. Listings, stock, orders or tracking will not work until it does. In Seller Center, authorise the app again with every permission ticked, then enter the new token.`;
  if (absent(NICE).length) return `Connected. Temu has not allowed these yet, so parts of ListFlow will do without them: ${absent(NICE).join(", ")}.`;
  return "";
}

// ---------- Publishing ----------

const gbp = (n: number) => ({ amount: n.toFixed(2), currency: "GBP" });
const text = (v: unknown) => String(v ?? "").trim();

/** A saved listing's prices by SKU, kept so that an update only sends the prices that changed. */
function savedPrices(offerId: string | null | undefined): Record<string, number> {
  try {
    return offerId ? (JSON.parse(offerId) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function describe(l: Record<string, unknown>) {
  const bullets = (Array.isArray(l.bullet_points) ? l.bullet_points : []).map(text).filter(Boolean);
  return [text(l.description), ...bullets.map((b) => `- ${b}`)].filter(Boolean).join("\n").slice(0, 10_000);
}

export async function temuPublish(p: PublishInput): Promise<PublishResult> {
  const items = p.variants?.length
    ? p.variants
    : [{ sku: p.sku, quantity: p.quantity, price: p.price, options: {} as Record<string, string>, ean: p.ean, weightG: p.weightG, imageUrls: p.imageUrls }];
  const prices: Record<string, number> = {};
  for (const v of items) {
    const price = v.price ?? p.price;
    if (price == null || !(price > 0)) throw new Error(`Set a selling price for ${v.sku} first.`);
    prices[v.sku] = Math.round(price * 100) / 100;
  }
  const title = text(p.listing.title).slice(0, 500);
  if (p.externalId) return update(p, title, prices);
  // Already there under this SKU (made in Seller Center, or an earlier try whose answer was lost): that one is updated, never doubled.
  const twin = (await listSkus(p.accountId, { outGoodsSnList: [p.sku] })).find((s) => s.outGoodsSn === p.sku && String(s.skuStatus ?? "").toUpperCase() !== "DELETED");
  if (twin) return update({ ...p, externalId: String(twin.goodsId), offerId: null }, title, prices);
  if (!p.imageUrls.length) throw new Error("Temu needs at least one photo.");

  // Temu works out its own category, attributes and shipping template from these, as it does for other sellers' systems.
  const attributes = new Map<string, string>();
  const specs = (p.master?.specifications ?? []) as { name?: string; value?: string }[];
  for (const s of Array.isArray(specs) ? specs : []) if (text(s.name) && text(s.value) && !/weight|brand/i.test(text(s.name))) attributes.set(text(s.name).slice(0, 128), text(s.value).slice(0, 128));
  if (text(p.basics?.material)) attributes.set("Material", text(p.basics?.material).slice(0, 128));
  if (text(p.basics?.care)) attributes.set("Care Instructions", text(p.basics?.care).slice(0, 128));
  if (text(p.basics?.origin)) attributes.set("Country/Region of Origin", text(p.basics?.origin).slice(0, 128));
  const cm = p.packageCm;
  const r = await call<{ goodsId: number }>(p.accountId, "temu.local.goods.v3.add", {
    goodsBasic: {
      externalGoodsId: p.sku,
      goodsName: title,
      goodsDesc: describe(p.listing) || title,
      ...(p.category?.path ? { extCatName: p.category.path } : {}),
      goodsCarouselImage: p.imageUrls.slice(0, 10),
    },
    ...(attributes.size ? { attributes: [...attributes].map(([name, value]) => ({ name, value: [value] })) } : {}),
    skuList: items.map((v) => {
      const own = v.imageUrls?.length ? v.imageUrls : p.imageUrls;
      const ean = text(v.ean).replace(/\s/g, "");
      return {
        externalSkuId: v.sku,
        images: own.slice(0, 10),
        price: { basePrice: gbp(prices[v.sku]) },
        quantity: Math.max(0, v.quantity),
        // Grams and centimetres on Temu UK.
        packageInfo: { weight: String(Math.round(v.weightG || p.weightG || 500)), length: String(cm?.l ?? 20), width: String(cm?.w ?? 15), height: String(cm?.h ?? 10) },
        ...(Object.keys(v.options).length ? { variations: Object.entries(v.options).map(([name, value]) => ({ name, value })) } : {}),
        ...(/^\d{13}$/.test(ean) ? { barCode: { barCodeType: "EAN", barCodeId: [ean] } } : {}),
      };
    }),
  });
  if (!r?.goodsId) throw new Error("Temu did not return a product number. Look in Seller Center before publishing again.");
  return { externalId: String(r.goodsId), offerId: JSON.stringify(prices) };
}

/** A product already on Temu: its stock, its words, then only the prices that changed (Temu looks at each new price before using it). */
async function update(p: PublishInput, title: string, prices: Record<string, number>): Promise<PublishResult> {
  const goodsId = Number(p.externalId);
  const ids = await skuIds(p.accountId, String(p.externalId), Object.keys(prices));
  const gone = Object.keys(prices).filter((s) => !ids[s]);
  if (gone.length) throw new Error(`Temu's product does not have ${gone.join(", ")}. It may still be processing (about 10 minutes after publishing). Add new variations in Temu Seller Center.`);
  const variants = p.variants?.length ? p.variants : [{ sku: p.sku, quantity: p.quantity }];
  const stock = await temuUpdateStock(p.accountId, variants.map((v) => ({ sku: v.sku, quantity: v.quantity, externalId: String(p.externalId) })));
  if (stock.problems.length) throw new Error(stock.problems.join("; "));
  await call(p.accountId, "bg.local.goods.partial.update", { goodsId, goodsBasic: { goodsName: title }, goodsDesc: describe(p.listing) || title });
  const before = savedPrices(p.offerId);
  const changed = Object.keys(prices).filter((s) => before[s] !== prices[s]);
  if (changed.length) {
    const r = await call<{ failedSkuReasonMap?: Record<string, string> }>(p.accountId, "bg.local.goods.priceorder.change.sku.price", {
      goodsId,
      changeSkuPriceDTOList: [{ reason: "Seller price change", skuChangePriceBaseDTOList: changed.map((s) => ({ skuId: ids[s], newSupplierPrice: gbp(prices[s]) })) }],
    });
    const why = Object.values(r?.failedSkuReasonMap ?? {});
    if (why.length) throw new Error(`Temu did not take the new price: ${[...new Set(why)].join("; ")}`);
  }
  return { externalId: String(p.externalId), offerId: JSON.stringify(prices) };
}

// ---------- SKUs and stock ----------

type SkuRow = { goodsId: string | number; skuId: string | number; outGoodsSn?: string; outSkuSn?: string; skuStatus?: string | number };

async function listSkus(accountId: number, find: { goodsIdList?: string[]; outGoodsSnList?: string[] }): Promise<SkuRow[]> {
  const out: SkuRow[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 20; page++) {
    const r = await call<{ skuList?: SkuRow[]; pagination?: { nextToken?: string } }>(accountId, "temu.local.sku.list.retrieve", { skuSearchType: "ALL", ...find, pageSize: 100, pageToken });
    out.push(...(r?.skuList ?? []));
    pageToken = r?.pagination?.nextToken || undefined;
    if (!pageToken || !r?.skuList?.length) break;
  }
  return out;
}

const skuCache = new Map<string, Record<string, number>>();

/** Temu's own numbers for a product's SKUs. Temu makes them a few minutes after publishing. */
async function skuIds(accountId: number, goodsId: string, want: string[]): Promise<Record<string, number>> {
  const key = `${accountId}:${goodsId}`;
  const hit = skuCache.get(key);
  if (hit && want.every((s) => hit[s])) return hit;
  const map: Record<string, number> = {};
  for (const s of await listSkus(accountId, { goodsIdList: [goodsId] })) if (s.outSkuSn) map[s.outSkuSn] = Number(s.skuId);
  skuCache.set(key, map);
  return map;
}

/** Sends stock product by product. failed: the products to send again next time; problems: what to tell the user about them. */
export async function temuUpdateStock(accountId: number, items: { sku: string; quantity: number; externalId: string }[]): Promise<{ failed: Set<string>; problems: string[] }> {
  const byGoods = new Map<string, typeof items>();
  for (const it of items) if (it.externalId) byGoods.set(it.externalId, [...(byGoods.get(it.externalId) ?? []), it]);
  // One product with a problem must not stop the others: they are all sent, then the problems are reported.
  const problems: string[] = [];
  const failed = new Set<string>();
  const isNew = db().prepare(`SELECT 1 FROM listing_targets WHERE account_id = ? AND external_id = ? AND published_at > datetime('now', '-20 minutes')`);
  // Marked live from an uploaded file, so Temu's product number is not known here.
  const unlinked = items.filter((i) => !i.externalId).map((i) => i.sku);
  if (unlinked.length) {
    failed.add("");
    problems.push(`${unlinked.slice(0, 5).join(", ")}: not linked to Temu yet. Publish the product once and ListFlow finds it there by its SKU`);
  }
  for (const [goodsId, list] of byGoods) {
    const bad = (why: string) => {
      failed.add(goodsId);
      problems.push(why);
    };
    try {
      const ids = await skuIds(accountId, goodsId, list.map((i) => i.sku));
      const known = list.filter((i) => ids[i.sku]);
      const missing = list.filter((i) => !ids[i.sku]).map((i) => i.sku);
      // Temu takes about 10 minutes to make the SKUs of a new product: sent on a later run, without a warning.
      if (missing.length && isNew.get(accountId, goodsId)) failed.add(goodsId);
      else if (missing.length) bad(`${missing.join(", ")}: not found on Temu`);
      if (!known.length) continue;
      const r = await call<{ skuStockEditStatusInfoList?: { skuId: number; stockEditStatus?: boolean; errorMsg?: string }[] }>(accountId, "bg.local.goods.stock.edit", {
        goodsId: Number(goodsId),
        skuStockTargetList: known.map((i) => ({ skuId: ids[i.sku], stockTarget: Math.min(999_999, Math.max(0, i.quantity)) })),
      });
      for (const s of r?.skuStockEditStatusInfoList ?? []) if (s.stockEditStatus === false) bad(`${known.find((i) => ids[i.sku] === Number(s.skuId))?.sku ?? s.skuId}: ${s.errorMsg || "stock not changed"}`);
    } catch (e) {
      if (e instanceof TemuError && PLAIN[e.code]) throw e; // the keys or the account, so every other product would fail the same way
      bad(`${list[0].sku}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { failed, problems };
}

const NOT_LIVE: Record<string, string> = {
  DRAFT: "Temu: saved as a draft. Something it needs is missing; finish it in Temu Seller Center.",
  INCOMPLETE: "Temu: being checked, or its price or details were not accepted. Look at it in Temu Seller Center.",
};

/** Temu takes a product first and checks it afterwards: shows on the product page when one is not live yet. */
export async function temuCheckNew(accountId: number) {
  const rows = db()
    .prepare(
      `SELECT product_id, external_id FROM listing_targets WHERE account_id = ? AND status = 'listed' AND external_id IS NOT NULL
       AND published_at < datetime('now', '-10 minutes') AND published_at > datetime('now', '-7 days') LIMIT 100`,
    )
    .all(accountId) as { product_id: number; external_id: string }[];
  for (let i = 0; i < rows.length; i += 20) {
    const part = rows.slice(i, i + 20);
    const skus = await listSkus(accountId, { goodsIdList: part.map((r) => r.external_id) });
    for (const r of part) {
      const states = skus.filter((s) => String(s.goodsId) === r.external_id).map((s) => String(s.skuStatus ?? "").toUpperCase());
      if (!states.length) continue;
      const bad = Object.keys(NOT_LIVE).find((k) => states.includes(k));
      db()
        .prepare(`UPDATE listing_targets SET error = ? WHERE product_id = ? AND account_id = ? AND (error IS NULL OR error LIKE 'Temu: saved as%' OR error LIKE 'Temu: being checked%')`)
        .run(bad ? NOT_LIVE[bad] : null, r.product_id, accountId);
    }
  }
}

// ---------- Orders ----------

type TemuLine = {
  orderSn: string;
  goodsId: number;
  skuId: number;
  orderStatus?: number;
  quantity?: number;
  isCancelledDuringPending?: boolean;
  goodsName?: string;
  originalGoodsName?: string;
  spec?: string;
  thumbUrl?: string;
  productList?: { extCode?: string }[];
};
type TemuOrder = { parentOrderMap: { parentOrderSn: string; parentOrderTime?: number; regionId?: number }; orderList?: TemuLine[] };
type TemuAddress = Partial<Record<"receiptName" | "regionName1" | "regionName2" | "regionName3" | "mobile" | "mail" | "addressLine1" | "addressLine2" | "addressLine3" | "postCode", string>>;

const UNSHIPPED = 2;
const CANCELLED = 3;

let countries: Map<string, string> | null = null;
/** "Ireland" to "IE". Temu names the country in words. */
function countryCode(name: string | undefined, regionId: number | undefined) {
  if (!countries) {
    countries = new Map([["czech republic", "CZ"]]);
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) {
      const cc = String.fromCharCode(a, b);
      const n = names.of(cc);
      if (n && n !== cc && cc !== "UK") countries.set(n.toLowerCase(), cc);
    }
  }
  return countries.get(text(name).toLowerCase()) ?? (!name || regionId === UK ? "GB" : text(name));
}

const hidden = (a: TemuAddress) => [a.receiptName, a.addressLine1, a.postCode].some((v) => !v || v.includes("*"));

async function address(accountId: number, ref: string): Promise<TemuAddress> {
  const a = await call<TemuAddress>(accountId, "bg.order.shippinginfo.v2.get", { parentOrderSn: ref });
  if (!hidden(a ?? {})) return a;
  // Temu masked part of it: this second call gives the address in full.
  const full = await call<TemuAddress>(accountId, "bg.order.decryptshippinginfo.get", { parentOrderSn: ref });
  if (hidden(full ?? {})) throw new Error("Temu has not given the full delivery address yet");
  return full;
}

type Amounts = { parentOrderMap?: { estimatedRevenue?: Money; basePriceTotal?: Money }; orderList?: { orderSn?: string; unitBasePrice?: Money }[] };
/** Order money comes in pence. */
const pence = (m: Money | undefined) => (m?.amount == null || !Number.isFinite(Number(m.amount)) ? null : Number(m.amount) / 100);

/**
 * Every order waiting to be sent that is not in ListFlow yet. Temu holds a new order as "pending" first (the buyer can
 * still change it), so orders are found by their state, not by when they were placed: none is missed when that takes long.
 */
export async function temuFetchOrders(accountId: number): Promise<{ orders: NormalOrder[]; problems: string[] }> {
  const seen = db().prepare(`SELECT 1 FROM orders o LEFT JOIN accounts a ON a.id = o.account_id WHERE o.order_ref = ? AND (a.channel = 'temu' OR o.account_id IS NULL) LIMIT 1`);
  const found = new Map<string, TemuOrder>();
  const size = 50;
  for (let page = 1; page <= 40; page++) {
    const r = await call<{ totalItemNum?: number; pageItems?: TemuOrder[] }>(accountId, "bg.order.list.v2.get", { parentOrderStatus: UNSHIPPED, pageNumber: page, pageSize: size });
    const rows = r?.pageItems ?? [];
    for (const o of rows) if (!seen.get(o.parentOrderMap.parentOrderSn)) found.set(o.parentOrderMap.parentOrderSn, o);
    if (!rows.length || page * size >= (r?.totalItemNum ?? 0)) break;
  }
  const out: NormalOrder[] = [];
  const problems: string[] = [];
  for (const [ref, o] of found) {
    const lines = (o.orderList ?? []).filter((l) => !l.isCancelledDuringPending && l.orderStatus !== CANCELLED && (l.quantity ?? 0) > 0);
    if (!lines.length) continue;
    let a: TemuAddress;
    try {
      a = await address(accountId, ref);
    } catch (e) {
      // Tried again on the next sync; the other orders still come in.
      problems.push(`${ref}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    // What the seller is paid. Needs a permission Temu gives separately; without it the prices ListFlow sent are used.
    const m = await call<Amounts>(accountId, "bg.order.amount.query", { parentOrderSn: ref }).catch(() => null);
    const saved = db().prepare(`SELECT offer_id FROM listing_targets WHERE account_id = ? AND external_id = ?`);
    const city = a.regionName3 || a.regionName2;
    out.push({
      order_ref: ref,
      order_date: new Date((o.parentOrderMap.parentOrderTime ?? Date.now() / 1000) * 1000).toISOString(),
      buyer_name: a.receiptName,
      address1: a.addressLine1,
      address2: a.addressLine2,
      address3: a.addressLine3,
      city,
      county: a.regionName3 && a.regionName2 !== city ? a.regionName2 : null,
      postcode: a.postCode,
      country: countryCode(a.regionName1, o.parentOrderMap.regionId),
      phone: a.mobile,
      email: a.mail,
      total: pence(m?.parentOrderMap?.estimatedRevenue) ?? pence(m?.parentOrderMap?.basePriceTotal),
      items: lines.map((l) => {
        const sku = l.productList?.find((x) => x.extCode)?.extCode;
        const kept = savedPrices((saved.get(accountId, String(l.goodsId)) as { offer_id: string | null } | undefined)?.offer_id);
        return {
          sku,
          title: [l.originalGoodsName || l.goodsName, l.spec].filter(Boolean).join(", "),
          qty: l.quantity!,
          price: pence(m?.orderList?.find((x) => x.orderSn === l.orderSn)?.unitBasePrice) ?? (sku ? kept[sku] : undefined),
          // Temu wants all three back with the tracking number.
          external_line_id: `${l.orderSn}|${l.goodsId}|${l.skuId}`,
          item_ref: String(l.goodsId),
          image_url: l.thumbUrl ?? null,
        };
      }),
    });
  }
  return { orders: out, problems };
}

// ---------- Dispatched on the marketplace itself ----------

const SHIPPED = 4;
const DELIVERED = 5;

/** Which of these orders Temu already shows as fully dispatched, with the tracking number added there. */
export async function temuDispatched(accountId: number, orders: OpenOrder[]): Promise<Dispatched[]> {
  const out: Dispatched[] = [];
  for (let i = 0; i < orders.length; i += 20) {
    const r = await call<{ pageItems?: { parentOrderMap: { parentOrderSn: string; parentOrderStatus?: number; parentShippingTime?: number } }[] }>(accountId, "bg.order.list.v2.get", {
      parentOrderSnList: orders.slice(i, i + 20).map((o) => o.order_ref),
      pageNumber: 1,
      pageSize: 20,
    });
    for (const { parentOrderMap: o } of r?.pageItems ?? []) {
      if (o.parentOrderStatus === CANCELLED) {
        out.push({ order_ref: o.parentOrderSn, state: "cancelled" });
        continue;
      }
      if (o.parentOrderStatus !== SHIPPED && o.parentOrderStatus !== DELIVERED) continue;
      const shipped_at = o.parentShippingTime ? new Date(o.parentShippingTime * 1000).toISOString() : null;
      try {
        const s = await call<{ shipmentInfoDTO?: { trackingNumber?: string; carrierName?: string }[] }>(accountId, "bg.logistics.shipment.v2.get", { parentOrderSn: o.parentOrderSn });
        const p = s?.shipmentInfoDTO?.find((x) => x.trackingNumber);
        out.push({ order_ref: o.parentOrderSn, shipped_at, tracking: p?.trackingNumber, carrier: p?.carrierName });
      } catch (e) {
        out.push({ order_ref: o.parentOrderSn, shipped_at, problem: e instanceof Error ? e.message : String(e) });
      }
    }
  }
  return out;
}

// ---------- Tracking ----------

const COURIERS: [RegExp, RegExp][] = [
  [/royal\s*mail|click/i, /royal\s*mail/i],
  [/evri|hermes/i, /evri|hermes/i],
  [/dpd/i, /dpd/i],
  [/parcel\s*force/i, /parcel\s*force/i],
  [/yodel/i, /yodel/i],
  [/dhl/i, /dhl/i],
  [/ups/i, /\bups\b/i],
  [/fedex/i, /fedex/i],
];

export async function temuSendTracking(
  accountId: number,
  order: { order_ref: string; tracking_number: string; carrier: string | null },
  lines: { external_line_id: string | null; qty: number }[],
) {
  const name = order.carrier || "Royal Mail";
  const list = await call<{ logisticsServiceProviderId: number; logisticsServiceProviderName?: string; logisticsBrandName?: string }[]>(accountId, "bg.logistics.companies.get", { regionId: UK });
  const known = COURIERS.find(([mine]) => mine.test(name))?.[1];
  const label = (c: (typeof list)[number]) => `${c.logisticsServiceProviderName ?? ""} ${c.logisticsBrandName ?? ""}`;
  const fits = (list ?? []).filter((c) => (known ? known.test(label(c)) : label(c).toLowerCase().includes(name.toLowerCase())));
  // "DPD UK" before a DPD of another country.
  const carrier = fits.find((c) => /\buk\b|united kingdom|\bgb\b/i.test(label(c))) ?? fits[0];
  if (!carrier) throw new Error(`Temu has no courier matching "${name}" in the UK. Choose another courier, or add the tracking in Temu Seller Center.`);
  const items = lines.flatMap((l) => {
    const [orderSn, goodsId, skuId] = (l.external_line_id ?? "").split("|");
    return skuId ? [{ orderSn, parentOrderSn: order.order_ref, goodsId: Number(goodsId), skuId: Number(skuId), quantity: l.qty }] : [];
  });
  if (!items.length || items.length !== lines.length) throw new Error("This order did not come from Temu's own connection, so its tracking has to be added in Temu Seller Center.");
  await call(accountId, "bg.logistics.shipment.v2.confirm", {
    sendType: 0, // the whole order in one parcel
    sendRequestList: [{ carrierId: carrier.logisticsServiceProviderId, trackingNumber: order.tracking_number.replace(/\s/g, ""), orderSendInfoList: items }],
  });
}

// ---------- Deleting a listing ----------

export async function temuRemove(accountId: number, goodsId: string) {
  await call(accountId, "bg.local.goods.sale.status.set", { goodsId: Number(goodsId), onsale: 0 }).catch(() => null); // a draft cannot be taken off sale
  const r = await call<{ success?: boolean; errorMsg?: string }>(accountId, "temu.local.goods.delete", { goodsId: Number(goodsId) });
  if (r?.success === false) throw new Error(`Temu: ${r.errorMsg || "the product was not deleted"}`);
}
