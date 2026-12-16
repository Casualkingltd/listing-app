import { api, carrierFor, readCreds, saveCreds, type PublishInput, type PublishResult } from "./common";
import { realEan } from "../skus";
import type { NormalOrder } from "../orders";

// Amazon Selling Partner API, UK marketplace, as a private (own-use) app.
// App keys from hosting settings: AMAZON_LWA_CLIENT_ID, AMAZON_LWA_CLIENT_SECRET.
// Each seller account adds its Seller ID and refresh token (from Seller Central's
// "Authorise" step for the private app) on the account page.

const API = "https://sellingpartnerapi-eu.amazon.com";
export const AMAZON_UK = "A1F83G8C2ARO7P";

/** Marketplaces served by the Europe endpoint. */
export const AMAZON_MARKETS = [
  { code: "UK", id: "A1F83G8C2ARO7P", lang: "en_GB", currency: "GBP", label: "United Kingdom" },
  { code: "IE", id: "A28R8C7NBKEWEA", lang: "en_IE", currency: "EUR", label: "Ireland" },
  { code: "DE", id: "A1PA6795UKMFR9", lang: "de_DE", currency: "EUR", label: "Germany" },
  { code: "FR", id: "A13V1IB3VIYZZH", lang: "fr_FR", currency: "EUR", label: "France" },
  { code: "IT", id: "APJ6JRA9NG5V4", lang: "it_IT", currency: "EUR", label: "Italy" },
  { code: "ES", id: "A1RKKUPIHCS9HS", lang: "es_ES", currency: "EUR", label: "Spain" },
  { code: "NL", id: "A1805IZSGTT6HS", lang: "nl_NL", currency: "EUR", label: "Netherlands" },
  { code: "SE", id: "A2NODRKZP88ZB9", lang: "sv_SE", currency: "SEK", label: "Sweden" },
  { code: "PL", id: "A1C3SOZRARQ6R3", lang: "pl_PL", currency: "PLN", label: "Poland" },
] as const;
const market = (accountId: number) => AMAZON_MARKETS.find((m) => m.code === readCreds(accountId).marketplace) ?? AMAZON_MARKETS[0];
/** The account's own app keys if it has them (each Amazon account can have its own private app), else the shared ones. */
const lwa = (accountId: number) => {
  const c = readCreds(accountId);
  return { id: String(c.lwa_id || process.env.AMAZON_LWA_CLIENT_ID || ""), secret: String(c.lwa_secret || process.env.AMAZON_LWA_CLIENT_SECRET || "") };
};

export function amazonConfigured() {
  return !!(process.env.AMAZON_LWA_CLIENT_ID && process.env.AMAZON_LWA_CLIENT_SECRET);
}

// Website sign-in for each Amazon account (also works while the app is still a draft, with version=beta).
export const amazonOAuthReady = () => amazonConfigured() && !!process.env.AMAZON_APP_ID;
const draft = () => process.env.AMAZON_APP_DRAFT !== "0";

export function amazonAuthUrl(state: string) {
  const q = new URLSearchParams({ application_id: process.env.AMAZON_APP_ID!, state, ...(draft() ? { version: "beta" } : {}) });
  return `https://sellercentral.amazon.co.uk/apps/authorize/consent?${q}`;
}

/** Amazon first sends the browser to the Login URI; we send it straight back to finish. */
export function amazonLoginContinue(callbackUri: string, amazonState: string, state: string, redirectUri: string) {
  const u = new URL(callbackUri);
  if (!/(^|\.)amazon\.[a-z.]+$/.test(u.hostname)) throw new Error("Unexpected Amazon address");
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("amazon_state", amazonState);
  u.searchParams.set("state", state);
  if (draft()) u.searchParams.set("version", "beta");
  return u.toString();
}

