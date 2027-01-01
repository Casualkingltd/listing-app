import crypto from "node:crypto";
import { api, carrierFor, inGroups, type Dispatched, type OpenOrder, readCreds, saveCreds, type ChannelField, type PublishInput, type PublishResult } from "./common";
import { channelImage } from "../imagePresets";
import type { NormalOrder } from "../orders";

// TikTok Shop Open API (version 202309). App keys from hosting settings:
// TIKTOK_APP_KEY, TIKTOK_APP_SECRET and TIKTOK_SERVICE_ID (from Partner Center).
// Each shop signs in once; its tokens are stored encrypted.

const API = "https://open-api.tiktokglobalshop.com";
const AUTH = "https://auth.tiktok-shops.com";

export function tiktokConfigured() {
  return !!(process.env.TIKTOK_APP_KEY && process.env.TIKTOK_APP_SECRET && process.env.TIKTOK_SERVICE_ID);
}

export function tiktokAuthUrl(state: string) {
  const q = new URLSearchParams({ service_id: process.env.TIKTOK_SERVICE_ID!, state });
  return `https://services.tiktokshop.com/open/authorize?${q}`;
}

type TokenData = { access_token: string; access_token_expire_in: number; refresh_token: string; refresh_token_expire_in: number; seller_name?: string; seller_base_region?: string };

async function tokenRequest(kind: "get" | "refresh", params: Record<string, string>) {
  const q = new URLSearchParams({ app_key: process.env.TIKTOK_APP_KEY!, app_secret: process.env.TIKTOK_APP_SECRET!, ...params });
  const r = await api<{ code: number; message: string; data: TokenData }>(`${AUTH}/api/v2/token/${kind}?${q}`);
  if (r.code !== 0) throw new Error(`TikTok: ${r.message}`);
  return r.data;
}

const tokenCreds = (t: TokenData) => ({
  access_token: t.access_token,
  access_expires: t.access_token_expire_in * 1000 - 300_000, // TikTok gives the expiry time in seconds
  refresh_token: t.refresh_token,
});

export async function tiktokFinishAuth(accountId: number, code: string) {
  const t = await tokenRequest("get", { auth_code: code, grant_type: "authorized_code" });
  saveCreds(accountId, { ...tokenCreds(t), seller_name: t.seller_name, region: t.seller_base_region });
  const shops = await call<{ shops: { cipher: string; id: string; name: string; region: string }[] }>(accountId, "GET", "/authorization/202309/shops", {}, undefined, false);
  const shop = shops.shops.find((s) => s.region === "GB") ?? shops.shops[0];
  if (!shop) throw new Error("No TikTok shop found for this login.");
  saveCreds(accountId, { ...readCreds(accountId), shop_cipher: shop.cipher, shop_id: shop.id, shop_name: shop.name });
}

async function token(accountId: number) {
  const c = readCreds(accountId);
  if (!c.refresh_token) throw new Error("This TikTok shop is not connected. Press Connect on its account page.");
  if (c.access_token && Number(c.access_expires) > Date.now()) return String(c.access_token);
  const t = await tokenRequest("refresh", { refresh_token: String(c.refresh_token), grant_type: "refresh_token" });
  saveCreds(accountId, { ...c, ...tokenCreds(t) });
  return t.access_token;
}

/** TikTok signature: HMAC-SHA256(secret, secret + path + sorted params (name+value) + body + secret). */
function sign(path: string, params: Record<string, string>, body: string) {
  const secret = process.env.TIKTOK_APP_SECRET!;
  const base = Object.keys(params)
    .filter((k) => k !== "sign" && k !== "access_token")
    .sort()
    .map((k) => k + params[k])
    .join("");
  return crypto.createHmac("sha256", secret).update(secret + path + base + body + secret).digest("hex");
}

type Resp<T> = { code: number; message: string; data: T };

