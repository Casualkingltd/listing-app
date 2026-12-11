import crypto from "node:crypto";
import { api, ApiError, carrierFor, readCreds, saveCreds, type PublishInput, type PublishResult } from "./common";
import type { NormalOrder } from "../orders";
import { db } from "../db";
import { eanFor } from "../skus";
import { ebayKeys } from "../ebayKeys";

// eBay Sell APIs (Inventory, Fulfillment, Account, Taxonomy), eBay UK.
// App keys: Settings → Channels and integration → eBay keys (stored encrypted), or Railway Variables.
// Each eBay account signs in once (OAuth); its refresh token is stored encrypted.

const SANDBOX = process.env.EBAY_ENV === "sandbox";
const API = SANDBOX ? "https://api.sandbox.ebay.com" : "https://api.ebay.com";
const AUTH = SANDBOX ? "https://auth.sandbox.ebay.com" : "https://auth.ebay.com";
const MARKETPLACE = "EBAY_GB";
const SCOPES = [
  "https://api.ebay.com/oauth/api_scope",
  "https://api.ebay.com/oauth/api_scope/sell.inventory",
  "https://api.ebay.com/oauth/api_scope/sell.account",
  "https://api.ebay.com/oauth/api_scope/sell.fulfillment",
];

export function ebayConfigured() {
  const k = ebayKeys();
  return !!(k.client_id && k.client_secret && k.runame);
}

const basic = () => "Basic " + Buffer.from(`${ebayKeys().client_id}:${ebayKeys().client_secret}`).toString("base64");

export function ebayAuthUrl(state: string) {
  const q = new URLSearchParams({
    client_id: ebayKeys().client_id,
    redirect_uri: ebayKeys().runame,
    response_type: "code",
    scope: SCOPES.join(" "),
    state,
  });
  return `${AUTH}/oauth2/authorize?${q}`;
}