export async function amazonFinishAuth(accountId: number, code: string, sellerId: string, redirectUri: string) {
  const t = await api<{ refresh_token: string }>("https://api.amazon.com/auth/o2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: process.env.AMAZON_LWA_CLIENT_ID!,
      client_secret: process.env.AMAZON_LWA_CLIENT_SECRET!,
    }).toString(),
  });
  await amazonSaveSellerAuth(accountId, sellerId, t.refresh_token);
}

export async function amazonSaveSellerAuth(accountId: number, sellerId: string, refreshToken: string, opts: { marketplace?: string; lwaId?: string; lwaSecret?: string } = {}) {
  const old = readCreds(accountId);
  saveCreds(
    accountId,
    {
      seller_id: sellerId.trim(),
      refresh_token: refreshToken.trim(),
      marketplace: opts.marketplace || old.marketplace || "UK",
      lwa_id: opts.lwaId?.trim() || old.lwa_id,
      lwa_secret: opts.lwaSecret?.trim() || old.lwa_secret,
    },
    false,
  );
  if (!lwa(accountId).id || !lwa(accountId).secret) throw new Error("Add the app's LWA client ID and client secret (on this page or in Railway).");
  await token(accountId); // proves the refresh token works
  saveCreds(accountId, { ...readCreds(accountId) }, true);
}

async function token(accountId: number) {
  const c = readCreds(accountId);
  if (!c.refresh_token) throw new Error("This Amazon account is not connected. Add its Seller ID and refresh token on the account page.");
  if (c.access_token && Number(c.access_expires) > Date.now()) return String(c.access_token);
  const t = await api<{ access_token: string; expires_in: number }>("https://api.amazon.com/auth/o2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: String(c.refresh_token),
      client_id: lwa(accountId).id,
      client_secret: lwa(accountId).secret,
    }).toString(),
  });
  saveCreds(accountId, { ...c, access_token: t.access_token, access_expires: Date.now() + (t.expires_in - 120) * 1000 }, !!c.seller_id);
  return t.access_token;
}

async function call<T>(accountId: number, path: string, init: RequestInit & { json?: unknown } = {}) {
  const headers = new Headers(init.headers);
  headers.set("x-amz-access-token", await token(accountId));
  return api<T>(`${API}${path}`, { ...init, headers });
}

const seller = (accountId: number) => {
  const s = readCreds(accountId).seller_id;
  if (!s) throw new Error("Add this Amazon account's Seller ID on the account page.");
  return String(s);
};

// ---------- Publishing ----------

type Issue = { code: string; message: string; severity: "ERROR" | "WARNING" | "INFO"; attributeNames?: string[] };

type Market = (typeof AMAZON_MARKETS)[number];

/** Amazon's product type for this product (from its ListFlow category, else the AI's suggestion). */
const productTypeOf = (p: PublishInput) =>
  String(p.category?.marketplace || p.listing.product_type_suggestion || p.extra.Category || "PRODUCT").toUpperCase().replace(/\s+/g, "_");

/** The text, brand and detail attributes every listing shares (parent, child or single item). */
function textAttrs(p: PublishInput, mk: Market) {
  const l = p.listing;
  const mp = mk.id;
  const lang = mk.lang;
  const v = (value: unknown) => [{ value, language_tag: lang, marketplace_id: mp }];
  const attrs: Record<string, unknown> = {
    item_name: v(String(l.title).slice(0, 200)),
    brand: v(String(p.extra.Brand || "Generic")),
    bullet_point: ((l.bullet_points as string[]) ?? []).slice(0, 5).map((b) => ({ value: b, language_tag: lang, marketplace_id: mp })),
    product_description: v(String(l.description ?? "")),
    generic_keyword: v(String(l.search_terms ?? "")),
    condition_type: [{ value: /used/i.test(String(p.extra.Condition)) ? "used_good" : "new_new", marketplace_id: mp }],
    ...(p.extra.Manufacturer ? { manufacturer: v(String(p.extra.Manufacturer)) } : {}),
  };
  for (const a of (l.attributes as { name: string; value: string }[]) ?? []) {
    const key = a.name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
    if (["color", "colour"].includes(key)) attrs.color = v(a.value);
    else if (key === "material") attrs.material = v(a.value);
    else if (key === "size") attrs.size = v(a.value);
  }
  return attrs;
}