async function call<T>(accountId: number, method: string, path: string, query: Record<string, string | number> = {}, body?: unknown, withShop = true, form?: FormData): Promise<T> {
  const c = readCreds(accountId);
  const params: Record<string, string> = { app_key: process.env.TIKTOK_APP_KEY!, timestamp: String(Math.floor(Date.now() / 1000)) };
  if (withShop) {
    if (!c.shop_cipher) throw new Error("TikTok shop not found for this account. Connect it again.");
    params.shop_cipher = String(c.shop_cipher);
  }
  for (const [k, v] of Object.entries(query)) params[k] = String(v);
  const json = body === undefined ? "" : JSON.stringify(body);
  params.sign = sign(path, params, form ? "" : json);
  const headers: Record<string, string> = { "x-tts-access-token": await token(accountId) };
  const init: RequestInit & { json?: unknown } = { method, headers };
  if (form) init.body = form;
  else if (body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = json;
  }
  const r = await api<Resp<T>>(`${API}${path}?${new URLSearchParams(params)}`, init);
  if (r.code !== 0) throw new Error(`TikTok: ${r.message}`);
  return r.data;
}

// ---------- Publishing ----------

async function warehouseId(accountId: number) {
  const c = readCreds(accountId);
  if (c.warehouse_id) return String(c.warehouse_id);
  const r = await call<{ warehouses: { id: string; type: string; is_default: boolean; effect_status?: string }[] }>(accountId, "GET", "/logistics/202309/warehouses");
  const w = r.warehouses.filter((x) => x.type === "SALES_WAREHOUSE");
  const pick = w.find((x) => x.is_default) ?? w[0];
  if (!pick) throw new Error("This TikTok shop has no warehouse. Add your dispatch address in TikTok Seller Center first.");
  saveCreds(accountId, { ...c, warehouse_id: pick.id });
  return pick.id;
}

async function uploadImage(accountId: number, url: string) {
  const name = decodeURIComponent(url.split("/").pop()!);
  const buf = await channelImage("tiktok", name);
  const form = new FormData();
  form.append("data", new Blob([new Uint8Array(buf)], { type: "image/jpeg" }), name);
  form.append("use_case", "MAIN_IMAGE");
  const r = await call<{ uri: string }>(accountId, "POST", "/product/202309/images/upload", {}, undefined, false, form);
  return { uri: r.uri };
}

async function categoryId(accountId: number, title: string, extra: Record<string, string | number>, mapped?: string) {
  const direct = [mapped, extra.Category].map((v) => String(v ?? "").trim()).find((v) => /^\d+$/.test(v));
  if (direct) return direct;
  const r = await call<{ leaf_category_id: string }>(accountId, "POST", "/product/202309/categories/recommend", {}, { product_title: title.slice(0, 255) });
  if (!r.leaf_category_id) throw new Error("TikTok could not suggest a category. Put a TikTok category number in the account's default category.");
  return r.leaf_category_id;
}