export async function ebayFinishAuth(accountId: number, code: string) {
  const t = await api<{ access_token: string; expires_in: number; refresh_token: string; refresh_token_expires_in: number }>(
    `${API}/identity/v1/oauth2/token`,
    {
      method: "POST",
      headers: { authorization: basic(), "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: ebayKeys().runame }).toString(),
    },
  );
  saveCreds(accountId, {
    access_token: t.access_token,
    access_expires: Date.now() + (t.expires_in - 120) * 1000,
    refresh_token: t.refresh_token,
    refresh_expires: Date.now() + t.refresh_token_expires_in * 1000,
  });
}

async function token(accountId: number): Promise<string> {
  const c = readCreds(accountId);
  if (!c.refresh_token) throw new Error("This eBay account is not connected. Press Connect on the Accounts page.");
  if (c.access_token && Number(c.access_expires) > Date.now()) return String(c.access_token);
  const t = await api<{ access_token: string; expires_in: number }>(`${API}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: { authorization: basic(), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: String(c.refresh_token), scope: SCOPES.join(" ") }).toString(),
  });
  saveCreds(accountId, { ...c, access_token: t.access_token, access_expires: Date.now() + (t.expires_in - 120) * 1000 });
  return t.access_token;
}

async function call<T>(accountId: number, path: string, init: RequestInit & { json?: unknown } = {}) {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${await token(accountId)}`);
  headers.set("content-language", "en-GB");
  headers.set("accept-language", "en-GB");
  headers.set("x-ebay-c-marketplace-id", MARKETPLACE);
  return api<T>(`${API}${path}`, { ...init, headers });
}

// ---------- Publishing ----------

const CONDITIONS: [RegExp, string][] = [
  [/new with tags/i, "NEW_WITH_TAGS"],
  [/new without tags/i, "NEW_WITHOUT_TAGS"],
  [/new with (defects|imperfections)/i, "NEW_WITH_DEFECTS"],
  [/open box|other/i, "NEW_OTHER"],
  [/refurb/i, "SELLER_REFURBISHED"],
  [/like new/i, "LIKE_NEW"],
  [/used.*(excellent)/i, "USED_EXCELLENT"],
  [/used/i, "USED_GOOD"],
  [/parts|not working/i, "FOR_PARTS_OR_NOT_WORKING"],
  [/new/i, "NEW"],
];
const conditionEnum = (s: unknown) => CONDITIONS.find(([re]) => re.test(String(s ?? "")))?.[1] ?? "NEW";

async function categoryId(accountId: number, listing: Record<string, unknown>, extra: Record<string, string | number>): Promise<string> {
  const direct = [listing.category_id, extra.Category].map((v) => String(v ?? "").trim()).find((v) => /^\d+$/.test(v));
  if (direct) return direct;
  const q = String(listing.category_suggestion || listing.title || "").split(">").pop()!.trim() || String(listing.title);
  const r = await call<{ categorySuggestions?: { category: { categoryId: string; categoryName: string } }[] }>(
    accountId,
    `/commerce/taxonomy/v1/category_tree/3/get_category_suggestions?q=${encodeURIComponent(q.slice(0, 100))}`,
  );
  const id = r.categorySuggestions?.[0]?.category.categoryId;
  if (!id) throw new Error(`eBay found no category for "${q}". Put an eBay category number in the account's default category.`);
  return id;
}

type Policy = { name: string; id: string };
async function policies(accountId: number) {
  const get = async (kind: "fulfillment" | "payment" | "return") => {
    const r = await call<Record<string, { name: string; fulfillmentPolicyId?: string; paymentPolicyId?: string; returnPolicyId?: string }[]>>(
      accountId,
      `/sell/account/v1/${kind}_policy?marketplace_id=${MARKETPLACE}`,
    );
    const list = r[`${kind}Policies`] ?? [];
    return list.map((p) => ({ name: p.name, id: (p.fulfillmentPolicyId || p.paymentPolicyId || p.returnPolicyId)! })) as Policy[];
  };
  return { fulfillment: await get("fulfillment"), payment: await get("payment"), return: await get("return") };
}
const pick = (list: Policy[], name: unknown, kind: string) => {
  const n = String(name ?? "").trim().toLowerCase();
  const p = (n && list.find((x) => x.name.toLowerCase() === n)) || list[0];
  if (!p) throw new Error(`This eBay account has no ${kind} policy. Create one in eBay Seller Hub (Account > Business policies).`);
  return p.id;
};

async function locationKey(accountId: number, extra: Record<string, string | number>): Promise<string> {
  const r = await call<{ locations?: { merchantLocationKey: string }[] }>(accountId, `/sell/inventory/v1/location?limit=20`);
  if (r.locations?.length) return r.locations[0].merchantLocationKey;
  const loc = String(extra["Item location"] || "");
  const postcode = loc.match(/\b[A-Z]{1,2}\d[A-Z\d]?(\s*\d[A-Z]{2})?\b/i)?.[0];
  if (!postcode) throw new Error("Set the item location (with postcode) in this account's default settings, so the app can create an eBay stock location.");
  await call(accountId, `/sell/inventory/v1/location/main`, {
    method: "POST",
    json: { location: { address: { postalCode: postcode, country: "GB", city: loc.split(",")[0].trim() } }, locationTypes: ["WAREHOUSE"], merchantLocationStatus: "ENABLED", name: "Main" },
  });
  return "main";
}

export async function ebayPublish(p: PublishInput): Promise<PublishResult> {
  if (p.variants?.length) return ebayPublishGroup(p);
  const l = p.listing;
  const specifics = (Array.isArray(l.item_specifics) ? l.item_specifics : []) as { name: string; value: string }[];
  const aspects: Record<string, string[]> = {};
  for (const s of specifics) if (s.name && s.value) aspects[s.name] = [s.value];
  if (p.price == null) throw new Error("Set a selling price first.");
  if (!p.imageUrls.length) throw new Error("eBay needs at least one photo.");
  const master = p.master ?? {};

  await call(p.accountId, `/sell/inventory/v1/inventory_item/${encodeURIComponent(p.sku)}`, {
    method: "PUT",
    json: {
      availability: { shipToLocationAvailability: { quantity: Math.max(0, p.quantity) } },
      condition: conditionEnum(l.condition ?? p.extra.Condition),
      product: {
        title: String(l.title).slice(0, 80),
        description: String(l.description_html ?? ""),
        aspects,
        imageUrls: p.imageUrls.slice(0, 24),
        ...(p.extra.Brand ? { brand: String(p.extra.Brand) } : {}),
        ...(master.mpn ? { mpn: String(master.mpn) } : {}),
        ean: [eanFor(p.ean, master.gtin as string | null)],
      },
    },
  });

  const pol = await policies(p.accountId);
  const offer = {
    sku: p.sku,
    marketplaceId: MARKETPLACE,
    format: "FIXED_PRICE",
    availableQuantity: Math.max(0, p.quantity),
    categoryId: await categoryId(p.accountId, l, p.extra),
    listingDescription: String(l.description_html ?? ""),
    listingPolicies: {
      fulfillmentPolicyId: pick(pol.fulfillment, p.extra["Postage policy"], "postage"),
      paymentPolicyId: pick(pol.payment, p.extra["Payment policy"], "payment"),
      returnPolicyId: pick(pol.return, p.extra["Returns policy"], "returns"),
      ...(p.extra["Best offer"] === "Yes" ? { bestOfferTerms: { bestOfferEnabled: true } } : {}),
    },
    pricingSummary: { price: { value: p.price.toFixed(2), currency: "GBP" } },
    merchantLocationKey: await locationKey(p.accountId, p.extra),
    ...(p.extra["VAT %"] ? { tax: { vatPercentage: Number(p.extra["VAT %"]), applyTax: true } } : {}),
  };

  let offerId = p.offerId ?? null;
  if (!offerId) {
    const existing = await call<{ offers?: { offerId: string }[] }>(p.accountId, `/sell/inventory/v1/offer?sku=${encodeURIComponent(p.sku)}&marketplace_id=${MARKETPLACE}`).catch(
      (e: ApiError) => (e.status === 404 ? { offers: [] } : Promise.reject(e)),
    );
    offerId = existing.offers?.[0]?.offerId ?? null;
  }
  if (offerId) await call(p.accountId, `/sell/inventory/v1/offer/${offerId}`, { method: "PUT", json: offer });
  else offerId = (await call<{ offerId: string }>(p.accountId, `/sell/inventory/v1/offer`, { method: "POST", json: offer })).offerId;

  const pub = await call<{ listingId: string }>(p.accountId, `/sell/inventory/v1/offer/${offerId}/publish`, { method: "POST" });
  return { externalId: pub.listingId, offerId, url: `https://www.ebay.co.uk/itm/${pub.listingId}` };
}

/** A product with variations: one inventory item per variation, grouped, then published as one listing. */
async function ebayPublishGroup(p: PublishInput): Promise<PublishResult> {
  const l = p.listing;
  const variants = p.variants!;
  if (!p.imageUrls.length) throw new Error("eBay needs at least one photo.");
  const names = [...new Set(variants.flatMap((v) => Object.keys(v.options)))];
  const specifics = (Array.isArray(l.item_specifics) ? l.item_specifics : []) as { name: string; value: string }[];
  const aspects: Record<string, string[]> = {};
  for (const s of specifics) if (s.name && s.value && !names.includes(s.name)) aspects[s.name] = [s.value];
  if (p.extra.Brand && !aspects.Brand) aspects.Brand = [String(p.extra.Brand)];
  const condition = conditionEnum(l.condition ?? p.extra.Condition);
  const title = String(l.title).slice(0, 80);
  const description = String(l.description_html ?? "");

  for (const v of variants) {
    if (v.price == null) throw new Error(`Set a price for variation ${v.sku}.`);
    await call(p.accountId, `/sell/inventory/v1/inventory_item/${encodeURIComponent(v.sku)}`, {
      method: "PUT",
      json: {
        availability: { shipToLocationAvailability: { quantity: Math.max(0, v.quantity) } },
        condition,
        product: {
          title,
          description,
          imageUrls: v.imageUrl ? [v.imageUrl, ...p.imageUrls.filter((u) => u !== v.imageUrl)].slice(0, 24) : p.imageUrls.slice(0, 24),
          aspects: { ...aspects, ...Object.fromEntries(Object.entries(v.options).map(([k, x]) => [k, [x]])) },
          ean: [eanFor(v.ean ?? p.ean, null)],
        },
      },
    });
  }
  await call(p.accountId, `/sell/inventory/v1/inventory_item_group/${encodeURIComponent(p.sku)}`, {
    method: "PUT",
    json: {
      title,
      description,
      imageUrls: p.imageUrls.slice(0, 24),
      aspects,
      variantSKUs: variants.map((v) => v.sku),
      variesBy: { specifications: names.map((n) => ({ name: n, values: [...new Set(variants.map((v) => v.options[n]).filter(Boolean))] })) },
    },
  });

  const pol = await policies(p.accountId);
  const categoryIdValue = await categoryId(p.accountId, l, p.extra);
  const location = await locationKey(p.accountId, p.extra);
  for (const v of variants) {
    const offer = {
      sku: v.sku,
      marketplaceId: MARKETPLACE,
      format: "FIXED_PRICE",
      availableQuantity: Math.max(0, v.quantity),
      categoryId: categoryIdValue,
      listingDescription: description,
      listingPolicies: {
        fulfillmentPolicyId: pick(pol.fulfillment, p.extra["Postage policy"], "postage"),
        paymentPolicyId: pick(pol.payment, p.extra["Payment policy"], "payment"),
        returnPolicyId: pick(pol.return, p.extra["Returns policy"], "returns"),
        ...(p.extra["Best offer"] === "Yes" ? { bestOfferTerms: { bestOfferEnabled: true } } : {}),
      },
      pricingSummary: { price: { value: v.price!.toFixed(2), currency: "GBP" } },
      merchantLocationKey: location,
      ...(p.extra["VAT %"] ? { tax: { vatPercentage: Number(p.extra["VAT %"]), applyTax: true } } : {}),
    };
    const existing = await call<{ offers?: { offerId: string }[] }>(p.accountId, `/sell/inventory/v1/offer?sku=${encodeURIComponent(v.sku)}&marketplace_id=${MARKETPLACE}`).catch(
      (e: ApiError) => (e.status === 404 ? { offers: [] } : Promise.reject(e)),
    );
    const id = existing.offers?.[0]?.offerId;
    if (id) await call(p.accountId, `/sell/inventory/v1/offer/${id}`, { method: "PUT", json: offer });
    else await call(p.accountId, `/sell/inventory/v1/offer`, { method: "POST", json: offer });
  }
  const pub = await call<{ listingId: string }>(p.accountId, `/sell/inventory/v1/offer/publish_by_inventory_item_group`, {
    method: "POST",
    json: { inventoryItemGroupKey: p.sku, marketplaceId: MARKETPLACE },
  });
  return { externalId: pub.listingId, offerId: "group", url: `https://www.ebay.co.uk/itm/${pub.listingId}` };
}

// ---------- Stock ----------

export async function ebayUpdateStock(accountId: number, items: { sku: string; quantity: number; offerId?: string | null }[]) {
  for (let i = 0; i < items.length; i += 25) {
    const batch = items.slice(i, i + 25);
    await call(accountId, `/sell/inventory/v1/bulk_update_price_quantity`, {
      method: "POST",
      json: {
        requests: batch.map((b) => ({
          sku: b.sku,
          shipToLocationAvailability: { quantity: Math.max(0, b.quantity) },
          ...(b.offerId ? { offers: [{ offerId: b.offerId, availableQuantity: Math.max(0, b.quantity) }] } : {}),
        })),
      },
    });
  }
}

// ---------- Orders ----------

type EbayOrder = {
  orderId: string;
  creationDate: string;
  orderFulfillmentStatus: string;
  cancelStatus?: { cancelState?: string };
  pricingSummary?: { total?: { value: string } };
  buyer?: { username?: string; buyerRegistrationAddress?: { email?: string } };
  fulfillmentStartInstructions?: {
    shippingStep?: {
      shippingServiceCode?: string;
      shipTo?: {
        fullName?: string;
        email?: string;
        primaryPhone?: { phoneNumber?: string };
        contactAddress?: { addressLine1?: string; addressLine2?: string; city?: string; stateOrProvince?: string; postalCode?: string; countryCode?: string };
      };
    };
  }[];
  lineItems: { lineItemId: string; legacyItemId?: string; legacyVariationId?: string; sku?: string; title: string; quantity: number; lineItemCost?: { value: string } }[];
};

export async function ebayFetchOrders(accountId: number, since: Date): Promise<NormalOrder[]> {
  const out: NormalOrder[] = [];
  let path = `/sell/fulfillment/v1/order?limit=200&filter=${encodeURIComponent(`creationdate:[${since.toISOString()}..]`)}`;
  for (let page = 0; page < 20 && path; page++) {
    const r = await call<{ orders?: EbayOrder[]; next?: string }>(accountId, path);
    for (const o of r.orders ?? []) {
      if (o.cancelStatus?.cancelState === "CANCELED") continue;
      const ship = o.fulfillmentStartInstructions?.[0]?.shippingStep;
      const a = ship?.shipTo?.contactAddress ?? {};
      out.push({
        order_ref: o.orderId,
        order_date: o.creationDate,
        buyer_name: ship?.shipTo?.fullName ?? o.buyer?.username ?? null,
        address1: a.addressLine1,
        address2: a.addressLine2,
        city: a.city,
        county: a.stateOrProvince,
        postcode: a.postalCode,
        country: a.countryCode,
        phone: ship?.shipTo?.primaryPhone?.phoneNumber,
        email: ship?.shipTo?.email ?? o.buyer?.buyerRegistrationAddress?.email,
        shipping_service: ship?.shippingServiceCode,
        total: o.pricingSummary?.total ? Number(o.pricingSummary.total.value) : null,
        items: o.lineItems.map((li) => ({
          sku: li.sku ?? null,
          title: li.title,
          qty: li.quantity,
          price: li.lineItemCost ? Number(li.lineItemCost.value) / Math.max(1, li.quantity) : null,
          external_line_id: li.lineItemId,
          item_ref: li.legacyItemId ?? null,
          image_url: null,
        })),
      });
    }
    path = r.next ? r.next.replace(API, "") : "";
  }
  return out;
}

// ---------- Tracking ----------

export async function ebaySendTracking(
  accountId: number,
  order: { order_ref: string; tracking_number: string; carrier: string | null; shipped_at: string | null },
  lines: { external_line_id: string | null; qty: number }[],
) {
  const lineItems = lines.filter((l) => l.external_line_id).map((l) => ({ lineItemId: l.external_line_id!, quantity: l.qty }));
  if (!lineItems.length) throw new Error("This order has no eBay line numbers (it was imported from a file).");
  await call(accountId, `/sell/fulfillment/v1/order/${encodeURIComponent(order.order_ref)}/shipping_fulfillment`, {
    method: "POST",
    json: {
      lineItems,
      shippedDate: new Date(order.shipped_at ? order.shipped_at.replace(" ", "T") + "Z" : Date.now()).toISOString(),
      shippingCarrierCode: carrierFor("ebay", order.carrier),
      trackingNumber: order.tracking_number,
    },
  });
}

export const ebayState = () => crypto.randomBytes(16).toString("hex");

// ---------- Order photos ----------

const imageCache = new Map<string, string>();

/** The main photo of an eBay listing (by its item number), from eBay's Browse API. Empty string if none. */
export async function ebayItemImage(accountId: number, itemId: string, variationId?: string | null): Promise<string> {
  const key = `${itemId}:${variationId ?? ""}`;
  if (imageCache.has(key)) return imageCache.get(key)!;
  type Item = { image?: { imageUrl?: string }; additionalImages?: { imageUrl?: string }[] };
  let url = "";
  try {
    const q = `legacy_item_id=${encodeURIComponent(itemId)}${variationId ? `&legacy_variation_id=${encodeURIComponent(variationId)}` : ""}`;
    const r = await call<Item>(accountId, `/buy/browse/v1/item/get_item_by_legacy_id?${q}`);
    url = r.image?.imageUrl ?? r.additionalImages?.[0]?.imageUrl ?? "";
  } catch {
    // A listing with variations needs the group call instead.
    try {
      const g = await call<{ items?: Item[]; commonDescriptions?: unknown }>(accountId, `/buy/browse/v1/item/get_items_by_item_group?item_group_id=${encodeURIComponent(itemId)}`);
      url = g.items?.[0]?.image?.imageUrl ?? "";
    } catch {}
  }
  imageCache.set(key, url);
  return url;
}

/**
 * Fills in the photo for recent eBay order lines that have none: finds each line's item number
 * (asking eBay for the order when it was not saved), then the listing's photo. A few per run.
 */
export async function ebayFillOrderImages(accountId: number, max = 40) {
  const rows = db()
    .prepare(
      `SELECT oi.id, oi.item_ref, oi.external_line_id, o.order_ref FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.account_id = ? AND oi.image_url IS NULL AND o.order_date >= datetime('now', '-120 days') ORDER BY o.order_date DESC LIMIT ?`,
    )
    .all(accountId, max) as { id: number; item_ref: string | null; external_line_id: string | null; order_ref: string }[];
  const orderLines = new Map<string, EbayOrder["lineItems"]>();
  let n = 0;
  for (const r of rows) {
    let ref = r.item_ref;
    let variation: string | undefined;
    if (!ref) {
      if (!orderLines.has(r.order_ref)) {
        const o = await call<EbayOrder>(accountId, `/sell/fulfillment/v1/order/${encodeURIComponent(r.order_ref)}`).catch(() => null);
        orderLines.set(r.order_ref, o?.lineItems ?? []);
      }
      const li = orderLines.get(r.order_ref)!.find((x) => x.lineItemId === r.external_line_id) ?? orderLines.get(r.order_ref)![0];
      ref = li?.legacyItemId ?? null;
      variation = li?.legacyVariationId;
    }
    const url = ref ? await ebayItemImage(accountId, ref, variation) : "";
    db().prepare(`UPDATE order_items SET item_ref = COALESCE(item_ref, ?), image_url = ? WHERE id = ?`).run(ref, url, r.id);
    if (url) n++;
  }
  return n;
}

/** Checks the App ID and Cert ID with eBay (an application token; no seller sign-in needed). */
export async function ebayTestKeys(): Promise<string> {
  const k = ebayKeys();
  if (!k.client_id || !k.client_secret) throw new Error("Enter the App ID and Cert ID first.");
  await api<{ access_token: string }>(`${API}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: { authorization: basic(), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", scope: "https://api.ebay.com/oauth/api_scope" }).toString(),
  });
  return SANDBOX ? "Sandbox keys work." : "Production keys work.";
}