/** Price, stock, barcode and photos: what makes one buyable item. */
function offerAttrs(p: PublishInput, mk: Market, it: { price: number; quantity: number; ean: string | null | undefined; images: string[] }) {
  const mp = mk.id;
  const attrs: Record<string, unknown> = {
    purchasable_offer: [{ currency: mk.currency, marketplace_id: mp, our_price: [{ schedule: [{ value_with_tax: it.price }] }] }],
    // FBA: Amazon holds and counts the stock; merchant-fulfilled: we send the count.
    fulfillment_availability: [p.extra.Fulfilment === "FBA" ? { fulfillment_channel_code: "AMAZON_EU" } : { fulfillment_channel_code: "DEFAULT", quantity: Math.max(0, it.quantity) }],
    // A real barcode typed on the product is sent; otherwise the brand's GTIN exemption is used.
    ...(realEan(it.ean)
      ? { externally_assigned_product_identifier: [{ type: "ean", value: String(it.ean).replace(/\s/g, ""), marketplace_id: mp }] }
      : { supplier_declared_has_product_identifier_exemption: [{ value: true, marketplace_id: mp }] }),
  };
  Object.assign(attrs, imageAttrs(it.images, mp));
  return attrs;
}

function imageAttrs(urls: string[], mp: string) {
  const attrs: Record<string, unknown> = {};
  if (urls[0]) attrs.main_product_image_locator = [{ media_location: urls[0], marketplace_id: mp }];
  urls.slice(1, 9).forEach((u, i) => (attrs[`other_product_image_locator_${i + 1}`] = [{ media_location: u, marketplace_id: mp }]));
  return attrs;
}

async function putItem(accountId: number, sku: string, mk: Market, productType: string, attributes: Record<string, unknown>) {
  const r = await call<{ status: string; submissionId: string; issues?: Issue[] }>(
    accountId,
    `/listings/2021-08-01/items/${seller(accountId)}/${encodeURIComponent(sku)}?marketplaceIds=${mk.id}&issueLocale=${mk.lang}`,
    { method: "PUT", json: { productType, requirements: "LISTING", attributes } },
  );
  const errors = (r.issues ?? []).filter((i) => i.severity === "ERROR");
  if (r.status !== "ACCEPTED" || errors.length) throw new Error(errors.map((e) => e.message).join("; ") || r.status);
  return r.submissionId;
}

export async function amazonPublish(p: PublishInput): Promise<PublishResult> {
  if (p.variants?.length) return amazonPublishFamily(p);
  const mk = market(p.accountId);
  const productType = productTypeOf(p);
  if (p.price == null) throw new Error("Set a selling price first.");
  const attrs = {
    ...textAttrs(p, mk),
    ...offerAttrs(p, mk, { price: p.price, quantity: p.quantity, ean: p.ean ?? (p.master?.gtin as string | null | undefined), images: p.imageUrls }),
  };
  let submissionId: string;
  try {
    submissionId = await putItem(p.accountId, p.sku, mk, productType, attrs);
  } catch (e) {
    throw new Error(`Amazon needs changes: ${e instanceof Error ? e.message : e}`);
  }
  return { externalId: submissionId, url: `https://sellercentral.amazon.co.uk/inventory?search=${encodeURIComponent(p.sku)}`, offerId: productType };
}

// ---------- Variations (parent and child items) ----------