export async function tiktokPublish(p: PublishInput): Promise<PublishResult> {
  const l = p.listing;
  if (p.price == null) throw new Error("Set a selling price first.");
  if (!p.imageUrls.length) throw new Error("TikTok Shop needs at least one photo.");
  const title = String(l.title).slice(0, 255);
  const wh = await warehouseId(p.accountId);
  const images = [];
  for (const u of p.imageUrls.slice(0, 9)) images.push(await uploadImage(p.accountId, u));
  const desc = String(l.description ?? "").split(/\n+/).filter(Boolean).map((x) => `<p>${x.replace(/[<>&]/g, "")}</p>`).join("");
  // TikTok shows one photo per colour (sku_img on the first sales attribute): the colour goes first.
  const skuImgs = new Map<string, { uri: string }>();
  for (const v of p.variants ?? []) {
    if (v.imageUrl && !skuImgs.has(v.imageUrl)) skuImgs.set(v.imageUrl, await uploadImage(p.accountId, v.imageUrl));
  }
  const skus = p.variants?.length
    ? p.variants.map((v) => ({
        seller_sku: v.sku,
        price: { amount: (v.price ?? p.price!).toFixed(2), currency: "GBP" },
        inventory: [{ warehouse_id: wh, quantity: Math.max(0, v.quantity) }],
        sales_attributes: Object.entries(v.options)
          .sort(([a], [b]) => Number(/colou?r/i.test(b)) - Number(/colou?r/i.test(a)))
          .map(([name, value_name], i) => ({
            name,
            value_name,
            ...(i === 0 && /colou?r/i.test(name) && v.imageUrl && skuImgs.has(v.imageUrl) ? { sku_img: skuImgs.get(v.imageUrl) } : {}),
          })),
      }))
    : [{ seller_sku: p.sku, price: { amount: p.price.toFixed(2), currency: "GBP" }, inventory: [{ warehouse_id: wh, quantity: Math.max(0, p.quantity) }] }];
  const cat = await categoryId(p.accountId, title, p.extra, p.category?.marketplace);
  const attrs = await productAttributes(p.accountId, cat, p.channelFields?.tiktok);
  const body = {
    title,
    description: desc || `<p>${title}</p>`,
    category_id: cat,
    ...(attrs.length ? { product_attributes: attrs } : {}),
    main_images: images,
    skus,
    // TikTok takes one package weight per product: the heaviest variation, so no parcel is under-declared.
    package_weight: { value: ((Math.max(0, ...(p.variants ?? []).map((v) => v.weightG ?? 0)) || p.weightG || 500) / 1000).toFixed(3), unit: "KILOGRAM" },
    package_dimensions: { length: String(Math.ceil(p.packageCm?.l ?? 20)), width: String(Math.ceil(p.packageCm?.w ?? 15)), height: String(Math.ceil(p.packageCm?.h ?? 10)), unit: "CENTIMETER" },
  };
  type Created = { product_id: string; skus: { id: string; seller_sku: string }[] };
  const r = p.externalId
    ? await call<Created>(p.accountId, "PUT", `/product/202309/products/${p.externalId}`, {}, body)
    : await call<Created>(p.accountId, "POST", "/product/202309/products", {}, body);
  const productId = r.product_id || String(p.externalId);
  const skuMap = Object.fromEntries((r.skus ?? []).map((s) => [s.seller_sku, s.id]));
  return { externalId: productId, offerId: JSON.stringify(skuMap), url: `https://shop.tiktok.com/view/product/${productId}` };
}

// ---------- Stock ----------

export async function tiktokUpdateStock(accountId: number, items: { sku: string; quantity: number; externalId: string; offerId?: string | null }[]) {
  const wh = await warehouseId(accountId);
  const byProduct = new Map<string, { id: string; inventory: { warehouse_id: string; quantity: number }[] }[]>();
  for (const it of items) {
    const map = it.offerId ? (JSON.parse(it.offerId) as Record<string, string>) : {};
    const skuId = map[it.sku];
    if (!skuId || !it.externalId) continue;
    if (!byProduct.has(it.externalId)) byProduct.set(it.externalId, []);
    byProduct.get(it.externalId)!.push({ id: skuId, inventory: [{ warehouse_id: wh, quantity: Math.max(0, it.quantity) }] });
  }
  for (const [pid, skus] of byProduct) await call(accountId, "POST", `/product/202309/products/${pid}/inventory/update`, {}, { skus });
}

// ---------- Orders ----------

type TtOrder = {
  id: string;
  status: string;
  create_time: number;
  buyer_email?: string;
  payment?: { total_amount?: string };
  recipient_address?: {
    name?: string;
    phone_number?: string;
    address_line1?: string;
    address_line2?: string;
    address_line3?: string;
    postal_code?: string;
    region_code?: string;
    district_info?: { address_level_name: string; address_name: string }[];
  };
  line_items: { id: string; seller_sku?: string; product_name?: string; sale_price?: string; sku_image?: string; product_id?: string }[];
  delivery_option_name?: string;
};