/** Amazon's name for each kind of variation ListFlow uses. */
const DIMENSION: Record<string, string> = {
  size: "SIZE", colour: "COLOR", color: "COLOR", style: "STYLE", material: "MATERIAL", pattern: "PATTERN", flavour: "FLAVOR", flavor: "FLAVOR",
  scent: "SCENT", pack: "ITEM_PACKAGE_QUANTITY", pack_size: "ITEM_PACKAGE_QUANTITY", quantity: "ITEM_PACKAGE_QUANTITY", number_of_items: "NUMBER_OF_ITEMS",
  capacity: "CAPACITY", length: "LENGTH", width: "WIDTH", wattage: "WATTAGE", shape: "SHAPE", model: "MODEL",
};
const dimOf = (name: string) => {
  const k = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_");
  return DIMENSION[k] ?? k.toUpperCase();
};
/** The attribute that carries one variation value on the item (e.g. Size → size, Colour → color). */
const ATTR_FOR: Record<string, string> = { SIZE: "size", COLOR: "color", STYLE: "style", MATERIAL: "material", PATTERN: "pattern", FLAVOR: "flavor", SCENT: "scent", ITEM_PACKAGE_QUANTITY: "item_package_quantity", NUMBER_OF_ITEMS: "number_of_items" };
const NUMERIC = new Set(["ITEM_PACKAGE_QUANTITY", "NUMBER_OF_ITEMS"]);
const norm = (t: string) => t.toUpperCase().replace(/_NAME\b/g, "").replace(/COLOUR/g, "COLOR");

const themeCache = new Map<string, { at: number; themes: string[] }>();

/** The variation themes Amazon allows for a product type (from its listing schema), cached for a day. */
async function allowedThemes(accountId: number, mk: Market, productType: string): Promise<string[]> {
  const key = `${mk.id}:${productType}`;
  const hit = themeCache.get(key);
  if (hit && Date.now() - hit.at < 86_400_000) return hit.themes;
  let themes: string[] = [];
  try {
    const d = await call<{ schema?: { link?: { resource?: string } } }>(
      accountId,
      `/definitions/2020-09-01/productTypes/${encodeURIComponent(productType)}?marketplaceIds=${mk.id}&requirements=LISTING&locale=${mk.lang}`,
    );
    const link = d.schema?.link?.resource;
    if (link) {
      const schema = await api<{ properties?: Record<string, { items?: { properties?: { name?: { enum?: string[] } } } }> }>(link);
      themes = schema.properties?.variation_theme?.items?.properties?.name?.enum ?? [];
    }
  } catch {
    // No schema (or no access to it): fall back to the usual theme names below.
  }
  themeCache.set(key, { at: Date.now(), themes });
  return themes;
}

/** Picks the allowed theme whose parts match the product's variation names (Size and Colour → SIZE/COLOR). */
export function pickTheme(dims: string[], allowed: string[]): string | null {
  const want = [...new Set(dims)].sort().join("|");
  const exact = allowed.find((t) => [...new Set(norm(t).split("/"))].sort().join("|") === want);
  if (exact) return exact;
  if (allowed.length) return null;
  // No schema to check against: Amazon's common names.
  const order = ["SIZE", "COLOR"];
  return [...dims].sort((a, b) => (order.indexOf(a) + 1 || 9) - (order.indexOf(b) + 1 || 9)).join("/");
}