/** Orders to send placed since then. waiting: TikTok is asked for only those, so a long time back still fits. */
export async function tiktokFetchOrders(accountId: number, since: Date, waiting = false): Promise<NormalOrder[]> {
  const out: NormalOrder[] = [];
  let pageToken = "";
  for (let page = 0; page < 20; page++) {
    const q: Record<string, string | number> = { page_size: 50, sort_field: "create_time", sort_order: "ASC" };
    if (pageToken) q.page_token = pageToken;
    const r = await call<{ orders?: TtOrder[]; next_page_token?: string }>(accountId, "POST", "/order/202309/orders/search", q, {
      create_time_ge: Math.floor(since.getTime() / 1000),
      ...(waiting ? { order_status: "AWAITING_SHIPMENT" } : {}),
    });
    for (const o of r.orders ?? []) {
      if (!["AWAITING_SHIPMENT", "AWAITING_COLLECTION", "PARTIALLY_SHIPPING"].includes(o.status)) continue;
      const a = o.recipient_address ?? {};
      const city = a.district_info?.find((d) => /city|town|post town/i.test(d.address_level_name))?.address_name ?? a.district_info?.slice(-1)[0]?.address_name;
      // Each unit is its own line on TikTok: group them by SKU.
      const lines = new Map<string, { sku?: string; title?: string; qty: number; price?: number; external_line_id: string; image_url?: string | null; item_ref?: string | null }>();
      for (const li of o.line_items) {
        const k = li.seller_sku || li.product_name || li.id;
        const cur = lines.get(k);
        if (cur) {
          cur.qty++;
          cur.external_line_id += `,${li.id}`;
        } else lines.set(k, { sku: li.seller_sku, title: li.product_name, qty: 1, price: li.sale_price ? Number(li.sale_price) : undefined, external_line_id: li.id, image_url: li.sku_image ?? null, item_ref: li.product_id ?? null });
      }
      out.push({
        order_ref: o.id,
        order_date: new Date(o.create_time * 1000).toISOString(),
        buyer_name: a.name,
        address1: a.address_line1,
        address2: a.address_line2,
        address3: a.address_line3,
        city,
        postcode: a.postal_code,
        country: a.region_code || "GB",
        phone: a.phone_number,
        email: o.buyer_email,
        shipping_service: o.delivery_option_name,
        total: o.payment?.total_amount ? Number(o.payment.total_amount) : null,
        items: [...lines.values()],
      });
    }
    if (!r.next_page_token) break;
    pageToken = r.next_page_token;
  }
  return out;
}

// ---------- Dispatched on the marketplace itself ----------

/** Which of these orders are already on their way on TikTok, or cancelled there. "Awaiting collection" is left out: the parcel may still be here. */
export async function tiktokDispatched(accountId: number, orders: OpenOrder[]): Promise<Dispatched[]> {
  type Sent = { id: string; status: string; line_items?: { tracking_number?: string; shipping_provider_name?: string }[] };
  const refs = orders.map((o) => o.order_ref).filter((r) => /^\d+$/.test(r));
  const found = await inGroups(refs, 50, async (g) => (await call<{ orders?: Sent[] }>(accountId, "GET", "/order/202309/orders", { ids: g.join(",") })).orders ?? []);
  return found
    .filter((o) => ["IN_TRANSIT", "DELIVERED", "COMPLETED", "CANCELLED"].includes(o.status))
    .map((o): Dispatched => {
      if (o.status === "CANCELLED") return { order_ref: o.id, state: "cancelled" };
      const l = o.line_items?.find((x) => x.tracking_number);
      return { order_ref: o.id, tracking: l?.tracking_number, carrier: l?.shipping_provider_name };
    });
}

// ---------- Tracking ----------