async function amazonPublishFamily(p: PublishInput): Promise<PublishResult> {
  const mk = market(p.accountId);
  const mp = mk.id;
  const productType = productTypeOf(p);
  const variants = p.variants!;
  const names = [...new Set(variants.flatMap((x) => Object.keys(x.options)))];
  const dims = names.map(dimOf);
  const allowed = await allowedThemes(p.accountId, mk, productType);
  const theme = pickTheme(dims, allowed);
  if (!theme) {
    throw new Error(
      `Amazon's ${productType} category does not allow variations by ${names.join(" and ")}. It allows: ${allowed.join(", ") || "none"}. Change the variation names or the Amazon category.`,
    );
  }
  for (const x of variants) if (x.price == null && p.price == null) throw new Error(`Set a price for variation ${x.sku}.`);

  const base = textAttrs(p, mk);
  const themeAttr = { variation_theme: [{ name: theme }] };
  const parentSku = p.sku;
  const problems: string[] = [];

  // 1. The parent: holds the title, text and photos; it is never bought itself, so no price, stock or barcode.
  let parentId = "";
  try {
    parentId = await putItem(p.accountId, parentSku, mk, productType, {
      ...base,
      ...imageAttrs(p.imageUrls, mp),
      ...themeAttr,
      parentage_level: [{ value: "parent", marketplace_id: mp }],
    });
  } catch (e) {
    throw new Error(`Amazon needs changes on the main (parent) listing: ${e instanceof Error ? e.message : e}`);
  }

  // 2. One child per variation, linked to the parent, with its own price, stock, barcode and colour photos.
  for (const x of variants) {
    const own: Record<string, unknown> = {};
    for (const [n, val] of Object.entries(x.options)) {
      const d = dimOf(n);
      const attr = ATTR_FOR[d] ?? n.toLowerCase().replace(/[^a-z0-9]+/g, "_");
      own[attr] = NUMERIC.has(d) ? [{ value: Number(val) || val, marketplace_id: mp }] : [{ value: val, language_tag: mk.lang, marketplace_id: mp }];
    }
    const label = Object.values(x.options).filter(Boolean).join(", ");
    const title = `${String(p.listing.title)}${label ? ` (${label})` : ""}`.slice(0, 200);
    try {
      await putItem(p.accountId, x.sku, mk, productType, {
        ...base,
        item_name: [{ value: title, language_tag: mk.lang, marketplace_id: mp }],
        ...own,
        ...offerAttrs(p, mk, { price: (x.price ?? p.price)!, quantity: x.quantity, ean: x.ean, images: x.imageUrls?.length ? x.imageUrls : x.imageUrl ? [x.imageUrl, ...p.imageUrls] : p.imageUrls }),
        ...themeAttr,
        parentage_level: [{ value: "child", marketplace_id: mp }],
        child_parent_sku_relationship: [{ child_relationship_type: "variation", parent_sku: parentSku, marketplace_id: mp }],
      });
    } catch (e) {
      problems.push(`${x.sku}${label ? ` (${label})` : ""}: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (problems.length) {
    throw new Error(`Amazon took the main listing but ${problems.length} of ${variants.length} variations need changes. ${problems.join(" | ")}`.slice(0, 1500));
  }
  return { externalId: parentId, url: `https://sellercentral.amazon.co.uk/inventory?search=${encodeURIComponent(parentSku)}`, offerId: productType };
}

// ---------- Stock ----------

export async function amazonUpdateStock(accountId: number, items: { sku: string; quantity: number; productType?: string | null }[]) {
  for (const it of items) {
    await call(accountId, `/listings/2021-08-01/items/${seller(accountId)}/${encodeURIComponent(it.sku)}?marketplaceIds=${market(accountId).id}`, {
      method: "PATCH",
      json: {
        productType: it.productType || "PRODUCT",
        patches: [{ op: "replace", path: "/attributes/fulfillment_availability", value: [{ fulfillment_channel_code: "DEFAULT", quantity: Math.max(0, it.quantity) }] }],
      },
    });
  }
}

// ---------- Orders ----------

type AmzOrder = { AmazonOrderId: string; PurchaseDate: string; OrderStatus: string; OrderTotal?: { Amount: string }; FulfillmentChannel?: string; ShipServiceLevel?: string };
type AmzItem = { OrderItemId: string; SellerSKU?: string; Title?: string; QuantityOrdered: number; ItemPrice?: { Amount: string } };
type AmzAddress = { Name?: string; AddressLine1?: string; AddressLine2?: string; AddressLine3?: string; City?: string; County?: string; StateOrRegion?: string; PostalCode?: string; CountryCode?: string; Phone?: string };

export async function amazonFetchOrders(accountId: number, since: Date): Promise<NormalOrder[]> {
  const out: NormalOrder[] = [];
  let next: string | undefined;
  for (let page = 0; page < 20; page++) {
    const q = next
      ? `NextToken=${encodeURIComponent(next)}&MarketplaceIds=${market(accountId).id}`
      : `MarketplaceIds=${market(accountId).id}&CreatedAfter=${encodeURIComponent(since.toISOString())}&OrderStatuses=Unshipped,PartiallyShipped`;
    const r = await call<{ payload: { Orders: AmzOrder[]; NextToken?: string } }>(accountId, `/orders/v0/orders?${q}`);
    for (const o of r.payload.Orders) {
      if (o.FulfillmentChannel === "AFN") continue; // Fulfilled by Amazon: nothing for you to ship
      const items = await call<{ payload: { OrderItems: AmzItem[] } }>(accountId, `/orders/v0/orders/${o.AmazonOrderId}/orderItems`);
      // The address needs Amazon's approval for buyer data (the "Direct-to-Consumer Shipping" role).
      const addr = await call<{ payload: { ShippingAddress?: AmzAddress } }>(accountId, `/orders/v0/orders/${o.AmazonOrderId}/address`).catch(() => ({ payload: {} as { ShippingAddress?: AmzAddress } }));
      const a = addr.payload.ShippingAddress ?? {};
      out.push({
        order_ref: o.AmazonOrderId,
        order_date: o.PurchaseDate,
        buyer_name: a.Name,
        address1: a.AddressLine1,
        address2: a.AddressLine2,
        address3: a.AddressLine3,
        city: a.City,
        county: a.County || a.StateOrRegion,
        postcode: a.PostalCode,
        country: a.CountryCode,
        phone: a.Phone,
        shipping_service: o.ShipServiceLevel,
        total: o.OrderTotal ? Number(o.OrderTotal.Amount) : null,
        items: items.payload.OrderItems.map((i) => ({
          sku: i.SellerSKU,
          title: i.Title,
          qty: i.QuantityOrdered,
          price: i.ItemPrice ? Number(i.ItemPrice.Amount) / Math.max(1, i.QuantityOrdered) : null,
          external_line_id: i.OrderItemId,
        })),
      });
    }
    next = r.payload.NextToken;
    if (!next) break;
  }
  return out;
}

// ---------- Tracking ----------

export async function amazonSendTracking(
  accountId: number,
  order: { order_ref: string; tracking_number: string; carrier: string | null; shipped_at: string | null },
  lines: { external_line_id: string | null; qty: number }[],
) {
  const orderItems = lines.filter((l) => l.external_line_id).map((l) => ({ orderItemId: l.external_line_id!, quantity: l.qty }));
  if (!orderItems.length) throw new Error("This order has no Amazon item numbers (it was imported from a file).");
  await call(accountId, `/orders/v0/orders/${order.order_ref}/shipmentConfirmation`, {
    method: "POST",
    json: {
      marketplaceId: market(accountId).id,
      packageDetail: {
        packageReferenceId: "1",
        carrierCode: carrierFor("amazon", order.carrier),
        trackingNumber: order.tracking_number,
        shipDate: new Date(order.shipped_at ? order.shipped_at.replace(" ", "T") + "Z" : Date.now()).toISOString(),
        orderItems,
      },
    },
  });
}


// ---------- Category search ----------

/** Amazon product types that match some words. */
export async function amazonFindProductTypes(accountId: number, q: string) {
  const mp = market(accountId).id;
  const r = await call<{ productTypes?: { name: string; displayName?: string }[] }>(
    accountId,
    `/definitions/2020-09-01/productTypes?marketplaceIds=${mp}&keywords=${encodeURIComponent(q.split(/[^A-Za-z0-9]+/).filter(Boolean).join(","))}`,
  );
  return (r.productTypes ?? []).slice(0, 10).map((t) => ({ value: t.name, label: t.displayName ? `${t.displayName} (${t.name})` : t.name }));
}