export async function tiktokSendTracking(
  accountId: number,
  order: { order_ref: string; tracking_number: string; carrier: string | null },
  lines: { external_line_id: string | null }[],
) {
  const detail = await call<{ orders: { delivery_option_id: string }[] }>(accountId, "GET", "/order/202309/orders", { ids: order.order_ref });
  const opt = detail.orders?.[0]?.delivery_option_id;
  if (!opt) throw new Error("TikTok did not return the order's delivery option.");
  const prov = await call<{ shipping_providers: { id: string; name: string }[] }>(accountId, "GET", `/logistics/202309/delivery_options/${opt}/shipping_providers`);
  const want = carrierFor("amazon", order.carrier).toLowerCase();
  const p = prov.shipping_providers.find((x) => x.name.toLowerCase().includes(want.split(" ")[0])) ?? prov.shipping_providers.find((x) => /royal mail/i.test(x.name));
  if (!p) throw new Error(`TikTok has no shipping company matching "${order.carrier}". Choose another courier.`);
  const ids = lines.flatMap((l) => (l.external_line_id ?? "").split(",").filter(Boolean));
  await call(accountId, "POST", `/fulfillment/202309/orders/${order.order_ref}/packages`, {}, {
    tracking_number: order.tracking_number,
    shipping_provider_id: p.id,
    ...(ids.length ? { order_line_item_ids: ids } : {}),
  });
}


// ---------- Category search ----------

/** TikTok's suggested category for some words (TikTok gives one best match). */
export async function tiktokFindCategories(accountId: number, q: string) {
  const r = await call<{ leaf_category_id?: string; categories?: { id: string; name: string; level?: number }[] }>(accountId, "POST", "/product/202309/categories/recommend", {}, { product_title: q.slice(0, 255) });
  if (!r.leaf_category_id) return [];
  const path = [...(r.categories ?? [])].sort((a, b) => (a.level ?? 0) - (b.level ?? 0)).map((c) => c.name);
  return [{ value: r.leaf_category_id, label: path.length ? path.join(" > ") : `Category ${r.leaf_category_id}` }];
}

// ---------- Required product attributes ----------

type TtAttribute = { id: string; name: string; type: string; is_requried?: boolean; is_required?: boolean; is_customizable?: boolean; values?: { id: string; name: string }[] };
const attrCache = new Map<string, { at: number; fields: ChannelField[] }>();

/** The product attributes TikTok requires in a category, for Add product. */
export async function tiktokRequiredAttributes(accountId: number, categoryId: string): Promise<ChannelField[]> {
  const hit = attrCache.get(categoryId);
  if (hit && Date.now() - hit.at < 86_400_000) return hit.fields;
  const r = await call<{ attributes?: TtAttribute[] }>(accountId, "GET", `/product/202309/categories/${encodeURIComponent(categoryId)}/attributes`);
  const fields = (r.attributes ?? [])
    .filter((a) => a.type === "PRODUCT_PROPERTY" && (a.is_requried || a.is_required))
    .map((a) => ({ key: a.id, label: a.name, options: a.values?.map((v) => ({ value: v.id, label: v.name })), free: a.is_customizable !== false || !a.values?.length }));
  attrCache.set(categoryId, { at: Date.now(), fields });
  return fields;
}

/** Typed attributes for the product body: a picked value by its id, typed text by name. */
async function productAttributes(accountId: number, categoryId: string, typed: Record<string, string> | undefined) {
  const entries = Object.entries(typed ?? {}).filter(([, v]) => String(v).trim());
  if (!entries.length) return [];
  const known = await tiktokRequiredAttributes(accountId, categoryId).catch(() => [] as ChannelField[]);
  return entries.map(([id, v]) => {
    const f = known.find((x) => x.key === id);
    const opt = f?.options?.find((o) => o.value === v || o.label.toLowerCase() === v.toLowerCase());
    return { id, values: [opt ? { id: opt.value } : { name: v }] };
  });
}

// ---------- Deleting a listing ----------

/** Takes the product off sale, then deletes it from the shop (TikTok keeps deleted products recoverable for a while). */
export async function tiktokRemove(accountId: number, productId: string) {
  await call(accountId, "POST", "/product/202309/products/deactivate", {}, { product_ids: [productId] }).catch(() => null);
  await call(accountId, "DELETE", "/product/202309/products", {}, { product_ids: [productId] });
}
